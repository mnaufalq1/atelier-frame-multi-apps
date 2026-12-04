import {
  ArrayBufferTarget as Mp4ArrayBufferTarget,
  Muxer as Mp4Muxer,
} from "mp4-muxer";
import {
  ArrayBufferTarget as WebmArrayBufferTarget,
  Muxer as WebmMuxer,
} from "webm-muxer";
import { hasCompanionServerConfigured, isTauriRuntime, transcodeWebmBlobToMp4 } from "./runtimeBridge";

export type StickerFitMode = "contain" | "cover";

export interface StickerStyleConfig {
  fitMode: StickerFitMode;
  cornerRadius: number; // 0..96 px on 512x512 canvas
  strokeWidth: number; // 0..28 px
  strokeColor: string;
  topText: string;
  bottomText: string;
  textColor: string;
  padding: number; // 0..72 px
}

export interface DecodedGifSequence {
  width: number;
  height: number;
  totalDurationSec: number;
  hasTransparency: boolean;
  frames: Array<{
    canvas: HTMLCanvasElement;
    delayMs: number;
    startSec: number;
  }>;
}

export interface AnimatedWebpExportResult {
  blob: Blob;
  dataUrl: string;
  sizeBytes: number;
  frameCount: number;
  fps: number;
  durationSec: number;
  qualityUsed: number;
  compressedWithinLimit: boolean;
}

export interface SquareVideoStickerExportResult {
  blob: Blob;
  dataUrl: string;
  mimeType: string;
  ext: "mp4" | "webm";
  sizeBytes: number;
  durationSec: number;
  hasAudioTrack: boolean;
}

const STICKER_SIZE = 512;
const WA_ANIMATED_LIMIT_BYTES = 495_000;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Gagal mengonversi hasil stiker ke Data URL."));
    reader.readAsDataURL(blob);
  });
}

function writeUint24LE(arr: Uint8Array, offset: number, val: number) {
  arr[offset] = val & 0xff;
  arr[offset + 1] = (val >> 8) & 0xff;
  arr[offset + 2] = (val >> 16) & 0xff;
}

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3]
  );
}

function writeFourCC(bytes: Uint8Array, offset: number, tag: string) {
  for (let i = 0; i < 4; i++) {
    bytes[offset + i] = tag.charCodeAt(i);
  }
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset]) |
    (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) |
    (bytes[offset + 3] << 24)
  ) >>> 0;
}

function writeUint32LE(bytes: Uint8Array, offset: number, val: number) {
  bytes[offset] = val & 0xff;
  bytes[offset + 1] = (val >> 8) & 0xff;
  bytes[offset + 2] = (val >> 16) & 0xff;
  bytes[offset + 3] = (val >> 24) & 0xff;
}

function writeUint16LE(bytes: Uint8Array, offset: number, val: number) {
  bytes[offset] = val & 0xff;
  bytes[offset + 1] = (val >> 8) & 0xff;
}

interface ParsedWebpFramePayload {
  payloadChunks: Uint8Array[];
  hasAlpha: boolean;
}

/**
 * Extracts ALPH + (VP8  | VP8L) chunks from a single-frame RIFF WEBP buffer.
 */
function extractWebpFrameBitstream(webpBytes: Uint8Array): ParsedWebpFramePayload {
  if (
    webpBytes.length < 16 ||
    readFourCC(webpBytes, 0) !== "RIFF" ||
    readFourCC(webpBytes, 8) !== "WEBP"
  ) {
    throw new Error("Browser tidak mengembalikan frame WebP yang valid.");
  }

  const chunks: Uint8Array[] = [];
  let hasAlpha = false;
  let offset = 12;

  while (offset + 8 <= webpBytes.length) {
    const tag = readFourCC(webpBytes, offset);
    const size = readUint32LE(webpBytes, offset + 4);
    const paddedSize = size + (size % 2);
    const chunkEnd = Math.min(webpBytes.length, offset + 8 + paddedSize);

    if (tag === "ALPH" || tag === "VP8 " || tag === "VP8L") {
      if (tag === "ALPH" || tag === "VP8L") {
        hasAlpha = true;
      }
      const rawChunk = new Uint8Array(8 + paddedSize);
      rawChunk.set(webpBytes.subarray(offset, Math.min(webpBytes.length, offset + 8 + size)), 0);
      chunks.push(rawChunk);
    }

    if (chunkEnd <= offset) break;
    offset = chunkEnd;
  }

  if (chunks.length === 0) {
    throw new Error("Payload bitstream WebP kosong.");
  }

  return { payloadChunks: chunks, hasAlpha };
}

/**
 * Pure TypeScript RIFF Animated WebP muxer (VP8X + ANIM + ANMF chunks).
 * Produces WhatsApp-compliant 512x512 animated WebP stickers offline in browser.
 */
