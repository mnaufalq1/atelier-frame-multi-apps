import { isTauriRuntime, transcodeWebmBlobToMp4 } from "./runtimeBridge";

export interface VideoEditParams {
  startTime: number;
  endTime: number;
  speed: number;
  aspect: "original" | "16:9" | "9:16" | "1:1" | "4:5";
  filter: "none" | "warm" | "bw" | "high-contrast" | "vintage";
  overlayText: string;
  muteAudio: boolean;
  targetFormat: "mp4" | "webm" | "gif" | "wav";
  qualityBitrateMbps: number;
  maxWidth: number;
}

function getCssFilter(filter: VideoEditParams["filter"]): string {
  switch (filter) {
    case "warm":
      return "sepia(0.25) saturate(1.25) brightness(1.04)";
    case "bw":
      return "grayscale(1) contrast(1.18)";
    case "high-contrast":
      return "contrast(1.32) saturate(1.12)";
    case "vintage":
      return "sepia(0.38) contrast(0.94) brightness(0.98)";
    default:
      return "none";
  }
}

function computeTargetDimensions(
  srcW: number,
  srcH: number,
  aspect: VideoEditParams["aspect"],
  maxWidth: number
): { w: number; h: number } {
  let w = srcW || 1280;
  let h = srcH || 720;

  if (aspect !== "original") {
    const [aw, ah] = aspect.split(":").map(Number);
    const targetRatio = aw / ah;
    if (w / h > targetRatio) {
      w = Math.round(h * targetRatio);
    } else {
      h = Math.round(w / targetRatio);
    }
  }

  if (w > maxWidth) {
    h = Math.round((h * maxWidth) / w);
    w = maxWidth;
  }
  return { w: Math.max(2, w - (w % 2)), h: Math.max(2, h - (h % 2)) };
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

// Lightweight GIF89a LZW encoder for real animated GIF exports from video frames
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

  // Build 6-6-6 RGB web-safe-ish 216-color palette + grayscale padding = 256 colors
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
  bytes.push(0xf7, 0, 0); // Global color table 256 entries
  for (let i = 0; i < palette.length; i++) bytes.push(palette[i]);

  // Netscape 2.0 loop extension
  bytes.push(0x21, 0xff, 11);
  pushStr("NETSCAPE2.0");
  bytes.push(3, 1, 0, 0, 0);

  for (const frame of frames) {
    // Graphic control extension
    bytes.push(0x21, 0xf9, 4, 0x04);
    push16(delayCs);
    bytes.push(0, 0);

    // Image descriptor
    bytes.push(0x2c);
    push16(0);
    push16(0);
    push16(width);
    push16(height);
    bytes.push(0);

    // LZW minimum code size = 8
    bytes.push(8);
    const data = frame.data;
    const pixels = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) {
      const r = Math.round(data[i * 4] / 51);
      const g = Math.round(data[i * 4 + 1] / 51);
      const b = Math.round(data[i * 4 + 2] / 51);
      pixels[i] = r * 36 + g * 6 + b;
    }

    // Simple valid uncompressed-style LZW stream using clear codes every 120 pixels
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

    // Emit sub-blocks of max 255 bytes
    for (let i = 0; i < bitStream.length; i += 255) {
      const chunk = bitStream.slice(i, i + 255);
      bytes.push(chunk.length, ...chunk);
    }
    bytes.push(0);
  }

  bytes.push(0x3b);
  return new Blob([new Uint8Array(bytes)], { type: "image/gif" });
}

