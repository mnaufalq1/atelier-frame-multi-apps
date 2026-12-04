import { PhotoGradeState, PhotoLutId } from "../types/studio";

export const DEFAULT_PHOTO_GRADE: PhotoGradeState = {
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  saturation: 0,
  warmth: 0,
  vignette: 0,
  sharpness: 0,
  lut: "none",
  rotation: 0,
  flipH: false,
  flipV: false,
  aspectCrop: "free",
  cropRect: { x: 0, y: 0, width: 1, height: 1 },
  textOverlay: {
    text: "",
    color: "#F2F0EB",
    size: 36,
    position: "bottom",
    hasBackdrop: true,
  },
  frameStyle: "none",
  frameThickness: 24,
  frameRounded: false,
};

export function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to decode image."));
    img.src = src;
  });
}

function clampByte(n: number): number {
  return n < 0 ? 0 : n > 255 ? 255 : Math.round(n);
}

function applyUnsharpMask(imageData: ImageData, amount: number): ImageData {
  if (amount <= 0) return imageData;
  const { width, height, data } = imageData;
  const src = new Uint8ClampedArray(data);
  const strength = (amount / 100) * 1.45;

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const center = src[idx + c];
        const neighbors =
          (src[((y - 1) * width + x) * 4 + c] +
            src[((y + 1) * width + x) * 4 + c] +
            src[(y * width + (x - 1)) * 4 + c] +
            src[(y * width + (x + 1)) * 4 + c]) *
          0.25;
        data[idx + c] = clampByte(center + (center - neighbors) * strength);
      }
    }
  }
  return imageData;
}

function applyDenoise(imageData: ImageData, amount: number): ImageData {
  if (amount <= 0) return imageData;
  const { width, height, data } = imageData;
  const src = new Uint8ClampedArray(data);
  const blend = (amount / 100) * 0.55;
  const threshold = 24;

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const center = src[idx + c];
        let sum = center;
        let count = 1;
        const offsets = [-width * 4, width * 4, -4, 4];
        for (const off of offsets) {
          const val = src[idx + off + c];
          if (Math.abs(val - center) < threshold) {
            sum += val;
            count++;
          }
        }
        const avg = sum / count;
        data[idx + c] = clampByte(center * (1 - blend) + avg * blend);
      }
    }
  }
  return imageData;
}

export async function renderPhotoHdPreview(params: {
  src: string;
  scale: 1 | 2 | 4;
  sharpness: number;
  denoise: number;
  clarity: number;
  maxPreviewDim?: number;
}): Promise<{ dataUrl: string; width: number; height: number; estimatedBytes: number }> {
  const img = await loadHtmlImage(params.src);
  const targetW = img.naturalWidth * params.scale;
  const targetH = img.naturalHeight * params.scale;

  // For live UI preview, cap working canvas safely while computing exact target dimensions
  const cap = params.maxPreviewDim ?? 2400;
  const ratio = Math.min(1, cap / Math.max(targetW, targetH));
  const w = Math.max(1, Math.round(targetW * ratio));
  const h = Math.max(1, Math.round(targetH * ratio));

  // Step-up bicubic interpolation for crisp edge preservation
  let workCanvas = document.createElement("canvas");
  workCanvas.width = img.naturalWidth;
  workCanvas.height = img.naturalHeight;
  let workCtx = workCanvas.getContext("2d")!;
  workCtx.drawImage(img, 0, 0);

  while (workCanvas.width < w * 0.75 || workCanvas.height < h * 0.75) {
    const nextW = Math.min(w, Math.round(workCanvas.width * 1.5));
    const nextH = Math.min(h, Math.round(workCanvas.height * 1.5));
    const stepCanvas = document.createElement("canvas");
    stepCanvas.width = nextW;
    stepCanvas.height = nextH;
    const stepCtx = stepCanvas.getContext("2d")!;
    stepCtx.imageSmoothingEnabled = true;
    stepCtx.imageSmoothingQuality = "high";
    stepCtx.drawImage(workCanvas, 0, 0, nextW, nextH);
    workCanvas = stepCanvas;
    workCtx = stepCtx;
  }

  const finalCanvas = document.createElement("canvas");
  finalCanvas.width = w;
  finalCanvas.height = h;
  const ctx = finalCanvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(workCanvas, 0, 0, w, h);

  let imgData = ctx.getImageData(0, 0, w, h);
  if (params.denoise > 0) imgData = applyDenoise(imgData, params.denoise);
  if (params.clarity > 0) {
    const d = imgData.data;
    const cFactor = 1 + (params.clarity / 100) * 0.28;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = clampByte((d[i] - 128) * cFactor + 128);
      d[i + 1] = clampByte((d[i + 1] - 128) * cFactor + 128);
      d[i + 2] = clampByte((d[i + 2] - 128) * cFactor + 128);
    }
  }
  if (params.sharpness > 0) imgData = applyUnsharpMask(imgData, params.sharpness);
  ctx.putImageData(imgData, 0, 0);

  const dataUrl = finalCanvas.toDataURL("image/png");
  const blobSize = Math.round((dataUrl.length * 3) / 4);
  const scaleFactor = (targetW * targetH) / (w * h);

  return {
    dataUrl,
    width: targetW,
    height: targetH,
    estimatedBytes: Math.round(blobSize * scaleFactor),
  };
}