export async function muxCanvasesToAnimatedWebp(params: {
  frames: Array<{ canvas: HTMLCanvasElement; delayMs: number }>;
  quality: number;
  width?: number;
  height?: number;
}): Promise<Blob> {
  const width = params.width ?? STICKER_SIZE;
  const height = params.height ?? STICKER_SIZE;
  const parsedFrames: Array<{ bitstream: ParsedWebpFramePayload; delayMs: number }> = [];
  let anyAlpha = false;

  for (const frame of params.frames) {
    const blob = await new Promise<Blob | null>((resolve) =>
      frame.canvas.toBlob((b) => resolve(b), "image/webp", params.quality)
    );
    if (!blob || !blob.type.includes("webp")) {
      throw new Error("Peramban ini belum mendukung encoder frame WebP.");
    }
    const buf = new Uint8Array(await blob.arrayBuffer());
    const bitstream = extractWebpFrameBitstream(buf);
    if (bitstream.hasAlpha) anyAlpha = true;
    parsedFrames.push({
      bitstream,
      delayMs: Math.max(20, Math.round(frame.delayMs)),
    });
  }

  // Build ANMF chunks
  const anmfChunks: Uint8Array[] = [];
  for (const pf of parsedFrames) {
    const payloadDataLen = pf.bitstream.payloadChunks.reduce((s, c) => s + c.length, 0);
    const anmfPayloadLen = 16 + payloadDataLen;
    const paddedPayloadLen = anmfPayloadLen + (anmfPayloadLen % 2);
    const chunk = new Uint8Array(8 + paddedPayloadLen);

    writeFourCC(chunk, 0, "ANMF");
    writeUint32LE(chunk, 4, anmfPayloadLen);
    // Frame X = 0, Frame Y = 0
    writeUint24LE(chunk, 8, 0);
    writeUint24LE(chunk, 11, 0);
    // Frame W - 1, Frame H - 1
    writeUint24LE(chunk, 14, width - 1);
    writeUint24LE(chunk, 17, height - 1);
    // Duration ms
    writeUint24LE(chunk, 20, pf.delayMs);
    // Flags: bit 1 = 1 (do not blend), bit 0 = 1 (dispose to background) => 0x03
    chunk[23] = 0x03;

    let ptr = 24;
    for (const sub of pf.bitstream.payloadChunks) {
      chunk.set(sub, ptr);
      ptr += sub.length;
    }
    anmfChunks.push(chunk);
  }

  // VP8X chunk (8 + 10 = 18 bytes)
  const vp8xChunk = new Uint8Array(18);
  writeFourCC(vp8xChunk, 0, "VP8X");
  writeUint32LE(vp8xChunk, 4, 10);
  vp8xChunk[8] = 0x02 | (anyAlpha ? 0x10 : 0x00); // Animation + optional Alpha bit
  writeUint24LE(vp8xChunk, 12, width - 1);
  writeUint24LE(vp8xChunk, 15, height - 1);

  // ANIM chunk (8 + 6 = 14 bytes)
  const animChunk = new Uint8Array(14);
  writeFourCC(animChunk, 0, "ANIM");
  writeUint32LE(animChunk, 4, 6);
  // Background BGRA = transparent (0,0,0,0), loop count = 0 (infinite)
  writeUint32LE(animChunk, 8, 0);
  writeUint16LE(animChunk, 12, 0);

  const totalAnmfLen = anmfChunks.reduce((s, c) => s + c.length, 0);
  const totalFileSize = 12 + vp8xChunk.length + animChunk.length + totalAnmfLen;
  const out = new Uint8Array(totalFileSize);

  writeFourCC(out, 0, "RIFF");
  writeUint32LE(out, 4, totalFileSize - 8);
  writeFourCC(out, 8, "WEBP");

  let cursor = 12;
  out.set(vp8xChunk, cursor);
  cursor += vp8xChunk.length;
  out.set(animChunk, cursor);
  cursor += animChunk.length;
  for (const c of anmfChunks) {
    out.set(c, cursor);
    cursor += c.length;
  }

  return new Blob([out], { type: "image/webp" });
}

/**
 * Pure-TS GIF89a LZW fallback decoder for browsers lacking ImageDecoder.
 */
function decodeGifFallback(bytes: Uint8Array): DecodedGifSequence {
  if (bytes.length < 14 || String.fromCharCode(bytes[0], bytes[1], bytes[2]) !== "GIF") {
    throw new Error("Berkas GIF tidak valid.");
  }

  let pos = 6;
  const lsdW = bytes[pos] | (bytes[pos + 1] << 8);
  const lsdH = bytes[pos + 2] | (bytes[pos + 3] << 8);
  const packed = bytes[pos + 4];
  pos += 7;

  const hasGct = (packed & 0x80) !== 0;
  const gctSize = hasGct ? 1 << ((packed & 0x07) + 1) : 0;
  const globalColorTable = hasGct ? bytes.subarray(pos, pos + gctSize * 3) : null;
  pos += gctSize * 3;

  const compCanvas = document.createElement("canvas");
  compCanvas.width = lsdW;
  compCanvas.height = lsdH;
  const compCtx = compCanvas.getContext("2d")!;

  let prevCanvasBackup: ImageData | null = null;
  let gceDelayCs = 10;
  let gceDisposal = 0;
  let gceTransparent = false;
  let gceTransparentIndex = 0;
  let hasTransparency = false;

  const frames: DecodedGifSequence["frames"] = [];
  let accumSec = 0;

  const readSubBlocks = (): Uint8Array => {
    const chunks: number[] = [];
    while (pos < bytes.length) {
      const len = bytes[pos++];
      if (len === 0) break;
      for (let i = 0; i < len && pos < bytes.length; i++) {
        chunks.push(bytes[pos++]);
      }
    }
    return new Uint8Array(chunks);
  };

  while (pos < bytes.length) {
    const intro = bytes[pos++];
    if (intro === 0x3b) break; // Trailer

    if (intro === 0x21) {
      const label = bytes[pos++];
      if (label === 0xf9) {
        const blockLen = bytes[pos++];
        if (blockLen >= 4) {
          const gPacked = bytes[pos];
          gceDisposal = (gPacked >> 2) & 0x07;
          gceTransparent = (gPacked & 0x01) !== 0;
          gceDelayCs = bytes[pos + 1] | (bytes[pos + 2] << 8);
          gceTransparentIndex = bytes[pos + 3];
        }
        pos += blockLen;
        if (bytes[pos] === 0) pos++;
      } else {
        readSubBlocks();
      }
      continue;
    }

    if (intro === 0x2c) {
      const ix = bytes[pos] | (bytes[pos + 1] << 8);
      const iy = bytes[pos + 2] | (bytes[pos + 3] << 8);
      const iw = bytes[pos + 4] | (bytes[pos + 5] << 8);
      const ih = bytes[pos + 6] | (bytes[pos + 7] << 8);
      const iPacked = bytes[pos + 8];
      pos += 9;

      const hasLct = (iPacked & 0x80) !== 0;
      const interlaced = (iPacked & 0x40) !== 0;
      const lctSize = hasLct ? 1 << ((iPacked & 0x07) + 1) : 0;
      const colorTable = hasLct ? bytes.subarray(pos, pos + lctSize * 3) : globalColorTable;
      pos += lctSize * 3;

      const minCodeSize = bytes[pos++];
      const lzwData = readSubBlocks();

      if (gceDisposal === 3) {
        prevCanvasBackup = compCtx.getImageData(0, 0, lsdW, lsdH);
      } else {
        prevCanvasBackup = null;
      }

      // LZW decompress
      const clearCode = 1 << minCodeSize;
      const eoiCode = clearCode + 1;
      let codeSize = minCodeSize + 1;
      let nextCode = eoiCode + 1;
      let dict: number[][] = [];
      const resetDict = () => {
        dict = [];
        for (let i = 0; i < clearCode; i++) dict[i] = [i];
        dict[clearCode] = [];
        dict[eoiCode] = [];
        codeSize = minCodeSize + 1;
        nextCode = eoiCode + 1;
      };
      resetDict();

      let bitPos = 0;
      const readCode = (): number | null => {
        if (bitPos + codeSize > lzwData.length * 8) return null;
        let val = 0;
        for (let b = 0; b < codeSize; b++) {
          const byteIdx = (bitPos + b) >> 3;
          const bitOffset = (bitPos + b) & 7;
          if ((lzwData[byteIdx] >> bitOffset) & 1) val |= 1 << b;
        }
        bitPos += codeSize;
        return val;
      };

      const indices: number[] = [];
      let prevEntry: number[] | null = null;
      while (true) {
        const code = readCode();
        if (code === null || code === eoiCode) break;
        if (code === clearCode) {
          resetDict();
          prevEntry = null;
          continue;
        }
        let entry: number[];
        if (dict[code]) {
          entry = dict[code];
        } else if (code === nextCode && prevEntry) {
          entry = [...prevEntry, prevEntry[0]];
        } else {
          break;
        }
        for (let k = 0; k < entry.length; k++) indices.push(entry[k]);
        if (prevEntry && nextCode < 4096) {
          dict[nextCode++] = [...prevEntry, entry[0]];
          if (nextCode === 1 << codeSize && codeSize < 12) codeSize++;
        }
        prevEntry = entry;
      }

      const patchCanvas = document.createElement("canvas");
      patchCanvas.width = Math.max(1, iw);
      patchCanvas.height = Math.max(1, ih);
      const patchCtx = patchCanvas.getContext("2d")!;
      const imgData = patchCtx.createImageData(Math.max(1, iw), Math.max(1, ih));

      const rowOrder: number[] = [];
      if (interlaced) {
        for (const [start, step] of [
          [0, 8],
          [4, 8],
          [2, 4],
          [1, 2],
        ]) {
          for (let y = start; y < ih; y += step) rowOrder.push(y);
        }
      } else {
        for (let y = 0; y < ih; y++) rowOrder.push(y);
      }

      for (let rIdx = 0; rIdx < rowOrder.length; rIdx++) {
        const destY = rowOrder[rIdx];
        for (let x = 0; x < iw; x++) {
          const pxIdx = rIdx * iw + x;
          const cIdx = indices[pxIdx] ?? 0;
          const outOff = (destY * iw + x) * 4;
          if (gceTransparent && cIdx === gceTransparentIndex) {
            hasTransparency = true;
            imgData.data[outOff + 3] = 0;
          } else if (colorTable && cIdx * 3 + 2 < colorTable.length) {
            imgData.data[outOff] = colorTable[cIdx * 3];
            imgData.data[outOff + 1] = colorTable[cIdx * 3 + 1];
            imgData.data[outOff + 2] = colorTable[cIdx * 3 + 2];
            imgData.data[outOff + 3] = 255;
          }
        }
      }

      patchCtx.putImageData(imgData, 0, 0);
      compCtx.drawImage(patchCanvas, ix, iy);

      const snapshot = document.createElement("canvas");
      snapshot.width = lsdW;
      snapshot.height = lsdH;
      snapshot.getContext("2d")!.drawImage(compCanvas, 0, 0);

      const delayMs = Math.max(20, (gceDelayCs <= 1 ? 10 : gceDelayCs) * 10);
      frames.push({
        canvas: snapshot,
        delayMs,
        startSec: accumSec,
      });
      accumSec += delayMs / 1000;

      if (gceDisposal === 2) {
        compCtx.clearRect(ix, iy, iw, ih);
        hasTransparency = true;
      } else if (gceDisposal === 3 && prevCanvasBackup) {
        compCtx.putImageData(prevCanvasBackup, 0, 0);
      }

      gceDelayCs = 10;
      gceDisposal = 0;
      gceTransparent = false;
    }
  }

  if (frames.length === 0) {
    throw new Error("Tidak ada frame animasi yang terbaca di berkas GIF.");
  }

  return {
    width: lsdW,
    height: lsdH,
    totalDurationSec: Math.max(0.2, accumSec),
    hasTransparency,
    frames,
  };
}

