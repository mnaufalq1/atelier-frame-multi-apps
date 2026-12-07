import React, { useCallback, useEffect, useState } from "react";
import { Download, Wand2, Loader2, RefreshCw, ArrowRight } from "lucide-react";
import { AiErrorBanner } from "../AiErrorBanner";
import { MediaDropPrompt } from "../MediaDropPrompt";
import { SplitCompareCanvas } from "../SplitCompareCanvas";
import { renderPhotoHdPreview } from "../../services/imageEngine";
import {
  formatBytes,
  isAiSettingsError,
  requestAiImageEdit,
  triggerFileDownload,
} from "../../services/runtimeBridge";
import { EditorExitGuard, ExportJob, ToolId, WorkspaceMedia } from "../../types/studio";

interface PhotoHdStudioProps {
  media: WorkspaceMedia | null;
  onMediaChange: (m: WorkspaceMedia | null) => void;
  onExportComplete: (job: ExportJob) => void;
  onSendToTool: (tool: ToolId, m: WorkspaceMedia) => void;
  onOpenAiSettings?: () => void;
  registerExitGuard?: (guard: EditorExitGuard | null) => void;
  confirmIfDirty?: (action: () => void) => void;
}

export const PhotoHdStudio: React.FC<PhotoHdStudioProps> = ({
  media,
  onMediaChange,
  onExportComplete,
  onSendToTool,
  onOpenAiSettings,
  registerExitGuard,
  confirmIfDirty,
}) => {
  const [scale, setScale] = useState<1 | 2 | 4>(2);
  const [sharpness, setSharpness] = useState(38);
  const [denoise, setDenoise] = useState(18);
  const [clarity, setClarity] = useState(16);
  const [aiSize, setAiSize] = useState<"1K" | "2K" | "4K">("2K");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [aiUrl, setAiUrl] = useState<string | null>(null);
  const [outDims, setOutDims] = useState<{ w: number; h: number; bytes: number }>({ w: 0, h: 0, bytes: 0 });
  const [rendering, setRendering] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorNeedsSettings, setErrorNeedsSettings] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  useEffect(() => {
    setAiUrl(null);
    setError(null);
    setErrorNeedsSettings(false);
    setHasUnsavedChanges(false);
  }, [media?.id]);

  useEffect(() => {
    if (!media || media.kind !== "image") return;
    if (aiUrl) return;
    let cancelled = false;
    setRendering(true);
    const timer = setTimeout(() => {
      void renderPhotoHdPreview({
        src: media.dataUrl,
        scale,
        sharpness,
        denoise,
        clarity,
      })
        .then((res) => {
          if (cancelled) return;
          setPreviewUrl(res.dataUrl);
          setOutDims({ w: res.width, h: res.height, bytes: res.estimatedBytes });
        })
        .catch((err) => {
          if (!cancelled) setError(err instanceof Error ? err.message : "Gagal merender pratinjau.");
        })
        .finally(() => {
          if (!cancelled) setRendering(false);
        });
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [media, scale, sharpness, denoise, clarity, aiUrl]);

  const handleExport = useCallback(async (): Promise<boolean> => {
    if (!media || media.kind !== "image") return false;
    const finalUrl = aiUrl || previewUrl;
    if (!finalUrl) return false;
    const base = media.name.replace(/\.[^/.]+$/, "");
    const fileName = `${base}_${scale}x_hd.png`;
    await triggerFileDownload(finalUrl, fileName);
    onExportComplete({
      id: `job-${Date.now()}`,
      toolId: "photo-hd",
      toolName: "Photo HD",
      fileName,
      mimeType: "image/png",
      originalBytes: media.sizeBytes,
      outputBytes: outDims.bytes || media.sizeBytes,
      dataUrl: finalUrl,
      createdAt: Date.now(),
    });
    setHasUnsavedChanges(false);
    return true;
  }, [aiUrl, media, onExportComplete, outDims.bytes, previewUrl, scale]);

  const handleDiscard = useCallback(() => {
    setAiUrl(null);
    setScale(2);
    setSharpness(38);
    setDenoise(18);
    setClarity(16);
    setHasUnsavedChanges(false);
    onMediaChange(null);
  }, [onMediaChange]);

  const isDirty = Boolean(media && media.kind === "image" && hasUnsavedChanges && (aiUrl || previewUrl));

  useEffect(() => {
    if (!registerExitGuard) return;
    registerExitGuard(
      isDirty
        ? {
            isDirty: true,
            editorName: "Foto HD",
            title: "Simpan atau Buang Hasil Foto HD?",
            description: `Peningkatan resolusi untuk "${media?.name || "foto"}" belum disimpan.`,
            saveLabel: "Simpan PNG HD",
            discardLabel: "Buang Perubahan",
            onSave: handleExport,
            onDiscard: handleDiscard,
          }
        : null
    );
    return () => registerExitGuard(null);
  }, [registerExitGuard, isDirty, media?.name, handleExport, handleDiscard]);

  if (!media || media.kind !== "image") {
    return (
      <MediaDropPrompt
        mode="image"
        title="Foto HD & Peningkat Resolusi"
        description="Perbesar potret, foto produk, atau gambar buram hingga 2x–4x dengan penajam tepi, pengurang noise, dan restorasi AI Gemini."
        onMediaLoaded={onMediaChange}
      />
    );
  }

  const handleAiRestore = async () => {
    setAiLoading(true);
    setError(null);
    setErrorNeedsSettings(false);
    try {
      const res = await requestAiImageEdit({
        mode: "photo-hd",
        imageBase64: media.dataUrl,
        mimeType: media.mimeType,
        imageSize: aiSize,
      });
      setAiUrl(res.imageDataUrl);
      setPreviewUrl(res.imageDataUrl);
      setHasUnsavedChanges(true);
      setOutDims({
        w: (media.width || 1024) * scale,
        h: (media.height || 1024) * scale,
        bytes: Math.round((res.imageDataUrl.length * 3) / 4),
      });
    } catch (err) {
      setErrorNeedsSettings(isAiSettingsError(err));
      setError(err instanceof Error ? err.message : "Restorasi AI HD gagal.");
    } finally {
      setAiLoading(false);
    }
  };

  const handleHandoff = (target: ToolId) => {
    const url = aiUrl || previewUrl || media.dataUrl;
    onSendToTool(target, {
      ...media,
      id: `hd-${Date.now()}`,
      dataUrl: url,
      width: outDims.w || media.width,
      height: outDims.h || media.height,
      sizeBytes: outDims.bytes || media.sizeBytes,
    });
  };

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0">
      <div className="flex-1 flex flex-col min-w-0 min-h-[380px]">
        <SplitCompareCanvas
          beforeSrc={media.dataUrl}
          afterSrc={aiUrl || previewUrl}
          beforeLabel={`Asli (${media.width ?? "?"}×${media.height ?? "?"})`}
          afterLabel={aiUrl ? "Restorasi AI HD" : `Pratinjau ${scale}x`}
          footerMeta={`Perkiraan: ${outDims.w}×${outDims.h} px · PNG · ~${formatBytes(outDims.bytes)}`}
        />
      </div>

      {/* Inspector Rail */}
      <aside className="w-full lg:w-[320px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#2A2E35] bg-[#181A1E] p-4 space-y-5 overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-[#F2F0EB]">Kontrol Foto HD</h2>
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

        {/* Scale Selector */}
        <div className="space-y-2">
          <div className="text-xs font-medium text-[#F2F0EB]">Faktor Pembesaran</div>
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-[#111214] border border-[#2A2E35]">
            {([1, 2, 4] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setAiUrl(null);
                  setScale(s);
                  setHasUnsavedChanges(true);
                }}
                className={`min-h-[40px] rounded-md text-xs font-semibold font-mono-tabular transition-colors ${
                  scale === s && !aiUrl ? "bg-[#E85D2A] text-[#111214]" : "text-[#8E939E] hover:text-[#F2F0EB]"
                }`}
              >
                {s}x
              </button>
            ))}
          </div>
        </div>

        {/* Crisp Sliders */}
        <div className="space-y-3.5">
          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-[#8E939E]">Ketajaman Tepi</span>
              <span className="font-mono-tabular text-[#F2F0EB]">{sharpness}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={sharpness}
              onChange={(e) => {
                setAiUrl(null);
                setSharpness(Number(e.target.value));
                setHasUnsavedChanges(true);
              }}
              className="w-full accent-[#E85D2A] h-9"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-[#8E939E]">Pengurang Noise</span>
              <span className="font-mono-tabular text-[#F2F0EB]">{denoise}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={denoise}
              onChange={(e) => {
                setAiUrl(null);
                setDenoise(Number(e.target.value));
                setHasUnsavedChanges(true);
              }}
              className="w-full accent-[#E85D2A] h-9"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-[#8E939E]">Kejelasan Detail</span>
              <span className="font-mono-tabular text-[#F2F0EB]">{clarity}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={clarity}
              onChange={(e) => {
                setAiUrl(null);
                setClarity(Number(e.target.value));
                setHasUnsavedChanges(true);
              }}
              className="w-full accent-[#E85D2A] h-9"
            />
          </div>
        </div>

        {/* AI Detail Restoration */}
        <div className="pt-3 border-t border-[#2A2E35] space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#F2F0EB] flex items-center gap-1.5">
              <Wand2 className="w-3.5 h-3.5 text-[#E85D2A]" />
              Restorasi Detail AI Gemini
            </span>
            <select
              value={aiSize}
              onChange={(e) => setAiSize(e.target.value as "1K" | "2K" | "4K")}
              className="bg-[#111214] border border-[#2A2E35] rounded px-2 py-1 text-[11px] font-mono-tabular text-[#F2F0EB]"
            >
              <option value="1K">1K</option>
              <option value="2K">2K</option>
              <option value="4K">4K</option>
            </select>
          </div>
          <button
            type="button"
            disabled={aiLoading}
            onClick={() => void handleAiRestore()}
            className="w-full min-h-[44px] rounded-lg border border-[#E85D2A]/60 bg-[#E85D2A]/10 hover:bg-[#E85D2A]/20 text-xs font-semibold text-[#F2F0EB] flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
          >
            {aiLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-[#E85D2A]" />
                Memulihkan Detail...
              </>
            ) : (
              <>
                <Wand2 className="w-3.5 h-3.5 text-[#E85D2A]" />
                Pratinjau Restorasi AI HD
              </>
            )}
          </button>
          {aiUrl && (
            <button
              type="button"
              onClick={() => setAiUrl(null)}
              className="w-full min-h-[36px] text-xs text-[#8E939E] hover:text-[#F2F0EB] underline"
            >
              Kembali ke Mesin Lokal
            </button>
          )}
        </div>

        {error && (
          <AiErrorBanner
            message={error}
            showSettingsAction={errorNeedsSettings}
            onOpenAiSettings={onOpenAiSettings}
          />
        )}

        {/* Cross-tool handoff */}
        <div className="pt-3 border-t border-[#2A2E35] space-y-2">
          <div className="text-[11px] text-[#8E939E]">Kirim Hasil Ke</div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handleHandoff("bg-eraser")}
              className="min-h-[42px] px-2.5 rounded-lg bg-[#111214] border border-[#2A2E35] hover:border-[#3D434E] text-xs text-[#F2F0EB] flex items-center justify-between whitespace-nowrap"
            >
              <span>Hapus Latar</span>
              <ArrowRight className="w-3 h-3 text-[#8E939E]" />
            </button>
            <button
              type="button"
              onClick={() => handleHandoff("photo-studio")}
              className="min-h-[42px] px-2.5 rounded-lg bg-[#111214] border border-[#2A2E35] hover:border-[#3D434E] text-xs text-[#F2F0EB] flex items-center justify-between whitespace-nowrap"
            >
              <span>Studio Foto</span>
              <ArrowRight className="w-3 h-3 text-[#8E939E]" />
            </button>
          </div>
        </div>

        <button
          type="button"
          disabled={rendering || !previewUrl}
          onClick={() => void handleExport()}
          className="w-full min-h-[46px] rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] disabled:opacity-50 text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
        >
          {rendering ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          Ekspor PNG HD
        </button>
      </aside>
    </div>
  );
};
