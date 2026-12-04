import React, { useRef, useState } from "react";
import { Upload, Film, Image as ImageIcon, FileText, Loader2 } from "lucide-react";
import { SAMPLE_IMAGES, SampleAsset, generateSampleVideoMedia, loadSampleAsWorkspaceMedia } from "../data/samples";
import { fileToWorkspaceMedia } from "../services/runtimeBridge";
import { WorkspaceMedia } from "../types/studio";

interface MediaDropPromptProps {
  mode: "image" | "video" | "pdf" | "sticker";
  title: string;
  description: string;
  onMediaLoaded: (media: WorkspaceMedia) => void;
  allowMultiple?: boolean;
  onMultipleLoaded?: (items: WorkspaceMedia[]) => void;
}

export const MediaDropPrompt: React.FC<MediaDropPromptProps> = ({
  mode,
  title,
  description,
  onMediaLoaded,
  allowMultiple = false,
  onMultipleLoaded,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [loadingSample, setLoadingSample] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const acceptAttr =
    mode === "image"
      ? "image/*"
      : mode === "video"
        ? "video/*"
        : mode === "sticker"
          ? "image/*,video/*,.gif,.webp,.mp4,.webm,.mov"
          : "image/*,.pdf,application/pdf";

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    try {
      const files = Array.from(fileList);
      const converted = await Promise.all(files.map((f) => fileToWorkspaceMedia(f)));
      if (allowMultiple && onMultipleLoaded) {
        onMultipleLoaded(converted);
      } else if (converted[0]) {
        onMediaLoaded(converted[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat berkas yang dipilih.");
    }
  };

  const handleSampleImage = async (sample: SampleAsset) => {
    setLoadingSample(sample.id);
    setError(null);
    try {
      const media = await loadSampleAsWorkspaceMedia(sample);
      if (allowMultiple && onMultipleLoaded) {
        onMultipleLoaded([media]);
      } else {
        onMediaLoaded(media);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat sampel studio.");
    } finally {
      setLoadingSample(null);
    }
  };

  const handleSampleVideo = async () => {
    setLoadingSample("sample-video");
    setError(null);
    try {
      const media = await generateSampleVideoMedia();
      onMediaLoaded(media);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membuat video uji.");
    } finally {
      setLoadingSample(null);
    }
  };

  const Icon = mode === "video" ? Film : mode === "pdf" ? FileText : ImageIcon;

  return (
    <div className="flex-1 flex flex-col items-center justify-center p-6 sm:p-10 studio-dot-grid min-h-[420px]">
      <div className="w-full max-w-2xl space-y-6">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            void handleFiles(e.dataTransfer.files);
          }}
          className={`rounded-xl border border-dashed p-8 sm:p-10 text-center transition-colors ${
            isDragging
              ? "border-[#E85D2A] bg-[#E85D2A]/10"
              : "border-[#2A2E35] bg-[#181A1E] hover:border-[#3D434E]"
          }`}
        >
          <div className="w-12 h-12 rounded-lg bg-[#202328] border border-[#2A2E35] flex items-center justify-center mx-auto mb-4 text-[#E85D2A]">
            <Icon className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-semibold text-[#F2F0EB] mb-2">{title}</h2>
          <p className="text-sm text-[#8E939E] max-w-md mx-auto mb-6 leading-relaxed">{description}</p>

          <input
            ref={inputRef}
            type="file"
            accept={acceptAttr}
            multiple={allowMultiple}
            className="hidden"
            onChange={(e) => {
              void handleFiles(e.target.files);
              e.target.value = "";
            }}
          />

          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] font-semibold text-sm transition-colors whitespace-nowrap"
          >
            <Upload className="w-4 h-4" />
            {mode === "sticker" ? "Pilih Foto, GIF, atau Video" : "Pilih Berkas dari Perangkat"}
          </button>

          {error && <p className="mt-4 text-xs text-[#DC3E3E]">{error}</p>}
        </div>

        {/* Sample Media Starters */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 text-xs text-[#8E939E]">
            <span>Atau pakai sampel studio untuk pratinjau cepat</span>
            <span className="hidden sm:inline">Proses lokal · Tanpa tunggu unggah</span>
          </div>

          {(mode === "video" || mode === "sticker") && (
            <button
              type="button"
              disabled={loadingSample !== null}
              onClick={() => void handleSampleVideo()}
              className="w-full min-h-[52px] px-4 py-3 rounded-lg bg-[#181A1E] border border-[#2A2E35] hover:border-[#E85D2A]/60 flex items-center justify-between gap-3 text-left transition-colors"
            >
              <div>
                <div className="text-sm font-medium text-[#F2F0EB]">Gunakan Video Sampel 3 Detik (640×360 WebM)</div>
                <div className="text-xs text-[#8E939E]">
                  {mode === "sticker"
                    ? "Cocok untuk uji coba stiker gerak Animated WebP & klip kotak"
                    : "Digunakan untuk sampel ujicoba potong, filter warna, GIF & WAV"}
                </div>
              </div>
              {loadingSample === "sample-video" ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#E85D2A] shrink-0" />
              ) : (
                <span className="text-xs font-medium text-[#E85D2A] whitespace-nowrap shrink-0">Muat Video →</span>
              )}
            </button>
          )}

          {mode !== "video" && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {SAMPLE_IMAGES.map((sample) => (
                <button
                  key={sample.id}
                  type="button"
                  disabled={loadingSample !== null}
                  onClick={() => void handleSampleImage(sample)}
                  className="group rounded-lg bg-[#181A1E] border border-[#2A2E35] hover:border-[#E85D2A]/70 overflow-hidden text-left transition-colors"
                >
                  <div className="aspect-[4/3] bg-[#111214] overflow-hidden relative">
                    <img
                      src={sample.url}
                      alt={sample.label}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                    />
                    {loadingSample === sample.id && (
                      <div className="absolute inset-0 bg-[#111214]/75 flex items-center justify-center">
                        <Loader2 className="w-5 h-5 animate-spin text-[#E85D2A]" />
                      </div>
                    )}
                  </div>
                  <div className="p-2.5">
                    <div className="text-xs font-medium text-[#F2F0EB] truncate">{sample.label}</div>
                    <div className="text-[11px] text-[#8E939E] truncate">{sample.subtitle}</div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