/**
 * Decodes all frames of an animated GIF (uses ImageDecoder primary + pure-TS fallback).
 */
export async function decodeAnimatedGif(srcDataUrl: string): Promise<DecodedGifSequence> {
  const res = await fetch(srcDataUrl);
  const buf = await res.arrayBuffer();

  const ImageDecoderCtor = (
    window as unknown as {
      ImageDecoder?: new (init: { data: BufferSource; type: string }) => {
        tracks: { ready: Promise<void>; selectedTrack?: { frameCount: number } };
        decode: (opts: { frameIndex: number }) => Promise<{
          image: {
            displayWidth: number;
            displayHeight: number;
            duration?: number | null;
            close: () => void;
          };
        }>;
        close: () => void;
      };
    }
  ).ImageDecoder;

  if (ImageDecoderCtor) {
    let decoder: InstanceType<typeof ImageDecoderCtor> | null = null;
    try {
      decoder = new ImageDecoderCtor({ data: buf, type: "image/gif" });
      await decoder.tracks.ready;
      const count = decoder.tracks.selectedTrack?.frameCount ?? 0;
      if (count > 0) {
        const frames: DecodedGifSequence["frames"] = [];
        let w = 0;
        let h = 0;
        let accumSec = 0;
        let hasTransparency = false;

        for (let i = 0; i < count; i++) {
          const decoded = await decoder.decode({ frameIndex: i });
          const vf = decoded.image;
          w = vf.displayWidth || w || STICKER_SIZE;
          h = vf.displayHeight || h || STICKER_SIZE;
          const delayMs = Math.max(
            20,
            Math.round(vf.duration && vf.duration > 0 ? vf.duration / 1000 : 80)
          );

          const c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          const cctx = c.getContext("2d", { willReadFrequently: i === 0 })!;
          cctx.drawImage(vf as unknown as CanvasImageSource, 0, 0, w, h);

          if (i === 0) {
            const sample = cctx.getImageData(0, 0, w, h).data;
            for (let p = 3; p < sample.length; p += 16) {
              if (sample[p] < 250) {
                hasTransparency = true;
                break;
              }
            }
          }

          vf.close();
          frames.push({ canvas: c, delayMs, startSec: accumSec });
          accumSec += delayMs / 1000;
        }

        return {
          width: w,
          height: h,
          totalDurationSec: Math.max(0.2, accumSec),
          hasTransparency,
          frames,
        };
      }
    } catch {
      // Fallback below
    } finally {
      try {
        decoder?.close();
      } catch {
        // ignore
      }
    }
  }

  return decodeGifFallback(new Uint8Array(buf));
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (radius <= 0.5) {
    ctx.rect(x, y, w, h);
  } else {
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
  }
  ctx.closePath();
}

/**
 * Draws a single GIF or Video frame onto a 512x512 sticker canvas with fitMode,
 * rounded corners, sticker border stroke, padding, and top/bottom captions.
 */