export function applyMagicWandFloodErase(
  imgData: ImageData,
  seedX: number,
  seedY: number,
  tolerance: number,
  feather = 2
): { imageData: ImageData; erasedCount: number } {
  const { width: w, height: h, data } = imgData;
  const sx = Math.min(w - 1, Math.max(0, Math.round(seedX)));
  const sy = Math.min(h - 1, Math.max(0, Math.round(seedY)));
  const seedIdx = (sy * w + sx) * 4;

  if (data[seedIdx + 3] < 10) {
    return { imageData: imgData, erasedCount: 0 };
  }

  const sr = data[seedIdx];
  const sg = data[seedIdx + 1];
  const sb = data[seedIdx + 2];
  const maxDist = Math.max(8, (tolerance / 100) * 140);
  const featherBand = Math.max(4, feather * 6);

  const visited = new Uint8Array(w * h);
  const mask = new Uint8Array(w * h); // 1 = full erase, 2 = feather edge
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const startFlat = sy * w + sx;
  visited[startFlat] = 1;
  mask[startFlat] = 1;
  queue[tail++] = startFlat;

  const colorDist = (p: number) => {
    const dr = data[p] - sr;
    const dg = data[p + 1] - sg;
    const db = data[p + 2] - sb;
    return Math.sqrt(dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11) * 1.73;
  };

  let erasedCount = 0;
  while (head < tail) {
    const idx = queue[head++];
    erasedCount++;
    const x = idx % w;
    const y = (idx - x) / w;

    const tryNeighbor = (nx: number, ny: number) => {
      const nIdx = ny * w + nx;
      if (visited[nIdx]) return;
      visited[nIdx] = 1;
      const p = nIdx * 4;
      if (data[p + 3] < 8) {
        queue[tail++] = nIdx;
        return;
      }
      const d = colorDist(p);
      if (d <= maxDist) {
        mask[nIdx] = 1;
        queue[tail++] = nIdx;
      } else if (feather > 0 && d <= maxDist + featherBand) {
        mask[nIdx] = 2;
      }
    };

    if (x > 0) tryNeighbor(x - 1, y);
    if (x < w - 1) tryNeighbor(x + 1, y);
    if (y > 0) tryNeighbor(x, y - 1);
    if (y < h - 1) tryNeighbor(x, y + 1);
  }

  for (let i = 0; i < w * h; i++) {
    if (mask[i] === 1) {
      data[i * 4 + 3] = 0;
    } else if (mask[i] === 2) {
      const d = colorDist(i * 4);
      const t = Math.min(1, Math.max(0, (d - maxDist) / featherBand));
      data[i * 4 + 3] = Math.min(data[i * 4 + 3], Math.round(t * t * 255));
    }
  }

  return { imageData: imgData, erasedCount };
}

export async function compositeBackdropOverCutout(
  cutoutSrc: string,
  backdrop: "transparent" | "white" | "darkroom" | "sage" | "custom",
  customBackdropColor?: string
): Promise<{ dataUrl: string; width: number; height: number; estimatedBytes: number }> {
  const img = await loadHtmlImage(cutoutSrc);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (backdrop === "transparent") {
    return {
      dataUrl: cutoutSrc,
      width: w,
      height: h,
      estimatedBytes: Math.round((cutoutSrc.length * 3) / 4),
    };
  }

  const outCanvas = document.createElement("canvas");
  outCanvas.width = w;
  outCanvas.height = h;
  const octx = outCanvas.getContext("2d")!;
  if (backdrop === "white") octx.fillStyle = "#FFFFFF";
  else if (backdrop === "darkroom") octx.fillStyle = "#181A1E";
  else if (backdrop === "sage") octx.fillStyle = "#2E9E66";
  else octx.fillStyle = customBackdropColor || "#E85D2A";
  octx.fillRect(0, 0, w, h);
  octx.drawImage(img, 0, 0, w, h);
  const dataUrl = outCanvas.toDataURL("image/png");
  return {
    dataUrl,
    width: w,
    height: h,
    estimatedBytes: Math.round((dataUrl.length * 3) / 4),
  };
}

