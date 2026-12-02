import React, { useEffect, useState } from "react";
import { Download, RefreshCw, Loader2 } from "lucide-react";
import { MediaDropPrompt } from "../MediaDropPrompt";
import { SplitCompareCanvas } from "../SplitCompareCanvas";
import { convertImageFormat } from "../../services/imageEngine";
import { formatBytes, triggerFileDownload } from "../../services/runtimeBridge";
import { ExportJob, WorkspaceMedia } from "../../types/studio";

interface PhotoConverterStudioProps {
  media: WorkspaceMedia | null;
  onMediaChange: (m: WorkspaceMedia | null) => void;
  onExportComplete: (job: ExportJob) => void;
}

const FORMATS: Array<{ id: "png" | "jpeg" | "webp" | "bmp" | "ico"; label: string; note: string }> = [
  { id: "webp", label: "WebP", note: "Smallest web/mobile size" },
  { id: "png", label: "PNG", note: "Lossless + alpha" },
  { id: "jpeg", label: "JPG", note: "Universal photo" },
  { id: "bmp", label: "BMP", note: "Uncompressed bitmap" },
  { id: "ico", label: "ICO", note: "256×256 desktop icon" },
];

export const PhotoConverterStudio: React.FC<PhotoConverterStudioProps> = ({
  media,
  onMediaChange,
  onExportComplete,
}) => {
  const [targetFormat, setTargetFormat] = useState<"png" | "jpeg" | "webp" | "bmp" | "ico">("webp");
  const [quality, setQuality] = useState(86);
  const [maxWidth, setMaxWidth] = useState<number>(0);
  const [preview, setPreview] = useState<{
    dataUrl: string;
    width: number;
    height: number;
    sizeBytes: number;
    mimeType: string;
  } | null>(null);
  const [converting, setConverting] = useState(false);

  useEffect(() => {
    if (!media || media.kind !== "image") return;
    let cancelled = false;
    setConverting(true);
    const timer = setTimeout(() => {
      void convertImageFormat({
        src: media.dataUrl,
        targetFormat,
        quality,
        maxWidth: maxWidth > 0 ? maxWidth : undefined,
      })
        .then((res) => {
          if (!cancelled) setPreview(res);
        })
        .finally(() => {
          if (!cancelled) setConverting(false);
        });
    }, 100);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [media, targetFormat, quality, maxWidth]);

  if (!media || media.kind !== "image") {
    return (
      <MediaDropPrompt
        mode="image"
        title="Photo Format Converter"
        description="Convert between PNG, JPG, WebP, BMP, and Windows ICO with live output size comparison and optional max-width scaling before saving."
        onMediaLoaded={onMediaChange}
      />
    );
  }

  const deltaPct =
    preview && media.sizeBytes > 0
      ? Math.round(((media.sizeBytes - preview.sizeBytes) / media.sizeBytes) * 100)
      : 0;

  const handleExport = () => {
    if (!preview) return;
    const base = media.name.replace(/\.[^/.]+$/, "");
    const ext = targetFormat === "jpeg" ? "jpg" : targetFormat;
    const fileName = `${base}.${ext}`;
    triggerFileDownload(preview.dataUrl, fileName);
    onExportComplete({
      id: `job-${Date.now()}`,
      toolId: "photo-convert",
      toolName: "Photo Converter",
      fileName,
      mimeType: preview.mimeType,
      originalBytes: media.sizeBytes,
      outputBytes: preview.sizeBytes,
      dataUrl: preview.dataUrl,
      createdAt: Date.now(),
    });
  };

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0">
      <div className="flex-1 flex flex-col min-w-0 min-h-[380px]">
        <SplitCompareCanvas
          beforeSrc={media.dataUrl}
          afterSrc={preview?.dataUrl || null}
          beforeLabel={`Source (${formatBytes(media.sizeBytes)})`}
          afterLabel={`${targetFormat.toUpperCase()} (${preview ? formatBytes(preview.sizeBytes) : "..."})`}
          footerMeta={
            preview
              ? `${preview.width}×${preview.height} px · ${targetFormat.toUpperCase()} · ${formatBytes(preview.sizeBytes)}`
              : "Rendering preview..."
          }
        />
      </div>

      <aside className="w-full lg:w-[320px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#2A2E35] bg-[#181A1E] p-4 space-y-5 overflow-y-auto">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F2F0EB]">Photo Converter</h2>
            <p className="text-xs text-[#8E939E] truncate max-w-[180px]">{media.name}</p>
          </div>
          <button
            type="button"
            onClick={() => onMediaChange(null)}
            className="min-h-[36px] px-2.5 rounded-md border border-[#2A2E35] text-xs text-[#8E939E] hover:text-[#F2F0EB] flex items-center gap-1"
          >
            <RefreshCw className="w-3 h-3" />
            Replace
          </button>
        </div>

        {/* Target Format */}
        <div className="space-y-2">
          <div className="text-xs font-medium text-[#F2F0EB]">Target Format</div>
          <div className="space-y-1.5">
            {FORMATS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setTargetFormat(f.id)}
                className={`w-full min-h-[42px] px-3 rounded-lg border flex items-center justify-between text-left transition-colors ${
                  targetFormat === f.id
                    ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                    : "border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
                }`}
              >
                <span className="text-xs font-semibold">{f.label}</span>
                <span className="text-[11px] opacity-80">{f.note}</span>
              </button>
            ))}
          </div>
        </div>

        {(targetFormat === "webp" || targetFormat === "jpeg") && (
          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-[#8E939E]">Compression Quality</span>
              <span className="font-mono-tabular text-[#F2F0EB]">{quality}%</span>
            </div>
            <input
              type="range"
              min={20}
              max={100}
              value={quality}
              onChange={(e) => setQuality(Number(e.target.value))}
              className="w-full accent-[#E85D2A] h-9"
            />
          </div>
        )}

        {targetFormat !== "ico" && (
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#F2F0EB]">Resize Max Width (0 = Original)</label>
            <select
              value={maxWidth}
              onChange={(e) => setMaxWidth(Number(e.target.value))}
              className="w-full min-h-[42px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs font-mono-tabular text-[#F2F0EB]"
            >
              <option value={0}>Original ({media.width || "Auto"} px)</option>
              <option value={1920}>1920 px (Full HD)</option>
              <option value={1280}>1280 px (HD)</option>
              <option value={800}>800 px (Compact)</option>
            </select>
          </div>
        )}

        {/* Size Prediction Readout */}
        <div className="rounded-lg bg-[#111214] border border-[#2A2E35] p-3 space-y-1.5 text-xs">
          <div className="flex justify-between">
            <span className="text-[#8E939E]">Original Size</span>
            <span className="font-mono-tabular text-[#F2F0EB]">{formatBytes(media.sizeBytes)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#8E939E]">Converted Preview</span>
            <span className="font-mono-tabular text-[#F2F0EB]">
              {preview ? formatBytes(preview.sizeBytes) : "..."}
            </span>
          </div>
          {preview && deltaPct !== 0 && (
            <div className="flex justify-between pt-1 border-t border-[#2A2E35]">
              <span className="text-[#8E939E]">Delta</span>
              <span className={`font-mono-tabular font-semibold ${deltaPct > 0 ? "text-[#2E9E66]" : "text-[#D9822B]"}`}>
                {deltaPct > 0 ? `-${deltaPct}% smaller` : `+${Math.abs(deltaPct)}% larger`}
              </span>
            </div>
          )}
        </div>

        <button
          type="button"
          disabled={converting || !preview}
          onClick={handleExport}
          className="w-full min-h-[46px] rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] disabled:opacity-50 text-[#111214] font-semibold text-sm flex items-center justify-center gap-2"
        >
          {converting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          Export {targetFormat.toUpperCase()}
        </button>
      </aside>
    </div>
  );
};