export function drawStyledStickerFrame(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  style: StickerStyleConfig,
  options?: { hasSourceTransparency?: boolean; silhouetteScratch?: HTMLCanvasElement }
) {
  ctx.clearRect(0, 0, STICKER_SIZE, STICKER_SIZE);
  const pad = Math.max(0, Math.min(80, style.padding));
  const avail = Math.max(32, STICKER_SIZE - pad * 2);

  let frameX = pad;
  let frameY = pad;
  let frameW = avail;
  let frameH = avail;

  if (style.fitMode === "contain") {
    const scale = Math.min(avail / Math.max(1, srcW), avail / Math.max(1, srcH));
    frameW = Math.max(8, Math.round(srcW * scale));
    frameH = Math.max(8, Math.round(srcH * scale));
    frameX = Math.round((STICKER_SIZE - frameW) / 2);
    frameY = Math.round((STICKER_SIZE - frameH) / 2);
  }

  // Die-cut silhouette outline only when source has alpha & cornerRadius == 0
  const useSilhouetteStroke =
    Boolean(options?.hasSourceTransparency) && style.cornerRadius === 0 && style.strokeWidth > 0;

  if (useSilhouetteStroke) {
    const sil = options?.silhouetteScratch ?? document.createElement("canvas");
    sil.width = STICKER_SIZE;
    sil.height = STICKER_SIZE;
    const sctx = sil.getContext("2d")!;
    sctx.clearRect(0, 0, STICKER_SIZE, STICKER_SIZE);
    sctx.drawImage(source, frameX, frameY, frameW, frameH);
    sctx.globalCompositeOperation = "source-in";
    sctx.fillStyle = style.strokeColor;
    sctx.fillRect(0, 0, STICKER_SIZE, STICKER_SIZE);
    sctx.globalCompositeOperation = "source-over";

    const steps = 14;
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      ctx.drawImage(
        sil,
        Math.cos(angle) * style.strokeWidth,
        Math.sin(angle) * style.strokeWidth
      );
    }
    ctx.drawImage(source, frameX, frameY, frameW, frameH);
  } else {
    ctx.save();
    drawRoundedRectPath(ctx, frameX, frameY, frameW, frameH, style.cornerRadius);
    ctx.clip();

    if (style.fitMode === "cover") {
      const scale = Math.max(frameW / Math.max(1, srcW), frameH / Math.max(1, srcH));
      const dw = srcW * scale;
      const dh = srcH * scale;
      const dx = frameX + (frameW - dw) / 2;
      const dy = frameY + (frameH - dh) / 2;
      ctx.drawImage(source, dx, dy, dw, dh);
    } else {
      ctx.drawImage(source, frameX, frameY, frameW, frameH);
    }
    ctx.restore();

    if (style.strokeWidth > 0) {
      ctx.save();
      drawRoundedRectPath(ctx, frameX, frameY, frameW, frameH, style.cornerRadius);
      ctx.lineWidth = style.strokeWidth;
      ctx.strokeStyle = style.strokeColor;
      ctx.lineJoin = "round";
      ctx.stroke();
      ctx.restore();
    }
  }

  const drawCaption = (text: string, y: number) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    ctx.save();
    ctx.font = "800 40px 'Plus Jakarta Sans', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = 10;
    ctx.strokeStyle = "#111214";
    ctx.strokeText(trimmed, STICKER_SIZE / 2, y, STICKER_SIZE - 40);
    ctx.fillStyle = style.textColor;
    ctx.fillText(trimmed, STICKER_SIZE / 2, y, STICKER_SIZE - 40);
    ctx.restore();
  };

  drawCaption(style.topText, 56);
  drawCaption(style.bottomText, STICKER_SIZE - 56);
}

function loadVideoElement(src: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.src = src;
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    let done = false;
    const settle = () => {
      if (done) return;
      done = true;
      resolve(video);
    };
    video.onloadeddata = settle;
    video.onloadedmetadata = () => {
      if (video.readyState >= 2) settle();
      else window.setTimeout(settle, 250);
    };
    video.onerror = () => {
      if (done) return;
      done = true;
      reject(new Error("Gagal membaca berkas video untuk stiker."));
    };
  });
}

function seekVideoTo(video: HTMLVideoElement, timeSec: number, timeoutMs = 700): Promise<void> {
  return new Promise((resolve) => {
    const maxTime =
      Number.isFinite(video.duration) && video.duration > 0.02
        ? Math.max(0, video.duration - 0.004)
        : timeSec;
    const clamped = Math.max(0, Math.min(maxTime, timeSec));
    if (Math.abs(video.currentTime - clamped) < 0.003 && video.readyState >= 2) {
      resolve();
      return;
    }
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeEventListener("seeked", done);
      resolve();
    };
    const timer = window.setTimeout(done, timeoutMs);
    video.addEventListener("seeked", done);
    video.currentTime = clamped;
  });
}

/**
 * Exports a 512x512 Animated WebP sticker auto-compressed under 500 KB for WhatsApp.
 */