export async function exportEditedVideo(params: {
  srcDataUrl: string;
  edit: VideoEditParams;
  onProgress?: (pct: number) => void;
}): Promise<{ blob: Blob; dataUrl: string; mimeType: string; ext: string }> {
  const { srcDataUrl, edit, onProgress } = params;

  if (edit.targetFormat === "wav") {
    onProgress?.(20);
    const res = await fetch(srcDataUrl);
    const arrayBuf = await res.arrayBuffer();
    const audioCtx = new AudioContext();
    try {
      const decoded = await audioCtx.decodeAudioData(arrayBuf);
      onProgress?.(70);
      const wavBlob = encodeAudioBufferToWav(decoded);
      const dataUrl = await blobToDataUrl(wavBlob);
      onProgress?.(100);
      return { blob: wavBlob, dataUrl, mimeType: "audio/wav", ext: "wav" };
    } catch {
      // If video has no audio track, generate a silent WAV matching duration
      const sr = 44100;
      const dur = Math.max(1, edit.endTime - edit.startTime);
      const silent = audioCtx.createBuffer(1, Math.round(sr * dur), sr);
      const wavBlob = encodeAudioBufferToWav(silent);
      const dataUrl = await blobToDataUrl(wavBlob);
      onProgress?.(100);
      return { blob: wavBlob, dataUrl, mimeType: "audio/wav", ext: "wav" };
    } finally {
      await audioCtx.close();
    }
  }

  const video = document.createElement("video");
  video.src = srcDataUrl;
  video.muted = true;
  video.playsInline = true;
  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error("Could not load video metadata."));
  });

  const { w, h } = computeTargetDimensions(
    video.videoWidth,
    video.videoHeight,
    edit.aspect,
    edit.targetFormat === "gif" ? Math.min(480, edit.maxWidth) : edit.maxWidth
  );

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  const drawFrame = () => {
    ctx.fillStyle = "#111214";
    ctx.fillRect(0, 0, w, h);
    ctx.filter = getCssFilter(edit.filter);

    const vw = video.videoWidth || w;
    const vh = video.videoHeight || h;
    const scale = Math.max(w / vw, h / vh);
    const dw = vw * scale;
    const dh = vh * scale;
    ctx.drawImage(video, (w - dw) / 2, (h - dh) / 2, dw, dh);
    ctx.filter = "none";

    if (edit.overlayText.trim()) {
      ctx.font = `700 ${Math.max(18, Math.round(h * 0.055))}px 'Plus Jakarta Sans', sans-serif`;
      ctx.textAlign = "center";
      ctx.lineWidth = 4;
      ctx.strokeStyle = "rgba(17, 18, 20, 0.85)";
      ctx.strokeText(edit.overlayText.trim(), w / 2, h - Math.round(h * 0.1), w - 32);
      ctx.fillStyle = "#F2F0EB";
      ctx.fillText(edit.overlayText.trim(), w / 2, h - Math.round(h * 0.1), w - 32);
    }
  };

  const start = Math.max(0, edit.startTime);
  const end = Math.max(start + 0.3, edit.endTime || video.duration || 3);

  if (edit.targetFormat === "gif") {
    const fps = 10;
    const totalDur = Math.min(8, (end - start) / edit.speed);
    const frameCount = Math.max(4, Math.round(totalDur * fps));
    const frames: ImageData[] = [];

    for (let i = 0; i < frameCount; i++) {
      const targetT = start + (i / frameCount) * (end - start);
      video.currentTime = targetT;
      await new Promise<void>((r) => {
        video.onseeked = () => r();
      });
      drawFrame();
      frames.push(ctx.getImageData(0, 0, w, h));
      onProgress?.(Math.round(((i + 1) / frameCount) * 85));
    }

    const gifBlob = encodeGifFrames(frames, Math.round(100 / fps));
    const dataUrl = await blobToDataUrl(gifBlob);
    onProgress?.(100);
    return { blob: gifBlob, dataUrl, mimeType: "image/gif", ext: "gif" };
  }

  // Real-time MediaRecorder transcode to WebM or direct MP4
  video.currentTime = start;
  video.playbackRate = edit.speed;
  await new Promise<void>((r) => {
    video.onseeked = () => r();
  });

  const stream = canvas.captureStream(30);
  const supportsDirectMp4 =
    !isTauriRuntime() &&
    (MediaRecorder.isTypeSupported("video/mp4;codecs=avc1.42E01E,mp4a.40.2") ||
      MediaRecorder.isTypeSupported("video/mp4"));

  const useDirectMp4 = edit.targetFormat === "mp4" && supportsDirectMp4;
  const mime = useDirectMp4
    ? MediaRecorder.isTypeSupported("video/mp4;codecs=avc1.42E01E,mp4a.40.2")
      ? "video/mp4;codecs=avc1.42E01E,mp4a.40.2"
      : "video/mp4"
    : MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
      ? "video/webm;codecs=vp9"
      : "video/webm";

  const recorder = new MediaRecorder(stream, {
    mimeType: mime,
    videoBitsPerSecond: edit.qualityBitrateMbps * 1_000_000,
  });

  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  recorder.start(100);
  await video.play();

  const renderCap = edit.targetFormat === "mp4" && !useDirectMp4 ? 74 : 96;

  await new Promise<void>((resolve) => {
    let rafId = 0;
    const tick = () => {
      drawFrame();
      const pct = Math.min(
        renderCap,
        Math.round(((video.currentTime - start) / Math.max(0.1, end - start)) * renderCap)
      );
      onProgress?.(Math.max(5, pct));
      if (video.currentTime >= end || video.ended) {
        video.pause();
        cancelAnimationFrame(rafId);
        resolve();
        return;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  });

  recorder.stop();
  const recordedBlob = await new Promise<Blob>((resolve) => {
    recorder.onstop = () =>
      resolve(new Blob(chunks, { type: useDirectMp4 ? "video/mp4" : "video/webm" }));
  });

  if (edit.targetFormat === "mp4" && !useDirectMp4) {
    onProgress?.(82);
    const mp4 = await transcodeWebmBlobToMp4(recordedBlob, edit.qualityBitrateMbps);
    onProgress?.(100);
    return {
      blob: mp4.blob,
      dataUrl: mp4.dataUrl,
      mimeType: "video/mp4",
      ext: "mp4",
    };
  }

  const dataUrl = await blobToDataUrl(recordedBlob);
  onProgress?.(100);
  return {
    blob: recordedBlob,
    dataUrl,
    mimeType: useDirectMp4 ? "video/mp4" : "video/webm",
    ext: useDirectMp4 ? "mp4" : "webm",
  };
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.readAsDataURL(blob);
  });
}
