import {
  ArrayBufferTarget as Mp4ArrayBufferTarget,
  Muxer as Mp4Muxer,
} from "mp4-muxer";
import {
  ArrayBufferTarget as WebmArrayBufferTarget,
  Muxer as WebmMuxer,
} from "webm-muxer";
import {
  PhotoCropRect,
  VideoExportFps,
  VideoFilterId,
  VideoQualityPreset,
  VideoTimelineClip,
} from "../types/studio";
import { hasCompanionServerConfigured, isTauriRuntime, transcodeWebmBlobToMp4 } from "./runtimeBridge";

export interface VideoQualityPresetSpec {
  id: VideoQualityPreset;
  label: string;
  badge: string;
  maxLongEdge: number;
  maxShortEdge: number;
  bitrate30Mbps: number;
  bitrate60Mbps: number;
}

export const VIDEO_QUALITY_PRESETS: Record<VideoQualityPreset, VideoQualityPresetSpec> = {
  hemat: {
    id: "hemat",
    label: "Hemat",
    badge: "720p · Ringan",
    maxLongEdge: 1280,
    maxShortEdge: 720,
    bitrate30Mbps: 3.5,
    bitrate60Mbps: 5.0,
  },
  seimbang: {
    id: "seimbang",
    label: "Seimbang",
    badge: "1080p · Jernih",
    maxLongEdge: 1920,
    maxShortEdge: 1080,
    bitrate30Mbps: 7.5,
    bitrate60Mbps: 10.5,
  },
  tinggi: {
    id: "tinggi",
    label: "Tinggi",
    badge: "1080p · Tajam",
    maxLongEdge: 1920,
    maxShortEdge: 1080,
    bitrate30Mbps: 14.0,
    bitrate60Mbps: 19.0,
  },
  ultra: {
    id: "ultra",
    label: "Ultra",
    badge: "Asli / 4K",
    maxLongEdge: 3840,
    maxShortEdge: 2160,
    bitrate30Mbps: 24.0,
    bitrate60Mbps: 32.0,
  },
};

export interface VideoEditParams {
  startTime: number;
  endTime: number;
  speed: number;
  aspect: "original" | "16:9" | "9:16" | "1:1" | "4:5";
  filter: VideoFilterId;
  overlayText: string;
  muteAudio: boolean;
  targetFormat: "mp4" | "webm" | "gif" | "wav";
  qualityBitrateMbps: number;
  maxWidth: number;
  qualityPreset?: VideoQualityPreset;
  fps?: VideoExportFps;
  clips?: VideoTimelineClip[];
  cropRect?: PhotoCropRect;
  rotation?: 0 | 90 | 180 | 270;
  flipH?: boolean;
  brightness?: number; // -50..50
  contrast?: number; // -50..50
  saturation?: number; // -100..100
  warmth?: number; // -50..50
  textPosition?: "top" | "center" | "bottom";
  volume?: number; // 0..100
}

export function resolveExportQualityConfig(edit: {
  qualityPreset?: VideoQualityPreset;
  fps?: VideoExportFps;
  qualityBitrateMbps?: number;
  maxWidth?: number;
}): {
  fps: VideoExportFps;
  bitrateMbps: number;
  maxLongEdge: number;
  maxShortEdge: number;
  usePresetBounds: boolean;
} {
  const fps: VideoExportFps = edit.fps === 60 ? 60 : 30;
  if (edit.qualityPreset && VIDEO_QUALITY_PRESETS[edit.qualityPreset]) {
    const spec = VIDEO_QUALITY_PRESETS[edit.qualityPreset];
    return {
      fps,
      bitrateMbps: fps === 60 ? spec.bitrate60Mbps : spec.bitrate30Mbps,
      maxLongEdge: spec.maxLongEdge,
      maxShortEdge: spec.maxShortEdge,
      usePresetBounds: true,
    };
  }
  const fallbackMbps = Math.max(1.5, edit.qualityBitrateMbps || 7.5);
  const fallbackMaxW = Math.max(320, edit.maxWidth || 1280);
  return {
    fps,
    bitrateMbps: fallbackMbps,
    maxLongEdge: fallbackMaxW,
    maxShortEdge: fallbackMaxW,
    usePresetBounds: false,
  };
}

export function buildVideoCssFilter(params: {
  filter: VideoFilterId;
  brightness?: number;
  contrast?: number;
  saturation?: number;
  warmth?: number;
}): string {
  const parts: string[] = [];

  const b = 1 + (params.brightness ?? 0) / 100;
  const c = 1 + (params.contrast ?? 0) / 100;
  const s = Math.max(0, 1 + (params.saturation ?? 0) / 100);
  const w = params.warmth ?? 0;

  if (Math.abs(b - 1) > 0.005) parts.push(`brightness(${b.toFixed(2)})`);
  if (Math.abs(c - 1) > 0.005) parts.push(`contrast(${c.toFixed(2)})`);
  if (Math.abs(s - 1) > 0.005) parts.push(`saturate(${s.toFixed(2)})`);

  if (w > 2) {
    parts.push(`sepia(${Math.min(0.45, (w / 50) * 0.35).toFixed(2)})`);
  } else if (w < -2) {
    parts.push(`hue-rotate(${Math.round((w / 50) * 14)}deg)`);
  }

  switch (params.filter) {
    case "warm":
      parts.push("sepia(0.24) saturate(1.22) brightness(1.03)");
      break;
    case "bw":
      parts.push("grayscale(1) contrast(1.18)");
      break;
    case "high-contrast":
      parts.push("contrast(1.32) saturate(1.12)");
      break;
    case "vintage":
      parts.push("sepia(0.36) contrast(0.94) brightness(0.98)");
      break;
    case "cine":
      parts.push("contrast(1.14) saturate(0.9) hue-rotate(-6deg)");
      break;
    case "vibrant":
      parts.push("saturate(1.38) contrast(1.08)");
      break;
    default:
      break;
  }

  return parts.length > 0 ? parts.join(" ") : "none";
}