export async function removeBackgroundNeural(
  srcDataUrl: string,
  onProgress?: (pct: number, label: string) => void
): Promise<{ cutoutPngDataUrl: string; width: number; height: number; estimatedBytes: number }> {
  onProgress?.(5, "Initializing on-device neural segmentation model...");
  const { removeBackground } = await import("@imgly/background-removal");

  const srcRes = await fetch(srcDataUrl);
  const srcBlob = await srcRes.blob();

  const resultBlob = await removeBackground(srcBlob, {
    model: "isnet_quint8",
    output: {
      format: "image/png",
      quality: 0.95,
    },
    progress: (key, current, total) => {
      if (total > 0) {
        const ratio = Math.min(1, Math.max(0, current / total));
        const isFetch = key.toLowerCase().includes("fetch");
        const pct = isFetch ? Math.round(10 + ratio * 45) : Math.round(55 + ratio * 40);
        onProgress?.(
          pct,
          isFetch
            ? `Loading segmentation model (${Math.round(ratio * 100)}%)...`
            : `Segmenting foreground subject (${Math.round(ratio * 100)}%)...`
        );
      }
    },
  });

  onProgress?.(98, "Finalizing transparent PNG...");
  const cutoutPngDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not encode cutout PNG."));
    reader.readAsDataURL(resultBlob);
  });

  const img = await loadHtmlImage(cutoutPngDataUrl);
  return {
    cutoutPngDataUrl,
    width: img.naturalWidth,
    height: img.naturalHeight,
    estimatedBytes: resultBlob.size,
  };
}

export async function renderBgEraserLocal(params: {
  src: string;
  tolerance: number; // 5 - 90
  feather: number; // 0 - 10
  edgeContrast: number; // 0 - 100
  samplePoint?: { xNorm: number; yNorm: number } | null;
  backdrop: "transparent" | "white" | "darkroom" | "sage" | "custom";
  customBackdropColor?: string;
}): Promise<{ dataUrl: string; cutoutPngDataUrl: string; width: number; height: number; estimatedBytes: number }> {
  const img = await loadHtmlImage(params.src);
  const maxDim = 1400;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(img, 0, 0, w, h);

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  // If user clicked a specific point (Magic Wand / Eyedropper), ONLY flood-erase from that connected seed
  if (params.samplePoint) {
    const sx = Math.min(w - 1, Math.max(0, Math.round(params.samplePoint.xNorm * (w - 1))));
    const sy = Math.min(h - 1, Math.max(0, Math.round(params.samplePoint.yNorm * (h - 1))));
    applyMagicWandFloodErase(imgData, sx, sy, params.tolerance, params.feather);
    ctx.putImageData(imgData, 0, 0);
    const cutoutPngDataUrl = canvas.toDataURL("image/png");
    const comp = await compositeBackdropOverCutout(cutoutPngDataUrl, params.backdrop, params.customBackdropColor);
    return {
      dataUrl: comp.dataUrl,
      cutoutPngDataUrl,
      width: w,
      height: h,
      estimatedBytes: comp.estimatedBytes,
    };
  }

  // Auto perimeter matte: sample ONLY the 4 extreme corners and choose dominant corner cluster
  const cornerCoords = [
    [1, 1],
    [w - 2, 1],
    [1, h - 2],
    [w - 2, h - 2],
  ];
  const cornerRgb: Array<[number, number, number]> = cornerCoords.map(([cx, cy]) => {
    const idx = (Math.max(0, cy) * w + Math.max(0, cx)) * 4;
    return [data[idx], data[idx + 1], data[idx + 2]];
  });

  // Find corner color closest to the other corners (ignores foreground overlap at bottom edge)
  let bestCornerIdx = 0;
  let bestClusterScore = Infinity;
  for (let i = 0; i < cornerRgb.length; i++) {
    let sum = 0;
    for (let j = 0; j < cornerRgb.length; j++) {
      if (i === j) continue;
      const dr = cornerRgb[i][0] - cornerRgb[j][0];
      const dg = cornerRgb[i][1] - cornerRgb[j][1];
      const db = cornerRgb[i][2] - cornerRgb[j][2];
      sum += Math.sqrt(dr * dr + dg * dg + db * db);
    }
    if (sum < bestClusterScore) {
      bestClusterScore = sum;
      bestCornerIdx = i;
    }
  }
  const [bgR, bgG, bgB] = cornerRgb[bestCornerIdx];

  const runEdgeFlood = (maxDist: number) => {
    const featherRange = Math.max(3, params.feather * 6);
    const visited = new Uint8Array(w * h);
    const edgeFlag = new Uint8Array(w * h); // 1 = erased, 2 = feathered
    const queue = new Int32Array(w * h);
    let head = 0;
    let tail = 0;

    const pixelDist = (idx: number) => {
      const p = idx * 4;
      const dr = data[p] - bgR;
      const dg = data[p + 1] - bgG;
      const db = data[p + 2] - bgB;
      return Math.sqrt(dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11) * 1.73;
    };

    const trySeed = (x: number, y: number) => {
      const idx = y * w + x;
      if (visited[idx]) return;
      visited[idx] = 1;
      const d = pixelDist(idx);
      if (d <= maxDist) {
        edgeFlag[idx] = 1;
        queue[tail++] = idx;
      }
    };

    for (let x = 0; x < w; x++) {
      trySeed(x, 0);
      trySeed(x, h - 1);
    }
    for (let y = 0; y < h; y++) {
      trySeed(0, y);
      trySeed(w - 1, y);
    }

    let erased = 0;
    while (head < tail) {
      const idx = queue[head++];
      erased++;
      const x = idx % w;
      const y = (idx - x) / w;

      const pushNext = (nx: number, ny: number) => {
        const nIdx = ny * w + nx;
        if (visited[nIdx]) return;
        visited[nIdx] = 1;
        const d = pixelDist(nIdx);
        if (d <= maxDist) {
          edgeFlag[nIdx] = 1;
          queue[tail++] = nIdx;
        } else if (d < maxDist + featherRange) {
          edgeFlag[nIdx] = 2;
        }
      };

      if (x > 0) pushNext(x - 1, y);
      if (x < w - 1) pushNext(x + 1, y);
      if (y > 0) pushNext(x, y - 1);
      if (y < h - 1) pushNext(x, y + 1);
    }

    return { edgeFlag, erased, featherRange, pixelDist };
  };

  let maxDist = (params.tolerance / 100) * 110;
  let flood = runEdgeFlood(maxDist);
  // Anti-wipeout guard: if perimeter flood threatens > 86% of canvas at moderate tolerance, tighten automatically
  if (flood.erased > w * h * 0.86 && params.tolerance < 65) {
    maxDist = maxDist * 0.52;
    flood = runEdgeFlood(maxDist);
  }

  const contrastTighten = 1 + (params.edgeContrast / 100) * 0.5;
  for (let i = 0; i < w * h; i++) {
    if (flood.edgeFlag[i] === 1) {
      data[i * 4 + 3] = 0;
    } else if (flood.edgeFlag[i] === 2) {
      const d = flood.pixelDist(i);
      const t = Math.min(1, Math.max(0, (d - maxDist) / flood.featherRange));
      data[i * 4 + 3] = Math.min(255, Math.round(Math.pow(t, 1.35 / contrastTighten) * 255));
    } else {
      data[i * 4 + 3] = 255;
    }
  }

  ctx.putImageData(imgData, 0, 0);
  const cutoutPngDataUrl = canvas.toDataURL("image/png");
  const comp = await compositeBackdropOverCutout(cutoutPngDataUrl, params.backdrop, params.customBackdropColor);

  return {
    dataUrl: comp.dataUrl,
    cutoutPngDataUrl,
    width: w,
    height: h,
    estimatedBytes: comp.estimatedBytes,
  };
}

