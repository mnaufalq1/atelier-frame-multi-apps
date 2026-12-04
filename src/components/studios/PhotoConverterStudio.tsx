import React, { useCallback, useEffect, useState } from "react";
import { Download, RefreshCw, Loader2 } from "lucide-react";
import { MediaDropPrompt } from "../MediaDropPrompt";
import { SplitCompareCanvas } from "../SplitCompareCanvas";
import { convertImageFormat } from "../../services/imageEngine";
import { formatBytes, triggerFileDownload } from "../../services/runtimeBridge";
import { EditorExitGuard, ExportJob, WorkspaceMedia } from "../../types/studio";

interface PhotoConverterStudioProps {
  media: WorkspaceMedia | null;
  onMediaChange: (m: WorkspaceMedia | null) => void;
  onExportComplete: (job: ExportJob) => void;
  registerExitGuard?: (guard: EditorExitGuard | null) => void;
  confirmIfDirty?: (action: () => void) => void;
}

const FORMATS: Array<{ id: "png" | "jpeg" | "webp" | "bmp" | "ico"; label: string; note: string }> = [
  { id: "webp", label: "WebP", note: "Paling hemat ukuran" },
  { id: "png", label: "PNG", note: "Tajam + transparan" },
  { id: "jpeg", label: "JPG", note: "Universal foto" },
  { id: "bmp", label: "BMP", note: "Bitmap tanpa kompresi" },
  { id: "ico", label: "ICO", note: "Ikon desktop 256×256" },
];