function computeTargetDimensions(params: {
  srcW: number;
  srcH: number;
  rotation: 0 | 90 | 180 | 270;
  cropRect?: PhotoCropRect;
  aspect: VideoEditParams["aspect"];
  maxWidth: number;
  qualityPreset?: VideoQualityPreset;
  isGif?: boolean;
}): {
  w: number;
  h: number;
  rotW: number;
  rotH: number;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
} {
  const swapped = params.rotation === 90 || params.rotation === 270;
  const rotW = Math.max(2, swapped ? params.srcH : params.srcW);
  const rotH = Math.max(2, swapped ? params.srcW : params.srcH);

  let sx = 0;
  let sy = 0;
  let sw = rotW;
  let sh = rotH;

  const cr = params.cropRect;
  const hasCustomCrop =
    cr && (cr.x > 0.002 || cr.y > 0.002 || cr.width < 0.996 || cr.height < 0.996);

  if (hasCustomCrop && cr) {
    sx = Math.max(0, Math.min(rotW - 2, Math.round(cr.x * rotW)));
    sy = Math.max(0, Math.min(rotH - 2, Math.round(cr.y * rotH)));
    sw = Math.max(2, Math.min(rotW - sx, Math.round(cr.width * rotW)));
    sh = Math.max(2, Math.min(rotH - sy, Math.round(cr.height * rotH)));
  } else if (params.aspect !== "original") {
    const [aw, ah] = params.aspect.split(":").map(Number);
    const targetRatio = aw / ah;
    if (rotW / rotH > targetRatio) {
      sw = Math.max(2, Math.round(rotH * targetRatio));
      sx = Math.round((rotW - sw) / 2);
    } else {
      sh = Math.max(2, Math.round(rotW / targetRatio));
      sy = Math.round((rotH - sh) / 2);
    }
  }

  let w = sw;
  let h = sh;

  if (params.isGif) {
    const maxGifEdge = 480;
    const scale = Math.min(1, maxGifEdge / Math.max(w, h));
    w = Math.round(w * scale);
    h = Math.round(h * scale);
  } else if (params.qualityPreset && VIDEO_QUALITY_PRESETS[params.qualityPreset]) {
    const spec = VIDEO_QUALITY_PRESETS[params.qualityPreset];
    const longSide = Math.max(w, h);
    const shortSide = Math.min(w, h);
    const scale = Math.min(1, spec.maxLongEdge / longSide, spec.maxShortEdge / shortSide);
    w = Math.round(w * scale);
    h = Math.round(h * scale);
  } else if (w > params.maxWidth) {
    h = Math.round((h * params.maxWidth) / w);
    w = params.maxWidth;
  }

  return {
    w: Math.max(2, w - (w % 2)),
    h: Math.max(2, h - (h % 2)),
    rotW,
    rotH,
    sx,
    sy,
    sw,
    sh,
  };
}

function encodeAudioBufferToWav(audioBuffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, audioBuffer.numberOfChannels);
  const sampleRate = audioBuffer.sampleRate;
  const length = audioBuffer.length * numChannels * 2;
  const buffer = new ArrayBuffer(44 + length);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + length, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, length, true);

  let offset = 44;
  for (let i = 0; i < audioBuffer.length; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, audioBuffer.getChannelData(ch)[i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([buffer], { type: "audio/wav" });
}

function encodeGifFrames(frames: ImageData[], delayCs: number): Blob {
  const width = frames[0].width;
  const height = frames[0].height;
  const bytes: number[] = [];
  const pushStr = (s: string) => {
    for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i));
  };
  const push16 = (v: number) => {
    bytes.push(v & 0xff, (v >> 8) & 0xff);
  };

  const palette: number[] = [];
  for (let r = 0; r < 6; r++) {
    for (let g = 0; g < 6; g++) {
      for (let b = 0; b < 6; b++) {
        palette.push(r * 51, g * 51, b * 51);
      }
    }
  }
  for (let i = 216; i < 256; i++) {
    const v = Math.round(((i - 216) / 39) * 255);
    palette.push(v, v, v);
  }

  pushStr("GIF89a");
  push16(width);
  push16(height);
  bytes.push(0xf7, 0, 0);
  for (let i = 0; i < palette.length; i++) bytes.push(palette[i]);

  bytes.push(0x21, 0xff, 11);
  pushStr("NETSCAPE2.0");
  bytes.push(3, 1, 0, 0, 0);

  for (const frame of frames) {
    bytes.push(0x21, 0xf9, 4, 0x04);
    push16(delayCs);
    bytes.push(0, 0);

    bytes.push(0x2c);
    push16(0);
    push16(0);
    push16(width);
    push16(height);
    bytes.push(0);

    bytes.push(8);
    const data = frame.data;
    const pixels = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) {
      const r = Math.round(data[i * 4] / 51);
      const g = Math.round(data[i * 4 + 1] / 51);
      const b = Math.round(data[i * 4 + 2] / 51);
      pixels[i] = r * 36 + g * 6 + b;
    }

    const bitStream: number[] = [];
    let bitBuf = 0;
    let bitCount = 0;
    const writeBits = (code: number, size: number) => {
      bitBuf |= code << bitCount;
      bitCount += size;
      while (bitCount >= 8) {
        bitStream.push(bitBuf & 0xff);
        bitBuf >>= 8;
        bitCount -= 8;
      }
    };

    const CLEAR = 256;
    const EOI = 257;
    writeBits(CLEAR, 9);
    let sinceClear = 0;
    for (let i = 0; i < pixels.length; i++) {
      writeBits(pixels[i], 9);
      sinceClear++;
      if (sinceClear >= 240) {
        writeBits(CLEAR, 9);
        sinceClear = 0;
      }
    }
    writeBits(EOI, 9);
    if (bitCount > 0) bitStream.push(bitBuf & 0xff);

    for (let i = 0; i < bitStream.length; i += 255) {
      const chunk = bitStream.slice(i, i + 255);
      bytes.push(chunk.length, ...chunk);
    }
    bytes.push(0);
  }

  bytes.push(0x3b);
  return new Blob([new Uint8Array(bytes)], { type: "image/gif" });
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
      if (video.readyState >= 2) {
        settle();
      } else {
        window.setTimeout(settle, 250);
      }
    };
    video.onerror = () => {
      if (done) return;
      done = true;
      reject(new Error("Gagal membaca metadata berkas video."));
    };
  });
}