export async function matteWhiteBackdropToAlpha(srcDataUrl: string): Promise<string> {
  const img = await loadHtmlImage(srcDataUrl);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(img, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  // Strictly BFS flood-erase near-white (#FFFFFF) pixels connected to the outer border
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const isNearWhite = (idx: number) => {
    const p = idx * 4;
    return data[p] > 236 && data[p + 1] > 236 && data[p + 2] > 236;
  };

  const trySeed = (x: number, y: number) => {
    const idx = y * w + x;
    if (!visited[idx] && isNearWhite(idx)) {
      visited[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < w; x++) {
    trySeed(x, 0);
    trySeed(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    trySeed(0, y);
    trySeed(w - 1, y);
  }

  while (head < tail) {
    const idx = queue[head++];
    data[idx * 4 + 3] = 0;
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0) trySeed(x - 1, y);
    if (x < w - 1) trySeed(x + 1, y);
    if (y > 0) trySeed(x, y - 1);
    if (y < h - 1) trySeed(x, y + 1);
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL("image/png");
}

function applyLutToPixel(r: number, g: number, b: number, lut: PhotoLutId): [number, number, number] {
  const gray = 0.299 * r + 0.587 * g + 0.114 * b;
  if (lut === "portra") {
    return [r * 1.04 + 6, g * 1.01 + 2, b * 0.96 + 4];
  }
  if (lut === "kodak") {
    return [r * 1.07 + 8, g * 1.02 + 3, b * 0.9 - 2];
  }
  if (lut === "silver") {
    const bw = 0.33 * r + 0.55 * g + 0.12 * b;
    const sCurve = (bw - 128) * 1.18 + 128;
    return [sCurve, sCurve, sCurve];
  }
  if (lut === "noir") {
    const bw = 0.28 * r + 0.58 * g + 0.14 * b;
    const dramatic = (bw - 128) * 1.38 + 122;
    return [dramatic, dramatic, dramatic];
  }
  if (lut === "cine") {
    const shadowT = Math.max(0, 1 - gray / 140);
    const highT = Math.max(0, (gray - 120) / 135);
    return [r - shadowT * 10 + highT * 12, g + shadowT * 4 + highT * 4, b + shadowT * 14 - highT * 10];
  }
  if (lut === "fuji") {
    return [r * 0.98 + 4, g * 1.03 + 6, b * 1.01 + 5];
  }
  if (lut === "editorial") {
    const mono = 0.3 * r + 0.59 * g + 0.11 * b;
    return [r * 0.65 + mono * 0.35 + 4, g * 0.65 + mono * 0.35 + 2, b * 0.65 + mono * 0.35 - 3];
  }
  if (lut === "sunset") {
    return [r * 1.09 + 10, g * 1.0 + 4, b * 0.85 - 5];
  }
  if (lut === "coastal") {
    return [r * 0.96, g * 1.02 + 3, b * 1.08 + 8];
  }
  if (lut === "retro70") {
    return [r * 0.95 + 15, g * 0.94 + 11, b * 0.87 + 13];
  }
  return [r, g, b];
}

export async function renderPhotoFilterThumbnails(
  src: string,
  luts: PhotoLutId[]
): Promise<Record<string, string>> {
  const img = await loadHtmlImage(src);
  const size = 112;
  const minSide = Math.min(img.naturalWidth, img.naturalHeight);
  const sx = Math.floor((img.naturalWidth - minSide) / 2);
  const sy = Math.floor((img.naturalHeight - minSide) / 2);

  const baseCanvas = document.createElement("canvas");
  baseCanvas.width = size;
  baseCanvas.height = size;
  const bctx = baseCanvas.getContext("2d")!;
  bctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
  const baseData = bctx.getImageData(0, 0, size, size);

  const workCanvas = document.createElement("canvas");
  workCanvas.width = size;
  workCanvas.height = size;
  const wctx = workCanvas.getContext("2d")!;

  const result: Record<string, string> = {};
  for (const lut of luts) {
    const copy = new ImageData(new Uint8ClampedArray(baseData.data), size, size);
    const d = copy.data;
    if (lut !== "none") {
      for (let i = 0; i < d.length; i += 4) {
        const [lr, lg, lb] = applyLutToPixel(d[i], d[i + 1], d[i + 2], lut);
        d[i] = clampByte(lr);
        d[i + 1] = clampByte(lg);
        d[i + 2] = clampByte(lb);
      }
    }
    wctx.putImageData(copy, 0, 0);
    result[lut] = workCanvas.toDataURL("image/jpeg", 0.78);
  }
  return result;
}

export async function renderPhotoStudioGrade(
  src: string,
  grade: PhotoGradeState,
  outputFormat: "png" | "jpeg" | "webp" = "png",
  quality = 92,
  options?: { maxDim?: number; skipCrop?: boolean }
): Promise<{
  dataUrl: string;
  width: number;
  height: number;
  estimatedBytes: number;
  histogram: { r: number[]; g: number[]; b: number[] };
}> {
  const img = await loadHtmlImage(src);
  const rotatedSwap = grade.rotation === 90 || grade.rotation === 270;
  const srcW = rotatedSwap ? img.naturalHeight : img.naturalWidth;
  const srcH = rotatedSwap ? img.naturalWidth : img.naturalHeight;

  const maxPreview = options?.maxDim ?? 1600;
  const baseScale = Math.min(1, maxPreview / Math.max(srcW, srcH));
  const scaledFullW = Math.max(1, Math.round(srcW * baseScale));
  const scaledFullH = Math.max(1, Math.round(srcH * baseScale));

  // First draw transformed (rotated/flipped) full image
  const tempCanvas = document.createElement("canvas");
  tempCanvas.width = scaledFullW;
  tempCanvas.height = scaledFullH;
  const tctx = tempCanvas.getContext("2d")!;
  tctx.save();
  tctx.translate(scaledFullW / 2, scaledFullH / 2);
  tctx.rotate((grade.rotation * Math.PI) / 180);
  tctx.scale(grade.flipH ? -1 : 1, grade.flipV ? -1 : 1);
  const drawW = rotatedSwap ? scaledFullH : scaledFullW;
  const drawH = rotatedSwap ? scaledFullW : scaledFullH;
  tctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  tctx.restore();

  // Compute crop rectangle on scaled rotated coordinates
  let sx = 0;
  let sy = 0;
  let w = scaledFullW;
  let h = scaledFullH;

  if (!options?.skipCrop) {
    const cr = grade.cropRect;
    const hasCustomRect =
      cr && (cr.x > 0.002 || cr.y > 0.002 || cr.width < 0.996 || cr.height < 0.996);

    if (hasCustomRect && cr) {
      sx = Math.max(0, Math.min(scaledFullW - 2, Math.round(cr.x * scaledFullW)));
      sy = Math.max(0, Math.min(scaledFullH - 2, Math.round(cr.y * scaledFullH)));
      w = Math.max(2, Math.min(scaledFullW - sx, Math.round(cr.width * scaledFullW)));
      h = Math.max(2, Math.min(scaledFullH - sy, Math.round(cr.height * scaledFullH)));
    } else if (grade.aspectCrop !== "free") {
      const [arW, arH] = grade.aspectCrop.split(":").map(Number);
      const targetRatio = arW / arH;
      const currentRatio = scaledFullW / scaledFullH;
      if (currentRatio > targetRatio) {
        w = Math.max(2, Math.round(scaledFullH * targetRatio));
      } else {
        h = Math.max(2, Math.round(scaledFullW / targetRatio));
      }
      sx = Math.round((scaledFullW - w) / 2);
      sy = Math.round((scaledFullH - h) / 2);
    }
  }

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(tempCanvas, sx, sy, w, h, 0, 0, w, h);

  let imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  const expMul = Math.pow(2, grade.exposure / 65);
  const conMul = 1 + grade.contrast / 100;
  const satMul = 1 + grade.saturation / 100;
  const warmShift = grade.warmth * 0.45;
  const shShift = grade.shadows * 0.35;
  const hiShift = grade.highlights * 0.35;

  const histR = new Array(32).fill(0);
  const histG = new Array(32).fill(0);
  const histB = new Array(32).fill(0);

  for (let i = 0; i < d.length; i += 4) {
    let r = d[i] * expMul;
    let g = d[i + 1] * expMul;
    let b = d[i + 2] * expMul;

    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (lum < 110) {
      const weight = (110 - lum) / 110;
      r += shShift * weight;
      g += shShift * weight;
      b += shShift * weight;
    } else if (lum > 145) {
      const weight = (lum - 145) / 110;
      r += hiShift * weight;
      g += hiShift * weight;
      b += hiShift * weight;
    }

    r = (r - 128) * conMul + 128;
    g = (g - 128) * conMul + 128;
    b = (b - 128) * conMul + 128;

    const gray = 0.299 * r + 0.587 * g + 0.114 * b;
    r = gray + (r - gray) * satMul + warmShift;
    g = gray + (g - gray) * satMul;
    b = gray + (b - gray) * satMul - warmShift;

    [r, g, b] = applyLutToPixel(r, g, b, grade.lut);

    const fr = clampByte(r);
    const fg = clampByte(g);
    const fb = clampByte(b);
    d[i] = fr;
    d[i + 1] = fg;
    d[i + 2] = fb;

    histR[Math.min(31, fr >> 3)]++;
    histG[Math.min(31, fg >> 3)]++;
    histB[Math.min(31, fb >> 3)]++;
  }

  if (grade.sharpness > 0) {
    imgData = applyUnsharpMask(imgData, grade.sharpness);
  }
  ctx.putImageData(imgData, 0, 0);

  if (grade.vignette > 0) {
    const grad = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.25, w / 2, h / 2, Math.max(w, h) * 0.72);
    grad.addColorStop(0, "rgba(0,0,0,0)");
    grad.addColorStop(1, `rgba(0,0,0,${(grade.vignette / 100) * 0.78})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  // Optional Text Overlay
  const txt = grade.textOverlay?.text?.trim();
  if (txt) {
    const tCfg = grade.textOverlay!;
    const baseSide = Math.min(w, h);
    const fontPx = Math.max(14, Math.round((tCfg.size / 420) * baseSide));
    ctx.save();
    ctx.font = `700 ${fontPx}px 'Plus Jakarta Sans', sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const maxTextW = w * 0.86;
    const measuredW = Math.min(maxTextW, ctx.measureText(txt).width);
    const yPos =
      tCfg.position === "top"
        ? Math.round(h * 0.12)
        : tCfg.position === "center"
          ? Math.round(h * 0.5)
          : Math.round(h * 0.88);

    if (tCfg.hasBackdrop) {
      const padX = Math.round(fontPx * 0.55);
      const padY = Math.round(fontPx * 0.34);
      const boxW = measuredW + padX * 2;
      const boxH = fontPx + padY * 2;
      const rx = Math.round((w - boxW) / 2);
      const ry = Math.round(yPos - boxH / 2);
      ctx.fillStyle = "rgba(17, 18, 20, 0.68)";
      ctx.beginPath();
      ctx.roundRect(rx, ry, boxW, boxH, Math.max(6, Math.round(fontPx * 0.28)));
      ctx.fill();
    } else {
      ctx.shadowColor = "rgba(0, 0, 0, 0.65)";
      ctx.shadowBlur = Math.max(4, Math.round(fontPx * 0.25));
      ctx.shadowOffsetY = 2;
    }

    ctx.fillStyle = tCfg.color || "#F2F0EB";
    ctx.fillText(txt, w / 2, yPos, maxTextW);
    ctx.restore();
  }

  // Optional Outer Studio Frame
  let outCanvas = canvas;
  let outW = w;
  let outH = h;
  const frameStyle = grade.frameStyle ?? "none";

  if (!options?.skipCrop && (frameStyle !== "none" || grade.frameRounded)) {
    const thick = grade.frameThickness ?? 24;
    const padPx = frameStyle === "none" ? 0 : Math.max(6, Math.round((Math.min(w, h) * thick) / 520));
    const bottomExtra = frameStyle === "polaroid" ? Math.round(padPx * 2.5) : padPx;
    outW = w + padPx * 2;
    outH = h + padPx + bottomExtra;

    const framed = document.createElement("canvas");
    framed.width = outW;
    framed.height = outH;
    const fctx = framed.getContext("2d")!;

    if (frameStyle === "gallery-white") fctx.fillStyle = "#F4F3EF";
    else if (frameStyle === "darkroom-black") fctx.fillStyle = "#0D0E10";
    else if (frameStyle === "warm-cream") fctx.fillStyle = "#EAE3D5";
    else if (frameStyle === "polaroid") fctx.fillStyle = "#F6F5F1";
    else fctx.fillStyle = "#111214";

    fctx.fillRect(0, 0, outW, outH);

    fctx.save();
    if (grade.frameRounded) {
      const r = Math.max(10, Math.round(Math.min(w, h) * 0.035));
      fctx.beginPath();
      fctx.roundRect(padPx, padPx, w, h, r);
      fctx.clip();
    }
    fctx.drawImage(canvas, padPx, padPx, w, h);
    fctx.restore();

    if (frameStyle === "darkroom-black") {
      fctx.strokeStyle = "rgba(255,255,255,0.12)";
      fctx.lineWidth = Math.max(1, Math.round(padPx * 0.06));
      fctx.strokeRect(padPx, padPx, w, h);
    }

    outCanvas = framed;
  }

  const mime = outputFormat === "jpeg" ? "image/jpeg" : outputFormat === "webp" ? "image/webp" : "image/png";
  const dataUrl = outCanvas.toDataURL(mime, quality / 100);
  return {
    dataUrl,
    width: outW,
    height: outH,
    estimatedBytes: Math.round((dataUrl.length * 3) / 4),
    histogram: { r: histR, g: histG, b: histB },
  };
}

function encodeBmpFromImageData(imgData: ImageData): Blob {
  const { width, height, data } = imgData;
  const rowStride = Math.ceil((width * 3) / 4) * 4;
  const pixelArraySize = rowStride * height;
  const fileSize = 54 + pixelArraySize;
  const buffer = new ArrayBuffer(fileSize);
  const view = new DataView(buffer);

  view.setUint16(0, 0x424d, false); // "BM"
  view.setUint32(2, fileSize, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, pixelArraySize, true);

  let offset = 54;
  for (let y = height - 1; y >= 0; y--) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      view.setUint8(offset++, data[i + 2]);
      view.setUint8(offset++, data[i + 1]);
      view.setUint8(offset++, data[i]);
    }
    while ((offset - 54) % rowStride !== 0) {
      view.setUint8(offset++, 0);
    }
  }
  return new Blob([buffer], { type: "image/bmp" });
}

async function encodeIcoFromCanvas(canvas: HTMLCanvasElement): Promise<Blob> {
  const icoCanvas = document.createElement("canvas");
  icoCanvas.width = 256;
  icoCanvas.height = 256;
  const ctx = icoCanvas.getContext("2d")!;
  ctx.drawImage(canvas, 0, 0, 256, 256);

  const pngBlob = await new Promise<Blob>((resolve) => icoCanvas.toBlob((b) => resolve(b!), "image/png"));
  const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());

  const header = new ArrayBuffer(22);
  const hv = new DataView(header);
  hv.setUint16(0, 0, true);
  hv.setUint16(2, 1, true); // ICO type
  hv.setUint16(4, 1, true); // 1 image
  hv.setUint8(6, 0); // 256px width
  hv.setUint8(7, 0); // 256px height
  hv.setUint8(8, 0);
  hv.setUint8(9, 0);
  hv.setUint16(10, 1, true);
  hv.setUint16(12, 32, true);
  hv.setUint32(14, pngBytes.length, true);
  hv.setUint32(18, 22, true);

  return new Blob([header, pngBytes], { type: "image/x-icon" });
}

export async function convertImageFormat(params: {
  src: string;
  targetFormat: "png" | "jpeg" | "webp" | "bmp" | "ico";
  quality: number;
  maxWidth?: number;
  maxHeight?: number;
}): Promise<{ dataUrl: string; blob: Blob; width: number; height: number; sizeBytes: number; mimeType: string }> {
  const img = await loadHtmlImage(params.src);
  let w = img.naturalWidth;
  let h = img.naturalHeight;

  if (params.maxWidth && w > params.maxWidth) {
    h = Math.round((h * params.maxWidth) / w);
    w = params.maxWidth;
  }
  if (params.maxHeight && h > params.maxHeight) {
    w = Math.round((w * params.maxHeight) / h);
    h = params.maxHeight;
  }

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, w);
  canvas.height = Math.max(1, h);
  const ctx = canvas.getContext("2d")!;
  if (params.targetFormat === "jpeg") {
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  let blob: Blob;
  let mimeType: string;

  if (params.targetFormat === "bmp") {
    blob = encodeBmpFromImageData(ctx.getImageData(0, 0, canvas.width, canvas.height));
    mimeType = "image/bmp";
  } else if (params.targetFormat === "ico") {
    blob = await encodeIcoFromCanvas(canvas);
    mimeType = "image/x-icon";
  } else {
    mimeType =
      params.targetFormat === "jpeg"
        ? "image/jpeg"
        : params.targetFormat === "webp"
          ? "image/webp"
          : "image/png";
    blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), mimeType, params.quality / 100));
  }

  const dataUrl = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });

  return {
    dataUrl,
    blob,
    width: canvas.width,
    height: canvas.height,
    sizeBytes: blob.size,
    mimeType,
  };
}