export const PhotoConverterStudio: React.FC<PhotoConverterStudioProps> = ({
  media,
  onMediaChange,
  onExportComplete,
  registerExitGuard,
  confirmIfDirty,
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
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  useEffect(() => {
    setHasUnsavedChanges(false);
  }, [media?.id]);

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

  const handleExport = useCallback(async (): Promise<boolean> => {
    if (!media || media.kind !== "image" || !preview) return false;
    const base = media.name.replace(/\.[^/.]+$/, "");
    const ext = targetFormat === "jpeg" ? "jpg" : targetFormat;
    const fileName = `${base}.${ext}`;
    await triggerFileDownload(preview.dataUrl, fileName);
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
    setHasUnsavedChanges(false);
    return true;
  }, [media, onExportComplete, preview, targetFormat]);

  const handleDiscard = useCallback(() => {
    setPreview(null);
    setHasUnsavedChanges(false);
    onMediaChange(null);
  }, [onMediaChange]);

  const isDirty = Boolean(media && media.kind === "image" && preview && hasUnsavedChanges);

  useEffect(() => {
    if (!registerExitGuard) return;
    registerExitGuard(
      isDirty
        ? {
            isDirty: true,
            editorName: "Konversi Foto",
            title: "Simpan atau Buang Hasil Konversi?",
            description: `Hasil konversi ${targetFormat.toUpperCase()} untuk "${media?.name || "foto"}" belum disimpan.`,
            saveLabel: `Simpan ${targetFormat.toUpperCase()}`,
            discardLabel: "Buang Perubahan",
            onSave: handleExport,
            onDiscard: handleDiscard,
          }
        : null
    );
    return () => registerExitGuard(null);
  }, [registerExitGuard, isDirty, media?.name, targetFormat, handleExport, handleDiscard]);

  if (!media || media.kind !== "image") {
    return (
      <MediaDropPrompt
        mode="image"
        title="Konversi Format Foto"
        description="Ubah format antara PNG, JPG, WebP, BMP, dan ICO dengan perkiraan ukuran file langsung sebelum disimpan."
        onMediaLoaded={onMediaChange}
      />
    );
  }

  const deltaPct =
    preview && media.sizeBytes > 0
      ? Math.round(((media.sizeBytes - preview.sizeBytes) / media.sizeBytes) * 100)
      : 0;

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0">
      <div className="flex-1 flex flex-col min-w-0 min-h-[380px]">
        <SplitCompareCanvas
          beforeSrc={media.dataUrl}
          afterSrc={preview?.dataUrl || null}
          beforeLabel={`Asli (${formatBytes(media.sizeBytes)})`}
          afterLabel={`${targetFormat.toUpperCase()} (${preview ? formatBytes(preview.sizeBytes) : "..."})`}
          footerMeta={
            preview
              ? `${preview.width}×${preview.height} px · ${targetFormat.toUpperCase()} · ${formatBytes(preview.sizeBytes)}`
              : "Merender pratinjau..."
          }
        />
      </div>

      <aside className="w-full lg:w-[320px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#2A2E35] bg-[#181A1E] p-4 space-y-5 overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-[#F2F0EB]">Konversi Foto</h2>
            <p className="text-xs text-[#8E939E] truncate">{media.name}</p>
          </div>
          <button
            type="button"
            onClick={() =>
              confirmIfDirty ? confirmIfDirty(() => onMediaChange(null)) : onMediaChange(null)
            }
            className="min-h-[40px] px-3 rounded-md border border-[#2A2E35] text-xs text-[#8E939E] hover:text-[#F2F0EB] flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Ganti
          </button>
        </div>

        {/* Target Format */}
        <div className="space-y-2">
          <div className="text-xs font-medium text-[#F2F0EB]">Format Tujuan</div>
          <div className="space-y-1.5">
            {FORMATS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  setTargetFormat(f.id);
                  setHasUnsavedChanges(true);
                }}
                className={`w-full min-h-[44px] px-3 rounded-lg border flex items-center justify-between text-left transition-colors ${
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
              <span className="text-[#8E939E]">Kualitas Kompresi</span>
              <span className="font-mono-tabular text-[#F2F0EB]">{quality}%</span>
            </div>
            <input
              type="range"
              min={20}
              max={100}
              value={quality}
              onChange={(e) => {
                setQuality(Number(e.target.value));
                setHasUnsavedChanges(true);
              }}
              className="w-full accent-[#E85D2A] h-9"
            />
          </div>
        )}

        {targetFormat !== "ico" && (
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#F2F0EB]">Lebar Maksimal (0 = Asli)</label>
            <select
              value={maxWidth}
              onChange={(e) => {
                setMaxWidth(Number(e.target.value));
                setHasUnsavedChanges(true);
              }}
              className="w-full min-h-[42px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs font-mono-tabular text-[#F2F0EB]"
            >
              <option value={0}>Asli ({media.width || "Otomatis"} px)</option>
              <option value={1920}>1920 px (Full HD)</option>
              <option value={1280}>1280 px (HD)</option>
              <option value={800}>800 px (Ringkas)</option>
            </select>
          </div>
        )}

        {/* Size Prediction Readout */}
        <div className="border-t border-[#2A2E35] pt-3 space-y-1.5 text-xs">
          <div className="flex justify-between">
            <span className="text-[#8E939E]">Ukuran Asli</span>
            <span className="font-mono-tabular text-[#F2F0EB]">{formatBytes(media.sizeBytes)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#8E939E]">Pratinjau Hasil</span>
            <span className="font-mono-tabular text-[#F2F0EB]">
              {preview ? formatBytes(preview.sizeBytes) : "..."}
            </span>
          </div>
          {preview && deltaPct !== 0 && (
            <div className="flex justify-between pt-1.5 border-t border-[#2A2E35]">
              <span className="text-[#8E939E]">Selisih Ukuran</span>
              <span className={`font-mono-tabular font-semibold ${deltaPct > 0 ? "text-[#2E9E66]" : "text-[#D9822B]"}`}>
                {deltaPct > 0 ? `-${deltaPct}% lebih kecil` : `+${Math.abs(deltaPct)}% lebih besar`}
              </span>
            </div>
          )}
        </div>

        <button
          type="button"
          disabled={converting || !preview}
          onClick={() => void handleExport()}
          className="w-full min-h-[46px] rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] disabled:opacity-50 text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 whitespace-nowrap"
        >
          {converting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          Ekspor {targetFormat.toUpperCase()}
        </button>
      </aside>
    </div>
  );
};