export async function exportAnimatedWaStickerWebp(params: {
  sourceKind: "gif" | "video";
  srcDataUrl: string;
  trimStartSec: number;
  trimEndSec: number;
  style: StickerStyleConfig;
  decodedGif?: DecodedGifSequence | null;
  onProgress?: (pct: number) => void;
}): Promise<AnimatedWebpExportResult> {
  const { sourceKind, srcDataUrl, style, onProgress } = params;
  onProgress?.(6);

  const renderedFrames: Array<{ canvas: HTMLCanvasElement; delayMs: number }> = [];
  const scratch = document.createElement("canvas");
  let actualDuration = 3;

  if (sourceKind === "gif") {
    const gifSeq = params.decodedGif ?? (await decodeAnimatedGif(srcDataUrl));
    const maxEnd = gifSeq.totalDurationSec;
    const tStart = Math.max(0, Math.min(maxEnd - 0.2, params.trimStartSec));
    const tEnd = Math.max(tStart + 0.2, Math.min(maxEnd, params.trimEndSec || maxEnd));
    actualDuration = Math.min(8, Math.max(0.2, tEnd - tStart));

    // Select GIF frames falling inside [tStart, tEnd], subsampling if too dense
    const selected = gifSeq.frames.filter(
      (f) => f.startSec + f.delayMs / 1000 > tStart && f.startSec < tStart + actualDuration
    );
    const sourceFrames = selected.length > 0 ? selected : [gifSeq.frames[0]];
    const step = Math.max(1, Math.ceil(sourceFrames.length / 72));

    for (let i = 0; i < sourceFrames.length; i += step) {
      const f = sourceFrames[i];
      let combinedDelay = f.delayMs;
      for (let j = 1; j < step && i + j < sourceFrames.length; j++) {
        combinedDelay += sourceFrames[i + j].delayMs;
      }

      const outCanvas = document.createElement("canvas");
      outCanvas.width = STICKER_SIZE;
      outCanvas.height = STICKER_SIZE;
      const octx = outCanvas.getContext("2d")!;
      drawStyledStickerFrame(octx, f.canvas, gifSeq.width, gifSeq.height, style, {
        hasSourceTransparency: gifSeq.hasTransparency,
        silhouetteScratch: scratch,
      });

      renderedFrames.push({ canvas: outCanvas, delayMs: combinedDelay });
      onProgress?.(10 + Math.round(((i + 1) / sourceFrames.length) * 45));
    }
  } else {
    const vid = await loadVideoElement(srcDataUrl);
    try {
      const rawDur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 3;
      const tStart = Math.max(0, Math.min(rawDur - 0.2, params.trimStartSec));
      const tEnd = Math.max(tStart + 0.2, Math.min(rawDur, params.trimEndSec || Math.min(rawDur, 6)));
      actualDuration = Math.min(8, Math.max(0.25, tEnd - tStart));

      const baseFps = actualDuration > 5 ? 12 : 15;
      const totalFrames = Math.max(4, Math.min(90, Math.round(actualDuration * baseFps)));
      const delayMs = Math.max(33, Math.round((actualDuration * 1000) / totalFrames));
      const vw = vid.videoWidth || STICKER_SIZE;
      const vh = vid.videoHeight || STICKER_SIZE;

      for (let i = 0; i < totalFrames; i++) {
        const sampleTime = Math.min(rawDur - 0.01, tStart + (i / totalFrames) * actualDuration);
        await seekVideoTo(vid, sampleTime);

        const outCanvas = document.createElement("canvas");
        outCanvas.width = STICKER_SIZE;
        outCanvas.height = STICKER_SIZE;
        const octx = outCanvas.getContext("2d")!;
        drawStyledStickerFrame(octx, vid, vw, vh, style);
        renderedFrames.push({ canvas: outCanvas, delayMs });

        if (i % 2 === 0 || i === totalFrames - 1) {
          onProgress?.(10 + Math.round(((i + 1) / totalFrames) * 45));
          await new Promise((r) => window.setTimeout(r, 0));
        }
      }
    } finally {
      try {
        vid.pause();
        vid.removeAttribute("src");
        vid.load();
      } catch {
        // ignore
      }
    }
  }

  // Progressive auto-compression passes to satisfy WhatsApp <= 500 KB limit
  const subsetFrames = (stride: number) => {
    if (stride <= 1 || renderedFrames.length <= 4) return renderedFrames;
    const out: Array<{ canvas: HTMLCanvasElement; delayMs: number }> = [];
    for (let i = 0; i < renderedFrames.length; i += stride) {
      let delay = renderedFrames[i].delayMs;
      for (let j = 1; j < stride && i + j < renderedFrames.length; j++) {
        delay += renderedFrames[i + j].delayMs;
      }
      out.push({ canvas: renderedFrames[i].canvas, delayMs: delay });
    }
    return out;
  };

  const attempts: Array<{ stride: number; quality: number }> = [
    { stride: 1, quality: 0.78 },
    { stride: 1, quality: 0.58 },
    { stride: 1, quality: 0.38 },
    { stride: 2, quality: 0.56 },
    { stride: 2, quality: 0.34 },
    { stride: 2, quality: 0.2 },
    { stride: 3, quality: 0.24 },
    { stride: 3, quality: 0.14 },
  ];

  let bestBlob: Blob | null = null;
  let bestCount = renderedFrames.length;
  let bestQuality = 0.78;

  for (let aIdx = 0; aIdx < attempts.length; aIdx++) {
    const attempt = attempts[aIdx];
    const framesToMux = subsetFrames(attempt.stride);
    const candidate = await muxCanvasesToAnimatedWebp({
      frames: framesToMux,
      quality: attempt.quality,
      width: STICKER_SIZE,
      height: STICKER_SIZE,
    });
    onProgress?.(58 + Math.round(((aIdx + 1) / attempts.length) * 38));

    if (!bestBlob || candidate.size < bestBlob.size) {
      bestBlob = candidate;
      bestCount = framesToMux.length;
      bestQuality = attempt.quality;
    }

    if (candidate.size <= WA_ANIMATED_LIMIT_BYTES) {
      bestBlob = candidate;
      bestCount = framesToMux.length;
      bestQuality = attempt.quality;
      break;
    }
  }

  if (!bestBlob) {
    throw new Error("Gagal mengompres stiker animasi WebP.");
  }

  const dataUrl = await blobToDataUrl(bestBlob);
  onProgress?.(100);

  return {
    blob: bestBlob,
    dataUrl,
    sizeBytes: bestBlob.size,
    frameCount: bestCount,
    fps: Math.max(1, Math.round(bestCount / Math.max(0.2, actualDuration))),
    durationSec: actualDuration,
    qualityUsed: bestQuality,
    compressedWithinLimit: bestBlob.size <= 500_000,
  };
}

async function decodeAndMixAudioSegment(params: {
  srcDataUrl: string;
  trimStartSec: number;
  trimEndSec: number;
  muteAudio: boolean;
  volume: number;
}): Promise<AudioBuffer | null> {
  if (params.muteAudio || params.volume <= 0) return null;

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  const sampleRate = 48000;
  const dur = Math.max(0.25, params.trimEndSec - params.trimStartSec);
  const decodeCtx = new AudioCtx();
  let decoded: AudioBuffer | null = null;
  try {
    const res = await fetch(params.srcDataUrl);
    const arr = await res.arrayBuffer();
    decoded = await decodeCtx.decodeAudioData(arr);
  } catch {
    decoded = null;
  } finally {
    await decodeCtx.close().catch(() => {});
  }

  if (!decoded || decoded.length === 0 || decoded.numberOfChannels === 0) return null;

  const totalSamples = Math.max(1, Math.round(dur * sampleRate));
  const offlineCtx = new OfflineAudioContext(2, totalSamples, sampleRate);

  const srcSr = decoded.sampleRate;
  const sStart = Math.max(0, Math.min(decoded.length - 1, Math.floor(params.trimStartSec * srcSr)));
  const sEnd = Math.max(sStart + 1, Math.min(decoded.length, Math.ceil(params.trimEndSec * srcSr)));
  const sliceLen = sEnd - sStart;

  const sliceBuf = offlineCtx.createBuffer(2, sliceLen, srcSr);
  const ch0 = decoded.getChannelData(0);
  const ch1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : ch0;
  sliceBuf.getChannelData(0).set(ch0.subarray(sStart, sEnd));
  sliceBuf.getChannelData(1).set(ch1.subarray(sStart, sEnd));

  const srcNode = offlineCtx.createBufferSource();
  srcNode.buffer = sliceBuf;

  const gainNode = offlineCtx.createGain();
  const gainVal = Math.max(0, Math.min(1.5, params.volume / 100));
  const fade = Math.min(0.008, dur * 0.15);
  gainNode.gain.setValueAtTime(0, 0);
  gainNode.gain.linearRampToValueAtTime(gainVal, fade);
  gainNode.gain.setValueAtTime(gainVal, Math.max(fade, dur - fade));
  gainNode.gain.linearRampToValueAtTime(0, dur);

  srcNode.connect(gainNode);
  gainNode.connect(offlineCtx.destination);
  srcNode.start(0);
  srcNode.stop(dur);

  return await offlineCtx.startRendering();
}