export async function renderWaSticker(params: {
  src: string;
  strokeWidth: number;
  strokeColor: string;
  topText: string;
  bottomText: string;
  textColor: string;
  padding: number;
}): Promise<{ dataUrl: string; webpBlob: Blob; sizeBytes: number }> {
  const img = await loadHtmlImage(params.src);
  const SIZE = 512;
  const pad = Math.max(16, params.padding);
  const avail = SIZE - pad * 2;
  const scale = Math.min(avail / img.naturalWidth, avail / img.naturalHeight);
  const drawW = Math.round(img.naturalWidth * scale);
  const drawH = Math.round(img.naturalHeight * scale);
  const dx = Math.round((SIZE - drawW) / 2);
  const dy = Math.round((SIZE - drawH) / 2);

  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d")!;

  // Die-cut outline using radial silhouette stamping
  if (params.strokeWidth > 0) {
    const sil = document.createElement("canvas");
    sil.width = SIZE;
    sil.height = SIZE;
    const sctx = sil.getContext("2d")!;
    sctx.drawImage(img, dx, dy, drawW, drawH);
    sctx.globalCompositeOperation = "source-in";
    sctx.fillStyle = params.strokeColor;
    sctx.fillRect(0, 0, SIZE, SIZE);

    const steps = 24;
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      const ox = Math.cos(angle) * params.strokeWidth;
      const oy = Math.sin(angle) * params.strokeWidth;
      ctx.drawImage(sil, ox, oy);
    }
  }

  ctx.drawImage(img, dx, dy, drawW, drawH);

  const drawCaption = (text: string, y: number) => {
    if (!text.trim()) return;
    ctx.font = "800 40px 'Plus Jakarta Sans', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = 10;
    ctx.strokeStyle = "#111214";
    ctx.strokeText(text.trim(), SIZE / 2, y, SIZE - 40);
    ctx.fillStyle = params.textColor;
    ctx.fillText(text.trim(), SIZE / 2, y, SIZE - 40);
  };

  drawCaption(params.topText, 56);
  drawCaption(params.bottomText, SIZE - 56);

  const encodeWebp = (q: number) =>
    new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), "image/webp", q));

  let webpBlob = await encodeWebp(0.9);
  for (const q of [0.78, 0.65, 0.52, 0.4, 0.3]) {
    if (webpBlob.size <= 98_000) break;
    webpBlob = await encodeWebp(q);
  }

  const dataUrl = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(webpBlob);
  });

  return {
    dataUrl,
    webpBlob,
    sizeBytes: webpBlob.size,
  };
}

export async function renderWaTrayIcon(srcDataUrl: string): Promise<string> {
  const img = await loadHtmlImage(srcDataUrl);
  const TRAY_SIZE = 96;
  const canvas = document.createElement("canvas");
  canvas.width = TRAY_SIZE;
  canvas.height = TRAY_SIZE;
  const ctx = canvas.getContext("2d")!;
  const pad = 6;
  const avail = TRAY_SIZE - pad * 2;
  const scale = Math.min(avail / img.naturalWidth, avail / img.naturalHeight);
  const w = Math.round(img.naturalWidth * scale);
  const h = Math.round(img.naturalHeight * scale);
  ctx.drawImage(img, Math.round((TRAY_SIZE - w) / 2), Math.round((TRAY_SIZE - h) / 2), w, h);
  return canvas.toDataURL("image/png");
}

