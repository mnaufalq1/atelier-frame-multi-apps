import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import { convertImageFormat } from "./imageEngine";

export interface OptimizeCandidate {
  id: string;
  name: string;
  kind: "image" | "pdf";
  mimeType: string;
  originalBytes: number;
  dataUrl: string;
  rawBytes?: ArrayBuffer;
  optimizedDataUrl?: string;
  optimizedBlob?: Blob;
  optimizedBytes?: number;
}

export async function optimizeSingleAsset(
  item: OptimizeCandidate,
  options: {
    imageFormat: "webp" | "jpeg" | "png";
    quality: number;
    maxWidth: number;
  }
): Promise<OptimizeCandidate> {
  if (item.kind === "pdf" && item.rawBytes) {
    const pdf = await PDFDocument.load(item.rawBytes);
    const saved = await pdf.save({ useObjectStreams: true, addDefaultPage: false });
    const blob = new Blob([saved.buffer as ArrayBuffer], { type: "application/pdf" });
    const dataUrl = await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.readAsDataURL(blob);
    });
    return {
      ...item,
      optimizedBlob: blob,
      optimizedDataUrl: dataUrl,
      optimizedBytes: blob.size,
    };
  }

  const res = await convertImageFormat({
    src: item.dataUrl,
    targetFormat: options.imageFormat,
    quality: options.quality,
    maxWidth: options.maxWidth,
  });

  return {
    ...item,
    optimizedBlob: res.blob,
    optimizedDataUrl: res.dataUrl,
    optimizedBytes: res.sizeBytes,
  };
}

export async function buildOptimizedZip(items: OptimizeCandidate[], extOverride?: string): Promise<Blob> {
  const zip = new JSZip();
  for (const item of items) {
    if (!item.optimizedBlob) continue;
    const base = item.name.replace(/\.[^/.]+$/, "");
    const ext = item.kind === "pdf" ? "pdf" : extOverride || "webp";
    zip.file(`${base}_optimized.${ext}`, item.optimizedBlob);
  }
  return zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
}