function seekVideoTo(video: HTMLVideoElement, timeSec: number, timeoutMs = 700): Promise<void> {
  return new Promise((resolve) => {
    const maxTime = Number.isFinite(video.duration) && video.duration > 0.02
      ? Math.max(0, video.duration - 0.004)
      : timeSec;
    const clamped = Math.max(0, Math.min(maxTime, timeSec));
    if (Math.abs(video.currentTime - clamped) < 0.003 && video.readyState >= 2) {
      resolve();
      return;
    }
    let settled = false;
    const timer = window.setTimeout(() => {
      done();
    }, timeoutMs);
    const done = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeEventListener("seeked", done);
      resolve();
    };
    video.addEventListener("seeked", done);
    video.currentTime = clamped;
  });
}

export async function extractVideoFilmstrip(
  srcDataUrl: string,
  frameCount = 8
): Promise<string[]> {
  try {
    const video = await loadVideoElement(srcDataUrl);
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 3;
    const vw = video.videoWidth || 320;
    const vh = video.videoHeight || 180;
    const thumbH = 64;
    const thumbW = Math.max(40, Math.round((vw / Math.max(1, vh)) * thumbH));

    const canvas = document.createElement("canvas");
    canvas.width = thumbW;
    canvas.height = thumbH;
    const ctx = canvas.getContext("2d")!;

    const thumbs: string[] = [];
    for (let i = 0; i < frameCount; i++) {
      const t = ((i + 0.3) / frameCount) * dur;
      await seekVideoTo(video, t);
      ctx.drawImage(video, 0, 0, thumbW, thumbH);
      thumbs.push(canvas.toDataURL("image/jpeg", 0.65));
    }
    video.removeAttribute("src");
    video.load();
    return thumbs;
  } catch {
    return [];
  }
}