async function pickStickerVideoCodec(container: "mp4" | "webm", bitrateBps: number, fps: number) {
  if (typeof VideoEncoder === "undefined") return null;
  const candidates =
    container === "mp4"
      ? [
          { codec: "avc1.64001F", muxer: "avc" as const },
          { codec: "avc1.4D401F", muxer: "avc" as const },
          { codec: "avc1.42E01F", muxer: "avc" as const },
        ]
      : [
          { codec: "vp09.00.31.08", muxer: "V_VP9" as const },
          { codec: "vp8", muxer: "V_VP8" as const },
        ];
  for (const c of candidates) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec: c.codec,
        width: STICKER_SIZE,
        height: STICKER_SIZE,
        bitrate: bitrateBps,
        framerate: fps,
        latencyMode: "quality",
        ...(container === "mp4" ? { avc: { format: "avc" } } : {}),
      });
      if (support.supported) return c;
    } catch {
      // continue
    }
  }
  return null;
}

async function pickStickerAudioCodec(container: "mp4" | "webm") {
  if (typeof AudioEncoder === "undefined") return null;
  const spec =
    container === "mp4"
      ? { codec: "mp4a.40.2", bitrate: 160_000 }
      : { codec: "opus", bitrate: 128_000 };
  try {
    const support = await AudioEncoder.isConfigSupported({
      codec: spec.codec,
      sampleRate: 48000,
      numberOfChannels: 2,
      bitrate: spec.bitrate,
    });
    return support.supported ? spec : null;
  } catch {
    return null;
  }
}

async function waitQueueRoom(
  enc: {
    encodeQueueSize: number;
    addEventListener: EventTarget["addEventListener"];
    removeEventListener: EventTarget["removeEventListener"];
  },
  limit = 6
) {
  while (enc.encodeQueueSize > limit) {
    await new Promise<void>((resolve) => {
      const done = () => {
        window.clearTimeout(t);
        enc.removeEventListener("dequeue", done);
        resolve();
      };
      const t = window.setTimeout(done, 40);
      enc.addEventListener("dequeue", done, { once: true });
    });
  }
}

/**
 * Exports a 512x512 square sticker video clip (MP4 or WebM) with trimmed stereo audio,
 * respecting mute/volume, sticker border/corner radius, fit mode, and captions.
 */
export async function exportSquareStickerVideoWithAudio(params: {
  sourceKind: "gif" | "video";
  srcDataUrl: string;
  trimStartSec: number;
  trimEndSec: number;
  muteAudio: boolean;
  volume: number;
  style: StickerStyleConfig;
  targetFormat: "mp4" | "webm";
  decodedGif?: DecodedGifSequence | null;
  onProgress?: (pct: number) => void;
}): Promise<SquareVideoStickerExportResult> {
  const { sourceKind, srcDataUrl, style, targetFormat, onProgress } = params;
  const fps = 30;
  const bitrateBps = 2_800_000;

  let vid: HTMLVideoElement | null = null;
  let gifSeq: DecodedGifSequence | null = params.decodedGif ?? null;

  try {
    let rawDur = 3;
    if (sourceKind === "gif") {
      if (!gifSeq) gifSeq = await decodeAnimatedGif(srcDataUrl);
      rawDur = gifSeq.totalDurationSec;
    } else {
      vid = await loadVideoElement(srcDataUrl);
      rawDur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 3;
    }

    const tStart = Math.max(0, Math.min(rawDur - 0.25, params.trimStartSec));
    const tEnd = Math.max(tStart + 0.25, Math.min(rawDur, params.trimEndSec || rawDur));
    const durationSec = Math.max(0.25, tEnd - tStart);
    const totalFrames = Math.max(2, Math.round(durationSec * fps));
    const exactLockedDurationSec = totalFrames / fps;

    onProgress?.(8);
    const mixedAudio =
      sourceKind === "video"
        ? await decodeAndMixAudioSegment({
            srcDataUrl,
            trimStartSec: tStart,
            trimEndSec: tEnd,
            muteAudio: params.muteAudio,
            volume: params.volume,
          })
        : null;
    onProgress?.(14);

    const canvas = document.createElement("canvas");
    canvas.width = STICKER_SIZE;
    canvas.height = STICKER_SIZE;
    const ctx = canvas.getContext("2d")!;
    const scratch = document.createElement("canvas");

    const drawFrameAt = async (globalLocalSec: number) => {
      ctx.fillStyle = "#111214";
      ctx.fillRect(0, 0, STICKER_SIZE, STICKER_SIZE);
      if (sourceKind === "gif" && gifSeq) {
        const targetSec = (tStart + globalLocalSec) % Math.max(0.1, gifSeq.totalDurationSec);
        let chosen = gifSeq.frames[0];
        for (const f of gifSeq.frames) {
          if (f.startSec <= targetSec) chosen = f;
          else break;
        }
        drawStyledStickerFrame(ctx, chosen.canvas, gifSeq.width, gifSeq.height, style, {
          hasSourceTransparency: gifSeq.hasTransparency,
          silhouetteScratch: scratch,
        });
      } else if (vid) {
        const sampleTime = Math.min(rawDur - 0.008, tStart + globalLocalSec);
        await seekVideoTo(vid, sampleTime);
        drawStyledStickerFrame(
          ctx,
          vid,
          vid.videoWidth || STICKER_SIZE,
          vid.videoHeight || STICKER_SIZE,
          style
        );
      }
    };

    const wantMp4 = targetFormat === "mp4";
    const directV = await pickStickerVideoCodec(wantMp4 ? "mp4" : "webm", bitrateBps, fps);
    const directA = mixedAudio ? await pickStickerAudioCodec(wantMp4 ? "mp4" : "webm") : null;

    let intermediateWebmForMp4 = false;
    let activeContainer: "mp4" | "webm" = wantMp4 ? "mp4" : "webm";
    let chosenV = directV;
    let chosenA = directA;

    if (wantMp4 && (!directV || (mixedAudio && !directA))) {
      const fallbackV = await pickStickerVideoCodec("webm", 4_500_000, fps);
      const fallbackA = mixedAudio ? await pickStickerAudioCodec("webm") : null;
      if (fallbackV && (!mixedAudio || fallbackA)) {
        intermediateWebmForMp4 = true;
        activeContainer = "webm";
        chosenV = fallbackV;
        chosenA = fallbackA;
      }
    }

    if (chosenV && typeof VideoFrame !== "undefined") {
      try {
        let encErr: Error | null = null;
        const renderCap = intermediateWebmForMp4 ? 78 : 95;

        if (activeContainer === "mp4") {
          const mp4Target = new Mp4ArrayBufferTarget();
          const muxer = new Mp4Muxer({
            target: mp4Target,
            video: { codec: "avc", width: STICKER_SIZE, height: STICKER_SIZE, frameRate: fps },
            audio:
              mixedAudio && chosenA
                ? { codec: "aac", numberOfChannels: 2, sampleRate: mixedAudio.sampleRate }
                : undefined,
            fastStart: "in-memory",
            firstTimestampBehavior: "offset",
          });

          const vEnc = new VideoEncoder({
            output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
            error: (e) => {
              encErr = e instanceof Error ? e : new Error(String(e));
            },
          });
          vEnc.configure({
            codec: chosenV.codec,
            width: STICKER_SIZE,
            height: STICKER_SIZE,
            bitrate: bitrateBps,
            framerate: fps,
            latencyMode: "quality",
            avc: { format: "avc" },
          });

          let aEnc: AudioEncoder | null = null;
          if (mixedAudio && chosenA && typeof AudioData !== "undefined") {
            aEnc = new AudioEncoder({
              output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
              error: (e) => {
                encErr = e instanceof Error ? e : new Error(String(e));
              },
            });
            aEnc.configure({
              codec: chosenA.codec,
              sampleRate: mixedAudio.sampleRate,
              numberOfChannels: 2,
              bitrate: chosenA.bitrate,
            });
          }

          for (let i = 0; i < totalFrames; i++) {
            if (encErr) throw encErr;
            await drawFrameAt(Math.min(durationSec - 0.001, i / fps));
            const tsUs = Math.round((i * 1_000_000) / fps);
            const durUs = Math.round(((i + 1) * 1_000_000) / fps) - tsUs;
            const vf = new VideoFrame(canvas, { timestamp: tsUs, duration: durUs });
            await waitQueueRoom(vEnc);
            vEnc.encode(vf, { keyFrame: i === 0 || i % fps === 0 });
            vf.close();
            if (i % 3 === 0 || i === totalFrames - 1) {
              onProgress?.(14 + Math.round(((i + 1) / totalFrames) * (renderCap - 14)));
              await new Promise((r) => window.setTimeout(r, 0));
            }
          }

          if (aEnc && mixedAudio) {
            const maxSamples = Math.min(
              mixedAudio.length,
              Math.round(exactLockedDurationSec * mixedAudio.sampleRate)
            );
            const c0 = mixedAudio.getChannelData(0);
            const c1 = mixedAudio.numberOfChannels > 1 ? mixedAudio.getChannelData(1) : c0;
            for (let off = 0; off < maxSamples; off += 1024) {
              if (encErr) throw encErr;
              const n = Math.min(1024, maxSamples - off);
              const planar = new Float32Array(n * 2);
              planar.set(c0.subarray(off, off + n), 0);
              planar.set(c1.subarray(off, off + n), n);
              const ad = new AudioData({
                format: "f32-planar",
                sampleRate: mixedAudio.sampleRate,
                numberOfChannels: 2,
                numberOfFrames: n,
                timestamp: Math.round((off * 1_000_000) / mixedAudio.sampleRate),
                data: planar,
              });
              await waitQueueRoom(aEnc, 12);
              aEnc.encode(ad);
              ad.close();
            }
            await aEnc.flush();
            aEnc.close();
          }

          await vEnc.flush();
          vEnc.close();
          if (encErr) throw encErr;

          muxer.finalize();
          const outBlob = new Blob([mp4Target.buffer], { type: "video/mp4" });
          const dataUrl = await blobToDataUrl(outBlob);
          onProgress?.(100);
          return {
            blob: outBlob,
            dataUrl,
            mimeType: "video/mp4",
            ext: "mp4",
            sizeBytes: outBlob.size,
            durationSec: exactLockedDurationSec,
            hasAudioTrack: Boolean(mixedAudio && chosenA),
          };
        } else {
          const webmTarget = new WebmArrayBufferTarget();
          const muxer = new WebmMuxer({
            target: webmTarget,
            video: {
              codec: chosenV.muxer === "V_VP8" ? "V_VP8" : "V_VP9",
              width: STICKER_SIZE,
              height: STICKER_SIZE,
              frameRate: fps,
            },
            audio:
              mixedAudio && chosenA
                ? { codec: "A_OPUS", numberOfChannels: 2, sampleRate: mixedAudio.sampleRate }
                : undefined,
            firstTimestampBehavior: "offset",
          });

          const vEnc = new VideoEncoder({
            output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
            error: (e) => {
              encErr = e instanceof Error ? e : new Error(String(e));
            },
          });
          vEnc.configure({
            codec: chosenV.codec,
            width: STICKER_SIZE,
            height: STICKER_SIZE,
            bitrate: intermediateWebmForMp4 ? 4_500_000 : bitrateBps,
            framerate: fps,
            latencyMode: "quality",
          });

          let aEnc: AudioEncoder | null = null;
          if (mixedAudio && chosenA && typeof AudioData !== "undefined") {
            aEnc = new AudioEncoder({
              output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
              error: (e) => {
                encErr = e instanceof Error ? e : new Error(String(e));
              },
            });
            aEnc.configure({
              codec: chosenA.codec,
              sampleRate: mixedAudio.sampleRate,
              numberOfChannels: 2,
              bitrate: chosenA.bitrate,
            });
          }

          for (let i = 0; i < totalFrames; i++) {
            if (encErr) throw encErr;
            await drawFrameAt(Math.min(durationSec - 0.001, i / fps));
            const tsUs = Math.round((i * 1_000_000) / fps);
            const durUs = Math.round(((i + 1) * 1_000_000) / fps) - tsUs;
            const vf = new VideoFrame(canvas, { timestamp: tsUs, duration: durUs });
            await waitQueueRoom(vEnc);
            vEnc.encode(vf, { keyFrame: i === 0 || i % fps === 0 });
            vf.close();
            if (i % 3 === 0 || i === totalFrames - 1) {
              onProgress?.(14 + Math.round(((i + 1) / totalFrames) * (renderCap - 14)));
              await new Promise((r) => window.setTimeout(r, 0));
            }
          }

          if (aEnc && mixedAudio) {
            const maxSamples = Math.min(
              mixedAudio.length,
              Math.round(exactLockedDurationSec * mixedAudio.sampleRate)
            );
            const c0 = mixedAudio.getChannelData(0);
            const c1 = mixedAudio.numberOfChannels > 1 ? mixedAudio.getChannelData(1) : c0;
            for (let off = 0; off < maxSamples; off += 1024) {
              if (encErr) throw encErr;
              const n = Math.min(1024, maxSamples - off);
              const planar = new Float32Array(n * 2);
              planar.set(c0.subarray(off, off + n), 0);
              planar.set(c1.subarray(off, off + n), n);
              const ad = new AudioData({
                format: "f32-planar",
                sampleRate: mixedAudio.sampleRate,
                numberOfChannels: 2,
                numberOfFrames: n,
                timestamp: Math.round((off * 1_000_000) / mixedAudio.sampleRate),
                data: planar,
              });
              await waitQueueRoom(aEnc, 12);
              aEnc.encode(ad);
              ad.close();
            }
            await aEnc.flush();
            aEnc.close();
          }

          await vEnc.flush();
          vEnc.close();
          if (encErr) throw encErr;

          muxer.finalize();
          const webmBlob = new Blob([webmTarget.buffer], { type: "video/webm" });

          if (intermediateWebmForMp4 && wantMp4) {
            onProgress?.(85);
            const mp4 = await transcodeWebmBlobToMp4(webmBlob, 2.8, {
              fps,
              exactDurationSec: exactLockedDurationSec,
              targetFormat: "mp4",
            });
            onProgress?.(100);
            return {
              blob: mp4.blob,
              dataUrl: mp4.dataUrl,
              mimeType: "video/mp4",
              ext: "mp4",
              sizeBytes: mp4.blob.size,
              durationSec: exactLockedDurationSec,
              hasAudioTrack: Boolean(mixedAudio && chosenA),
            };
          }

          const dataUrl = await blobToDataUrl(webmBlob);
          onProgress?.(100);
          return {
            blob: webmBlob,
            dataUrl,
            mimeType: "video/webm",
            ext: "webm",
            sizeBytes: webmBlob.size,
            durationSec: exactLockedDurationSec,
            hasAudioTrack: Boolean(mixedAudio && chosenA),
          };
        }
      } catch {
        // Gracefully fall through to MediaRecorder fallback below
      }
    }

    // Secondary fallback (MediaRecorder + optional FFmpeg normalize)
    const stream = canvas.captureStream(fps);
    let playAudioCtx: AudioContext | null = null;
    let playAudioSrc: AudioBufferSourceNode | null = null;
    if (mixedAudio) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        playAudioCtx = new AudioCtx();
        const dest = playAudioCtx.createMediaStreamDestination();
        playAudioSrc = playAudioCtx.createBufferSource();
        playAudioSrc.buffer = mixedAudio;
        playAudioSrc.connect(dest);
        dest.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr));
      }
    }

    const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
      ? "video/webm;codecs=vp9,opus"
      : MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")
        ? "video/webm;codecs=vp8,opus"
        : "video/webm";

    const recorder = new MediaRecorder(stream, {
      mimeType: mime,
      videoBitsPerSecond: 4_500_000,
      audioBitsPerSecond: 160_000,
    });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };

    await drawFrameAt(0);
    recorder.start(100);
    if (playAudioSrc && playAudioCtx) {
      if (playAudioCtx.state === "suspended") await playAudioCtx.resume().catch(() => {});
      playAudioSrc.start(0);
    }

    const frameDelayMs = Math.round(1000 / fps);
    for (let i = 0; i < totalFrames; i++) {
      await drawFrameAt(Math.min(durationSec - 0.001, i / fps));
      onProgress?.(14 + Math.round(((i + 1) / totalFrames) * (wantMp4 ? 62 : 76)));
      await new Promise((r) => window.setTimeout(r, frameDelayMs));
    }

    try {
      playAudioSrc?.stop();
    } catch {
      // ignore
    }

    const recordedBlob = await new Promise<Blob>((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
      recorder.stop();
    });
    if (playAudioCtx) await playAudioCtx.close().catch(() => {});

    if (wantMp4) {
      onProgress?.(85);
      const mp4 = await transcodeWebmBlobToMp4(recordedBlob, 2.8, {
        fps,
        exactDurationSec: exactLockedDurationSec,
        targetFormat: "mp4",
      });
      onProgress?.(100);
      return {
        blob: mp4.blob,
        dataUrl: mp4.dataUrl,
        mimeType: "video/mp4",
        ext: "mp4",
        sizeBytes: mp4.blob.size,
        durationSec: exactLockedDurationSec,
        hasAudioTrack: Boolean(mixedAudio),
      };
    }

    if (!isTauriRuntime() || hasCompanionServerConfigured()) {
      try {
        const cleanWebm = await transcodeWebmBlobToMp4(recordedBlob, 2.8, {
          fps,
          exactDurationSec: exactLockedDurationSec,
          targetFormat: "webm",
        });
        onProgress?.(100);
        return {
          blob: cleanWebm.blob,
          dataUrl: cleanWebm.dataUrl,
          mimeType: "video/webm",
          ext: "webm",
          sizeBytes: cleanWebm.blob.size,
          durationSec: exactLockedDurationSec,
          hasAudioTrack: Boolean(mixedAudio),
        };
      } catch {
        // use recorded WebM directly
      }
    }

    const dataUrl = await blobToDataUrl(recordedBlob);
    onProgress?.(100);
    return {
      blob: recordedBlob,
      dataUrl,
      mimeType: "video/webm",
      ext: "webm",
      sizeBytes: recordedBlob.size,
      durationSec: exactLockedDurationSec,
      hasAudioTrack: Boolean(mixedAudio),
    };
  } finally {
    if (vid) {
      try {
        vid.pause();
        vid.removeAttribute("src");
        vid.load();
      } catch {
        // ignore
      }
    }
  }
}