export async function captureVideoFrameAtTime(
  srcDataUrl: string,
  timeSec: number,
  options?: { filterCss?: string; rotation?: 0 | 90 | 180 | 270; flipH?: boolean }
): Promise<string> {
  const video = await loadVideoElement(srcDataUrl);
  await seekVideoTo(video, timeSec);
  const rotation = options?.rotation ?? 0;
  const swapped = rotation === 90 || rotation === 270;
  const srcW = video.videoWidth || 640;
  const srcH = video.videoHeight || 360;
  const outW = swapped ? srcH : srcW;
  const outH = swapped ? srcW : srcH;

  const scale = Math.min(1, 720 / Math.max(outW, outH));
  const w = Math.max(2, Math.round(outW * scale));
  const h = Math.max(2, Math.round(outH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.save();
  ctx.filter = options?.filterCss || "none";
  ctx.translate(w / 2, h / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.scale(options?.flipH ? -1 : 1, 1);
  const drawW = swapped ? h : w;
  const drawH = swapped ? w : h;
  ctx.drawImage(video, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  const url = canvas.toDataURL("image/jpeg", 0.85);
  video.removeAttribute("src");
  video.load();
  return url;
}

interface NormalizedRenderClip {
  dataUrl: string;
  startTime: number;
  endTime: number;
  speed: number;
  reversed: boolean;
  muted: boolean;
  volume: number;
}

function resolveClipAtTime(
  clips: NormalizedRenderClip[],
  globalSec: number
): { clip: NormalizedRenderClip; targetVideoTime: number } {
  let accum = 0;
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const eff = Math.max(0.2, (c.endTime - c.startTime) / c.speed);
    if (globalSec <= accum + eff || i === clips.length - 1) {
      const localEff = Math.max(0, Math.min(eff, globalSec - accum));
      const rawOffset = localEff * c.speed;
      const targetVideoTime = c.reversed
        ? Math.max(c.startTime, c.endTime - rawOffset)
        : Math.min(c.endTime, c.startTime + rawOffset);
      return { clip: c, targetVideoTime };
    }
    accum += eff;
  }
  const first = clips[0];
  return {
    clip: first,
    targetVideoTime: first.reversed ? first.endTime : first.startTime,
  };
}

/**
 * Decodes, trims, reverses, speed-adjusts, volume-scales, and locks mixed stereo audio
 * to the exact total video duration (`48kHz`). Returns `null` if muted or clips have no audio track.
 */
async function buildMixedAudioBuffer(params: {
  clips: NormalizedRenderClip[];
  totalEffectiveDuration: number;
  masterMuted: boolean;
  masterVolume: number;
}): Promise<AudioBuffer | null> {
  const { clips, totalEffectiveDuration, masterMuted, masterVolume } = params;
  if (masterMuted || masterVolume <= 0) return null;

  const sampleRate = 48000;
  const totalSamples = Math.max(1, Math.round(totalEffectiveDuration * sampleRate));
  const decodedCache = new Map<string, AudioBuffer | null>();

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  const decodeCtx = new AudioCtx();
  let hasAnyAudio = false;
  try {
    for (const c of clips) {
      if (c.muted || c.volume <= 0) continue;
      if (decodedCache.has(c.dataUrl)) continue;
      try {
        const res = await fetch(c.dataUrl);
        const arr = await res.arrayBuffer();
        const decoded = await decodeCtx.decodeAudioData(arr);
        if (decoded && decoded.length > 0 && decoded.numberOfChannels > 0) {
          decodedCache.set(c.dataUrl, decoded);
          hasAnyAudio = true;
        } else {
          decodedCache.set(c.dataUrl, null);
        }
      } catch {
        decodedCache.set(c.dataUrl, null);
      }
    }
  } finally {
    await decodeCtx.close().catch(() => {});
  }

  if (!hasAnyAudio) return null;

  const offlineCtx = new OfflineAudioContext(2, totalSamples, sampleRate);
  let timelineOffset = 0;

  for (const c of clips) {
    const effDur = Math.max(0.2, (c.endTime - c.startTime) / c.speed);
    const srcBuf = decodedCache.get(c.dataUrl);

    if (srcBuf && !c.muted && c.volume > 0) {
      const sr = srcBuf.sampleRate;
      const sStart = Math.max(0, Math.min(srcBuf.length - 1, Math.floor(c.startTime * sr)));
      const sEnd = Math.max(sStart + 1, Math.min(srcBuf.length, Math.ceil(c.endTime * sr)));
      const sliceLen = sEnd - sStart;

      const sliceBuf = offlineCtx.createBuffer(2, sliceLen, sr);
      const srcCh0 = srcBuf.getChannelData(0);
      const srcCh1 = srcBuf.numberOfChannels > 1 ? srcBuf.getChannelData(1) : srcCh0;
      const dstCh0 = sliceBuf.getChannelData(0);
      const dstCh1 = sliceBuf.getChannelData(1);

      if (c.reversed) {
        for (let i = 0; i < sliceLen; i++) {
          const srcIdx = sEnd - 1 - i;
          dstCh0[i] = srcCh0[srcIdx] ?? 0;
          dstCh1[i] = srcCh1[srcIdx] ?? 0;
        }
      } else {
        dstCh0.set(srcCh0.subarray(sStart, sEnd));
        dstCh1.set(srcCh1.subarray(sStart, sEnd));
      }

      const srcNode = offlineCtx.createBufferSource();
      srcNode.buffer = sliceBuf;
      srcNode.playbackRate.value = c.speed;

      const gainNode = offlineCtx.createGain();
      const gainVal = Math.max(0, Math.min(1.5, (masterVolume / 100) * (c.volume / 100)));
      const fadeSec = Math.min(0.008, effDur * 0.15);
      gainNode.gain.setValueAtTime(0, timelineOffset);
      gainNode.gain.linearRampToValueAtTime(gainVal, timelineOffset + fadeSec);
      gainNode.gain.setValueAtTime(gainVal, Math.max(timelineOffset + fadeSec, timelineOffset + effDur - fadeSec));
      gainNode.gain.linearRampToValueAtTime(0, timelineOffset + effDur);

      srcNode.connect(gainNode);
      gainNode.connect(offlineCtx.destination);
      srcNode.start(timelineOffset);
      srcNode.stop(Math.min(totalEffectiveDuration, timelineOffset + effDur + 0.005));
    }

    timelineOffset += effDur;
  }

  return await offlineCtx.startRendering();
}

async function pickSupportedVideoCodec(params: {
  container: "mp4" | "webm";
  width: number;
  height: number;
  bitrateBps: number;
  fps: number;
}): Promise<{ codec: string; muxerCodec: "avc" | "V_VP9" | "V_VP8" } | null> {
  if (typeof VideoEncoder === "undefined") return null;

  const pixels = params.width * params.height;
  const candidates: Array<{ codec: string; muxerCodec: "avc" | "V_VP9" | "V_VP8" }> =
    params.container === "mp4"
      ? pixels > 2_073_600
        ? [
            { codec: "avc1.640033", muxerCodec: "avc" },
            { codec: "avc1.4D4033", muxerCodec: "avc" },
            { codec: "avc1.42E033", muxerCodec: "avc" },
            { codec: "avc1.64002A", muxerCodec: "avc" },
          ]
        : pixels > 921_600
          ? [
              { codec: "avc1.64002A", muxerCodec: "avc" },
              { codec: "avc1.4D402A", muxerCodec: "avc" },
              { codec: "avc1.42E02A", muxerCodec: "avc" },
              { codec: "avc1.640028", muxerCodec: "avc" },
            ]
          : [
              { codec: "avc1.64001F", muxerCodec: "avc" },
              { codec: "avc1.4D401F", muxerCodec: "avc" },
              { codec: "avc1.42E01F", muxerCodec: "avc" },
              { codec: "avc1.42E01E", muxerCodec: "avc" },
            ]
      : [
          { codec: "vp09.00.41.08", muxerCodec: "V_VP9" },
          { codec: "vp09.00.31.08", muxerCodec: "V_VP9" },
          { codec: "vp09.00.10.08", muxerCodec: "V_VP9" },
          { codec: "vp8", muxerCodec: "V_VP8" },
        ];

  for (const item of candidates) {
    try {
      const check = await VideoEncoder.isConfigSupported({
        codec: item.codec,
        width: params.width,
        height: params.height,
        bitrate: params.bitrateBps,
        framerate: params.fps,
        latencyMode: "quality",
        ...(params.container === "mp4" ? { avc: { format: "avc" } } : {}),
      });
      if (check.supported) return item;
    } catch {
      // try next codec profile
    }
  }
  return null;
}

async function pickSupportedAudioCodec(container: "mp4" | "webm"): Promise<{
  codec: string;
  muxerCodec: "aac" | "A_OPUS";
  bitrate: number;
} | null> {
  if (typeof AudioEncoder === "undefined") return null;
  const candidate =
    container === "mp4"
      ? { codec: "mp4a.40.2", muxerCodec: "aac" as const, bitrate: 192_000 }
      : { codec: "opus", muxerCodec: "A_OPUS" as const, bitrate: 160_000 };
  try {
    const check = await AudioEncoder.isConfigSupported({
      codec: candidate.codec,
      sampleRate: 48000,
      numberOfChannels: 2,
      bitrate: candidate.bitrate,
    });
    return check.supported ? candidate : null;
  } catch {
    return null;
  }
}

async function waitForEncoderQueueRoom(encoder: { encodeQueueSize: number; addEventListener: EventTarget["addEventListener"]; removeEventListener: EventTarget["removeEventListener"] }, maxSize = 6): Promise<void> {
  while (encoder.encodeQueueSize > maxSize) {
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(() => {
        encoder.removeEventListener("dequeue", onDequeue);
        resolve();
      }, 40);
      const onDequeue = () => {
        window.clearTimeout(timer);
        encoder.removeEventListener("dequeue", onDequeue);
        resolve();
      };
      encoder.addEventListener("dequeue", onDequeue, { once: true });
    });
  }
}

export async function exportEditedVideo(params: {
  srcDataUrl: string;
  edit: VideoEditParams;
  onProgress?: (pct: number) => void;
}): Promise<{ blob: Blob; dataUrl: string; mimeType: string; ext: string }> {
  const { srcDataUrl, edit, onProgress } = params;

  const clipsToRender: NormalizedRenderClip[] =
    edit.clips && edit.clips.length > 0
      ? edit.clips.map((c) => ({
          dataUrl: c.dataUrl,
          startTime: Math.max(0, c.startTime),
          endTime: Math.max(c.startTime + 0.2, c.endTime),
          speed: Math.max(0.25, c.speed || 1),
          reversed: Boolean(c.reversed),
          muted: Boolean(c.muted),
          volume: typeof c.volume === "number" ? c.volume : 100,
        }))
      : [
          {
            dataUrl: srcDataUrl,
            startTime: Math.max(0, edit.startTime),
            endTime: Math.max(edit.startTime + 0.25, edit.endTime || 3),
            speed: Math.max(0.25, edit.speed || 1),
            reversed: false,
            muted: Boolean(edit.muteAudio),
            volume: typeof edit.volume === "number" ? edit.volume : 100,
          },
        ];

  const totalEffectiveDuration = Math.max(
    0.2,
    clipsToRender.reduce((sum, c) => sum + Math.max(0.2, (c.endTime - c.startTime) / c.speed), 0)
  );

  // Audio-only WAV export (respects multi-clip trims, speed, reverse, and volume)
  if (edit.targetFormat === "wav") {
    onProgress?.(20);
    const mixed = await buildMixedAudioBuffer({
      clips: clipsToRender,
      totalEffectiveDuration,
      masterMuted: false,
      masterVolume: edit.volume ?? 100,
    });
    onProgress?.(75);
    if (mixed) {
      const wavBlob = encodeAudioBufferToWav(mixed);
      const dataUrl = await blobToDataUrl(wavBlob);
      onProgress?.(100);
      return { blob: wavBlob, dataUrl, mimeType: "audio/wav", ext: "wav" };
    }
    const audioCtx = new AudioContext();
    try {
      const sr = 44100;
      const silent = audioCtx.createBuffer(1, Math.round(sr * totalEffectiveDuration), sr);
      const wavBlob = encodeAudioBufferToWav(silent);
      const dataUrl = await blobToDataUrl(wavBlob);
      onProgress?.(100);
      return { blob: wavBlob, dataUrl, mimeType: "audio/wav", ext: "wav" };
    } finally {
      await audioCtx.close().catch(() => {});
    }
  }

  const qualityCfg = resolveExportQualityConfig(edit);
  const firstVideo = await loadVideoElement(clipsToRender[0].dataUrl);
  const videoCache = new Map<string, HTMLVideoElement>([[clipsToRender[0].dataUrl, firstVideo]]);

  const getVideoEl = async (url: string): Promise<HTMLVideoElement> => {
    const existing = videoCache.get(url);
    if (existing) return existing;
    const el = await loadVideoElement(url);
    videoCache.set(url, el);
    return el;
  };

  const cleanupVideos = () => {
    for (const v of videoCache.values()) {
      try {
        v.pause();
        v.removeAttribute("src");
        v.load();
      } catch {
        // ignore
      }
    }
    videoCache.clear();
  };

  try {
    const rotation = edit.rotation ?? 0;
    const flipH = Boolean(edit.flipH);
    const dims = computeTargetDimensions({
      srcW: firstVideo.videoWidth || 1280,
      srcH: firstVideo.videoHeight || 720,
      rotation,
      cropRect: edit.cropRect,
      aspect: edit.aspect,
      maxWidth: edit.maxWidth,
      qualityPreset: edit.qualityPreset,
      isGif: edit.targetFormat === "gif",
    });

    const canvas = document.createElement("canvas");
    canvas.width = dims.w;
    canvas.height = dims.h;
    const ctx = canvas.getContext("2d", { willReadFrequently: edit.targetFormat === "gif" })!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    const rotCanvas = document.createElement("canvas");
    rotCanvas.width = dims.rotW;
    rotCanvas.height = dims.rotH;
    const rctx = rotCanvas.getContext("2d")!;
    rctx.imageSmoothingEnabled = true;
    rctx.imageSmoothingQuality = "high";

    const cssFilter = buildVideoCssFilter({
      filter: edit.filter,
      brightness: edit.brightness,
      contrast: edit.contrast,
      saturation: edit.saturation,
      warmth: edit.warmth,
    });

    const drawVideoFrame = (videoEl: HTMLVideoElement) => {
      ctx.fillStyle = "#111214";
      ctx.fillRect(0, 0, dims.w, dims.h);
      ctx.save();
      ctx.filter = cssFilter;

      if (rotation !== 0 || flipH) {
        rctx.clearRect(0, 0, dims.rotW, dims.rotH);
        rctx.save();
        rctx.translate(dims.rotW / 2, dims.rotH / 2);
        rctx.rotate((rotation * Math.PI) / 180);
        rctx.scale(flipH ? -1 : 1, 1);
        const baseW = rotation === 90 || rotation === 270 ? dims.rotH : dims.rotW;
        const baseH = rotation === 90 || rotation === 270 ? dims.rotW : dims.rotH;
        rctx.drawImage(videoEl, -baseW / 2, -baseH / 2, baseW, baseH);
        rctx.restore();
        ctx.drawImage(rotCanvas, dims.sx, dims.sy, dims.sw, dims.sh, 0, 0, dims.w, dims.h);
      } else {
        const vw = videoEl.videoWidth || dims.rotW;
        const vh = videoEl.videoHeight || dims.rotH;
        const scaleX = vw / dims.rotW;
        const scaleY = vh / dims.rotH;
        ctx.drawImage(
          videoEl,
          dims.sx * scaleX,
          dims.sy * scaleY,
          dims.sw * scaleX,
          dims.sh * scaleY,
          0,
          0,
          dims.w,
          dims.h
        );
      }
      ctx.restore();

      const text = edit.overlayText.trim();
      if (text) {
        const fontPx = Math.max(16, Math.round(dims.h * 0.052));
        ctx.save();
        ctx.font = `700 ${fontPx}px 'Plus Jakarta Sans', sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const pos = edit.textPosition || "bottom";
        const yPos =
          pos === "top"
            ? Math.round(dims.h * 0.12)
            : pos === "center"
              ? Math.round(dims.h * 0.5)
              : Math.round(dims.h * 0.88);
        ctx.lineWidth = Math.max(3, Math.round(fontPx * 0.22));
        ctx.strokeStyle = "rgba(17, 18, 20, 0.85)";
        ctx.strokeText(text, dims.w / 2, yPos, dims.w - 32);
        ctx.fillStyle = "#F2F0EB";
        ctx.fillText(text, dims.w / 2, yPos, dims.w - 32);
        ctx.restore();
      }
    };

    // GIF Animated Export
    if (edit.targetFormat === "gif") {
      const fps = 10;
      const cappedTotal = Math.min(8, totalEffectiveDuration);
      const frameCount = Math.max(4, Math.round(cappedTotal * fps));
      const frames: ImageData[] = [];

      for (let i = 0; i < frameCount; i++) {
        const globalT = (i / frameCount) * cappedTotal;
        const { clip, targetVideoTime } = resolveClipAtTime(clipsToRender, globalT);
        const vidEl = await getVideoEl(clip.dataUrl);
        await seekVideoTo(vidEl, targetVideoTime);
        drawVideoFrame(vidEl);
        frames.push(ctx.getImageData(0, 0, dims.w, dims.h));
        onProgress?.(Math.round(((i + 1) / frameCount) * 88));
      }

      const gifBlob = encodeGifFrames(frames, Math.round(100 / fps));
      const dataUrl = await blobToDataUrl(gifBlob);
      onProgress?.(100);
      return { blob: gifBlob, dataUrl, mimeType: "image/gif", ext: "gif" };
    }

    // Mix multi-clip audio up front (locked to exact video duration)
    onProgress?.(6);
    const mixedAudio = await buildMixedAudioBuffer({
      clips: clipsToRender,
      totalEffectiveDuration,
      masterMuted: edit.muteAudio,
      masterVolume: edit.volume ?? 100,
    });
    onProgress?.(12);

    const fps = qualityCfg.fps;
    const targetBitrateBps = Math.round(qualityCfg.bitrateMbps * 1_000_000);
    const totalFrames = Math.max(1, Math.round(totalEffectiveDuration * fps));
    const exactLockedDurationSec = totalFrames / fps;

    // Determine best deterministic WebCodecs pipeline
    const wantMp4 = edit.targetFormat === "mp4";
    const directVideoCodec = await pickSupportedVideoCodec({
      container: wantMp4 ? "mp4" : "webm",
      width: dims.w,
      height: dims.h,
      bitrateBps: targetBitrateBps,
      fps,
    });
    const directAudioCodec = mixedAudio
      ? await pickSupportedAudioCodec(wantMp4 ? "mp4" : "webm")
      : null;

    // If MP4 wants audio but browser lacks AAC AudioEncoder (e.g. Linux Chrome),
    // encode lossless-grade CFR WebM (VP9+Opus) via WebCodecs and transcode cleanly to MP4!
    let intermediateWebmForMp4 = false;
    let activeContainer: "mp4" | "webm" = wantMp4 ? "mp4" : "webm";
    let chosenVideoCodec = directVideoCodec;
    let chosenAudioCodec = directAudioCodec;

    if (wantMp4 && (!directVideoCodec || (mixedAudio && !directAudioCodec))) {
      const webmFallbackVideo = await pickSupportedVideoCodec({
        container: "webm",
        width: dims.w,
        height: dims.h,
        bitrateBps: Math.max(18_000_000, Math.round(targetBitrateBps * 1.5)),
        fps,
      });
      const webmFallbackAudio = mixedAudio ? await pickSupportedAudioCodec("webm") : null;
      if (webmFallbackVideo && (!mixedAudio || webmFallbackAudio)) {
        intermediateWebmForMp4 = true;
        activeContainer = "webm";
        chosenVideoCodec = webmFallbackVideo;
        chosenAudioCodec = webmFallbackAudio;
      }
    }

    // PRIMARY DETERMINISTIC PATH: WebCodecs Frame-by-Frame CFR + Exact Audio Timestamps
    if (chosenVideoCodec && typeof VideoFrame !== "undefined") {
      try {
        const renderCap = intermediateWebmForMp4 ? 76 : 94;
        const encodeBitrate = intermediateWebmForMp4
          ? Math.max(18_000_000, Math.round(targetBitrateBps * 1.5))
          : targetBitrateBps;

        let encoderErr: Error | null = null;

        if (activeContainer === "mp4") {
          const mp4Target = new Mp4ArrayBufferTarget();
          const muxer = new Mp4Muxer({
            target: mp4Target,
            video: {
              codec: "avc",
              width: dims.w,
              height: dims.h,
              frameRate: fps,
            },
            audio:
              mixedAudio && chosenAudioCodec
                ? {
                    codec: "aac",
                    numberOfChannels: 2,
                    sampleRate: mixedAudio.sampleRate,
                  }
                : undefined,
            fastStart: "in-memory",
            firstTimestampBehavior: "offset",
          });

          const videoEncoder = new VideoEncoder({
            output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
            error: (err) => {
              encoderErr = err instanceof Error ? err : new Error(String(err));
            },
          });

          videoEncoder.configure({
            codec: chosenVideoCodec.codec,
            width: dims.w,
            height: dims.h,
            bitrate: encodeBitrate,
            framerate: fps,
            latencyMode: "quality",
            avc: { format: "avc" },
          });

          let audioEncoder: AudioEncoder | null = null;
          if (mixedAudio && chosenAudioCodec && typeof AudioData !== "undefined") {
            audioEncoder = new AudioEncoder({
              output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
              error: (err) => {
                encoderErr = err instanceof Error ? err : new Error(String(err));
              },
            });
            audioEncoder.configure({
              codec: chosenAudioCodec.codec,
              sampleRate: mixedAudio.sampleRate,
              numberOfChannels: 2,
              bitrate: chosenAudioCodec.bitrate,
            });
          }

          for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
            if (encoderErr) throw encoderErr;
            const globalT = Math.min(totalEffectiveDuration - 0.0005, frameIdx / fps);
            const { clip, targetVideoTime } = resolveClipAtTime(clipsToRender, globalT);
            const vidEl = await getVideoEl(clip.dataUrl);
            await seekVideoTo(vidEl, targetVideoTime);
            drawVideoFrame(vidEl);

            const tsUs = Math.round((frameIdx * 1_000_000) / fps);
            const durUs = Math.round(((frameIdx + 1) * 1_000_000) / fps) - tsUs;
            const vFrame = new VideoFrame(canvas, { timestamp: tsUs, duration: durUs });

            await waitForEncoderQueueRoom(videoEncoder, 6);
            videoEncoder.encode(vFrame, {
              keyFrame: frameIdx === 0 || frameIdx % (fps * 2) === 0,
            });
            vFrame.close();

            if (frameIdx % 3 === 0 || frameIdx === totalFrames - 1) {
              const pct = 12 + Math.round(((frameIdx + 1) / totalFrames) * (renderCap - 12));
              onProgress?.(Math.min(renderCap, pct));
              await new Promise((r) => window.setTimeout(r, 0));
            }
          }

          if (audioEncoder && mixedAudio) {
            const maxAudioSamples = Math.min(
              mixedAudio.length,
              Math.round(exactLockedDurationSec * mixedAudio.sampleRate)
            );
            const ch0 = mixedAudio.getChannelData(0);
            const ch1 = mixedAudio.numberOfChannels > 1 ? mixedAudio.getChannelData(1) : ch0;
            for (let offset = 0; offset < maxAudioSamples; offset += 1024) {
              if (encoderErr) throw encoderErr;
              const frames = Math.min(1024, maxAudioSamples - offset);
              const planar = new Float32Array(frames * 2);
              planar.set(ch0.subarray(offset, offset + frames), 0);
              planar.set(ch1.subarray(offset, offset + frames), frames);
              const aData = new AudioData({
                format: "f32-planar",
                sampleRate: mixedAudio.sampleRate,
                numberOfChannels: 2,
                numberOfFrames: frames,
                timestamp: Math.round((offset * 1_000_000) / mixedAudio.sampleRate),
                data: planar,
              });
              await waitForEncoderQueueRoom(audioEncoder, 12);
              audioEncoder.encode(aData);
              aData.close();
            }
            await audioEncoder.flush();
            audioEncoder.close();
          }

          await videoEncoder.flush();
          videoEncoder.close();
          if (encoderErr) throw encoderErr;

          muxer.finalize();
          const outBlob = new Blob([mp4Target.buffer], { type: "video/mp4" });
          const dataUrl = await blobToDataUrl(outBlob);
          onProgress?.(100);
          return { blob: outBlob, dataUrl, mimeType: "video/mp4", ext: "mp4" };
        } else {
          // WebM Muxer (either final WebM export OR high-bitrate CFR intermediate for FFmpeg MP4)
          const webmTarget = new WebmArrayBufferTarget();
          const muxer = new WebmMuxer({
            target: webmTarget,
            video: {
              codec: chosenVideoCodec.muxerCodec === "V_VP8" ? "V_VP8" : "V_VP9",
              width: dims.w,
              height: dims.h,
              frameRate: fps,
            },
            audio:
              mixedAudio && chosenAudioCodec
                ? {
                    codec: "A_OPUS",
                    numberOfChannels: 2,
                    sampleRate: mixedAudio.sampleRate,
                  }
                : undefined,
            firstTimestampBehavior: "offset",
          });

          const videoEncoder = new VideoEncoder({
            output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
            error: (err) => {
              encoderErr = err instanceof Error ? err : new Error(String(err));
            },
          });

          videoEncoder.configure({
            codec: chosenVideoCodec.codec,
            width: dims.w,
            height: dims.h,
            bitrate: encodeBitrate,
            framerate: fps,
            latencyMode: "quality",
          });

          let audioEncoder: AudioEncoder | null = null;
          if (mixedAudio && chosenAudioCodec && typeof AudioData !== "undefined") {
            audioEncoder = new AudioEncoder({
              output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
              error: (err) => {
                encoderErr = err instanceof Error ? err : new Error(String(err));
              },
            });
            audioEncoder.configure({
              codec: chosenAudioCodec.codec,
              sampleRate: mixedAudio.sampleRate,
              numberOfChannels: 2,
              bitrate: chosenAudioCodec.bitrate,
            });
          }

          for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
            if (encoderErr) throw encoderErr;
            const globalT = Math.min(totalEffectiveDuration - 0.0005, frameIdx / fps);
            const { clip, targetVideoTime } = resolveClipAtTime(clipsToRender, globalT);
            const vidEl = await getVideoEl(clip.dataUrl);
            await seekVideoTo(vidEl, targetVideoTime);
            drawVideoFrame(vidEl);

            const tsUs = Math.round((frameIdx * 1_000_000) / fps);
            const durUs = Math.round(((frameIdx + 1) * 1_000_000) / fps) - tsUs;
            const vFrame = new VideoFrame(canvas, { timestamp: tsUs, duration: durUs });

            await waitForEncoderQueueRoom(videoEncoder, 6);
            videoEncoder.encode(vFrame, {
              keyFrame: frameIdx === 0 || frameIdx % (fps * 2) === 0,
            });
            vFrame.close();

            if (frameIdx % 3 === 0 || frameIdx === totalFrames - 1) {
              const pct = 12 + Math.round(((frameIdx + 1) / totalFrames) * (renderCap - 12));
              onProgress?.(Math.min(renderCap, pct));
              await new Promise((r) => window.setTimeout(r, 0));
            }
          }

          if (audioEncoder && mixedAudio) {
            const maxAudioSamples = Math.min(
              mixedAudio.length,
              Math.round(exactLockedDurationSec * mixedAudio.sampleRate)
            );
            const ch0 = mixedAudio.getChannelData(0);
            const ch1 = mixedAudio.numberOfChannels > 1 ? mixedAudio.getChannelData(1) : ch0;
            for (let offset = 0; offset < maxAudioSamples; offset += 1024) {
              if (encoderErr) throw encoderErr;
              const frames = Math.min(1024, maxAudioSamples - offset);
              const planar = new Float32Array(frames * 2);
              planar.set(ch0.subarray(offset, offset + frames), 0);
              planar.set(ch1.subarray(offset, offset + frames), frames);
              const aData = new AudioData({
                format: "f32-planar",
                sampleRate: mixedAudio.sampleRate,
                numberOfChannels: 2,
                numberOfFrames: frames,
                timestamp: Math.round((offset * 1_000_000) / mixedAudio.sampleRate),
                data: planar,
              });
              await waitForEncoderQueueRoom(audioEncoder, 12);
              audioEncoder.encode(aData);
              aData.close();
            }
            await audioEncoder.flush();
            audioEncoder.close();
          }

          await videoEncoder.flush();
          videoEncoder.close();
          if (encoderErr) throw encoderErr;

          muxer.finalize();
          const webmBlob = new Blob([webmTarget.buffer], { type: "video/webm" });

          if (intermediateWebmForMp4 && wantMp4) {
            onProgress?.(82);
            const mp4 = await transcodeWebmBlobToMp4(webmBlob, qualityCfg.bitrateMbps, {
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
            };
          }

          const dataUrl = await blobToDataUrl(webmBlob);
          onProgress?.(100);
          return { blob: webmBlob, dataUrl, mimeType: "video/webm", ext: "webm" };
        }
      } catch {
        // Gracefully fall through to deterministic MediaRecorder + FFmpeg CFR fallback below
      }
    }

    // SECONDARY FALLBACK PATH (for environments without WebCodecs):
    // Always capture high-bitrate WebM + mixed audio track, NEVER browser's buggy direct MP4 muxer,
    // and enforce exact CFR + duration clamping via FFmpeg when available.
    const canvasStream = canvas.captureStream(fps);
    let playbackAudioCtx: AudioContext | null = null;
    let playbackAudioSource: AudioBufferSourceNode | null = null;

    if (mixedAudio) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        playbackAudioCtx = new AudioCtx();
        const dest = playbackAudioCtx.createMediaStreamDestination();
        playbackAudioSource = playbackAudioCtx.createBufferSource();
        playbackAudioSource.buffer = mixedAudio;
        playbackAudioSource.connect(dest);
        dest.stream.getAudioTracks().forEach((tr) => canvasStream.addTrack(tr));
      }
    }

    const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
      ? "video/webm;codecs=vp9,opus"
      : MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")
        ? "video/webm;codecs=vp8,opus"
        : MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
          ? "video/webm;codecs=vp9"
          : "video/webm";

    const highIntermediateBps = Math.max(16_000_000, Math.round(targetBitrateBps * 2.2));
    const recorder = new MediaRecorder(canvasStream, {
      mimeType: mime,
      videoBitsPerSecond: highIntermediateBps,
      audioBitsPerSecond: 192_000,
    });

    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };

    await seekVideoTo(
      firstVideo,
      clipsToRender[0].reversed ? clipsToRender[0].endTime : clipsToRender[0].startTime
    );
    drawVideoFrame(firstVideo);

    recorder.start(100);
    if (playbackAudioSource && playbackAudioCtx) {
      if (playbackAudioCtx.state === "suspended") {
        await playbackAudioCtx.resume().catch(() => {});
      }
      playbackAudioSource.start(0);
    }

    const renderCap = wantMp4 ? 74 : 90;
    let elapsedAccum = 0;

    for (let idx = 0; idx < clipsToRender.length; idx++) {
      const clip = clipsToRender[idx];
      const vidEl = await getVideoEl(clip.dataUrl);
      const clipEffDur = Math.max(0.2, (clip.endTime - clip.startTime) / clip.speed);

      if (clip.reversed) {
        const steps = Math.max(4, Math.round(clipEffDur * fps));
        for (let s = 0; s <= steps; s++) {
          const frac = s / steps;
          const targetT = clip.endTime - frac * (clip.endTime - clip.startTime);
          await seekVideoTo(vidEl, targetT);
          drawVideoFrame(vidEl);
          const pct =
            12 +
            Math.round(
              ((elapsedAccum + frac * clipEffDur) / totalEffectiveDuration) * (renderCap - 12)
            );
          onProgress?.(Math.min(renderCap, pct));
          await new Promise((r) => window.setTimeout(r, Math.round(1000 / fps)));
        }
      } else {
        await seekVideoTo(vidEl, clip.startTime);
        vidEl.playbackRate = clip.speed;
        await vidEl.play();

        await new Promise<void>((resolve) => {
          let rafId = 0;
          const tick = () => {
            drawVideoFrame(vidEl);
            const localElapsed = Math.max(0, (vidEl.currentTime - clip.startTime) / clip.speed);
            const pct =
              12 +
              Math.round(
                ((elapsedAccum + localElapsed) / totalEffectiveDuration) * (renderCap - 12)
              );
            onProgress?.(Math.min(renderCap, pct));
            if (vidEl.currentTime >= clip.endTime - 0.015 || vidEl.ended) {
              vidEl.pause();
              cancelAnimationFrame(rafId);
              resolve();
              return;
            }
            rafId = requestAnimationFrame(tick);
          };
          rafId = requestAnimationFrame(tick);
        });
      }

      elapsedAccum += clipEffDur;
    }

    try {
      playbackAudioSource?.stop();
    } catch {
      // ignore if already stopped
    }

    const recordedBlob = await new Promise<Blob>((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
      recorder.stop();
    });

    if (playbackAudioCtx) {
      await playbackAudioCtx.close().catch(() => {});
    }

    if (wantMp4) {
      onProgress?.(82);
      const mp4 = await transcodeWebmBlobToMp4(recordedBlob, qualityCfg.bitrateMbps, {
        fps,
        exactDurationSec: totalEffectiveDuration,
        targetFormat: "mp4",
      });
      onProgress?.(100);
      return {
        blob: mp4.blob,
        dataUrl: mp4.dataUrl,
        mimeType: "video/mp4",
        ext: "mp4",
      };
    }

    // For WebM fallback, normalize container duration/CFR through FFmpeg if server/native is available
    if (!isTauriRuntime() || hasCompanionServerConfigured()) {
      try {
        onProgress?.(92);
        const cleanWebm = await transcodeWebmBlobToMp4(recordedBlob, qualityCfg.bitrateMbps, {
          fps,
          exactDurationSec: totalEffectiveDuration,
          targetFormat: "webm",
        });
        onProgress?.(100);
        return {
          blob: cleanWebm.blob,
          dataUrl: cleanWebm.dataUrl,
          mimeType: "video/webm",
          ext: "webm",
        };
      } catch {
        // Keep browser-recorded WebM if server transcode is unavailable
      }
    }

    const dataUrl = await blobToDataUrl(recordedBlob);
    onProgress?.(100);
    return {
      blob: recordedBlob,
      dataUrl,
      mimeType: "video/webm",
      ext: "webm",
    };
  } finally {
    cleanupVideos();
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.readAsDataURL(blob);
  });
}
