import React, { useRef, useState } from "react";
import { Upload, ArrowRight, Laptop, Smartphone, Monitor } from "lucide-react";
import { STUDIO_TOOLS, SAMPLE_IMAGES, loadSampleAsWorkspaceMedia } from "../data/samples";
import { useDeviceTelemetry } from "../services/deviceTelemetry";
import { fileToWorkspaceMedia, formatBytes } from "../services/runtimeBridge";
import { ExportJob, ToolId, WorkspaceMedia } from "../types/studio";
import { HomeFeatureCarousel } from "./HomeFeatureCarousel";
import { getToolIcon } from "./StudioShell";

interface HomeDashboardProps {
  onLaunchTool: (tool: ToolId, media?: WorkspaceMedia) => void;
  exportHistory: ExportJob[];
  runtimeLabel: string;
}

export const HomeDashboard: React.FC<HomeDashboardProps> = ({
  onLaunchTool,
  exportHistory,
  runtimeLabel,
}) => {
  const telemetry = useDeviceTelemetry();
  const dropInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const totalSavedBytes = exportHistory.reduce((acc, j) => {
    const diff = j.originalBytes - j.outputBytes;
    return diff > 0 ? acc + diff : acc;
  }, 0);

  const handleIncomingFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setError(null);
    try {
      const media = await fileToWorkspaceMedia(files[0]);
      if (media.kind === "video") {
        onLaunchTool("video-studio", media);
      } else if (media.kind === "pdf") {
        onLaunchTool("pdf-maker", media);
      } else {
        onLaunchTool("photo-studio", media);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membuka berkas yang dipilih.");
    }
  };

  const quickLoadSampleTo = async (toolId: ToolId, sampleIdx: number) => {
    const sample = SAMPLE_IMAGES[sampleIdx] ?? SAMPLE_IMAGES[0];
    const media = await loadSampleAsWorkspaceMedia(sample);
    onLaunchTool(toolId, media);
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-[1320px] w-full mx-auto space-y-6">
      {/* Ringkasan Studio */}
      <section className="space-y-2 max-w-3xl">
        <div className="flex flex-wrap items-center gap-2 text-xs text-[#8E939E]">
          <span className="inline-flex items-center gap-1.5 text-[#F2F0EB]">
            <Laptop className="w-3.5 h-3.5 text-[#E85D2A]" />
            Desktop
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1.5 text-[#F2F0EB]">
            <Smartphone className="w-3.5 h-3.5 text-[#E85D2A]" />
            Mobile
          </span>
          <span aria-hidden="true">·</span>
          <span>Siap Offline &amp; Online</span>
        </div>
        <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-[#F2F0EB]">
          Studio Foto, Video &amp; Media
        </h1>
        <p className="text-sm text-[#8E939E] leading-relaxed">
          Sunting foto, hapus latar belakang, potong klip video, susun dokumen PDF, dan simpan video sosial media
          dengan pratinjau langsung sebelum ekspor.
        </p>
      </section>

      {/* Etalase Carousel Fitur & Panduan (Tepat di bawah judul & deskripsi) */}
      <HomeFeatureCarousel onLaunchTool={onLaunchTool} />

      {/* Kartu Ringkasan Terpadu 2 Baris: Sesi, Mode Aplikasi & Spek Singkat Perangkat */}
      <section className="rounded-xl border border-[#2A2E35] bg-[#181A1E] overflow-hidden">
        {/* Baris 1: Tugas Selesai, Ruang Dihemat & Mode Aplikasi */}
        <div className="grid grid-cols-3 divide-x divide-[#2A2E35]">
          <div className="px-3 sm:px-5 py-3.5 min-w-0">
            <div className="text-[11px] text-[#8E939E] truncate">Tugas Selesai</div>
            <div className="font-mono-tabular text-lg sm:text-xl font-semibold text-[#F2F0EB] mt-0.5">
              {exportHistory.length}
            </div>
          </div>
          <div className="px-3 sm:px-5 py-3.5 min-w-0">
            <div className="text-[11px] text-[#8E939E] truncate">Ruang Dihemat</div>
            <div className="font-mono-tabular text-lg sm:text-xl font-semibold text-[#2E9E66] mt-0.5 truncate">
              {formatBytes(totalSavedBytes)}
            </div>
          </div>
          <div className="px-3 sm:px-5 py-3.5 min-w-0 flex flex-col justify-between">
            <div className="text-[11px] text-[#8E939E] truncate">Mode Aplikasi</div>
            <div className="text-xs sm:text-sm font-medium text-[#F2F0EB] truncate mt-1">
              {runtimeLabel}
            </div>
          </div>
        </div>

        {/* Baris 2: Spek Singkat Perangkat */}
        <div className="border-t border-[#2A2E35] bg-[#14161A]/60 px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs min-w-0">
            <div className="flex items-center gap-1.5 text-[#F2F0EB] font-semibold">
              <Monitor className="w-3.5 h-3.5 text-[#E85D2A] shrink-0" />
              <span>Perangkat Anda</span>
            </div>
            <span className="text-[#2A2E35]" aria-hidden="true">|</span>
            <div className="flex items-center gap-1.5 text-[#8E939E]">
              <span>Sistem</span>
              <span className="text-[#F2F0EB] font-medium">
                {telemetry ? telemetry.osName : "Mendeteksi..."}
              </span>
            </div>
            <span aria-hidden="true" className="text-[#3A404A]">·</span>
            <div className="flex items-center gap-1.5 text-[#8E939E]">
              <span>Layar</span>
              <span className="font-mono-tabular text-[#F2F0EB]">
                {telemetry ? telemetry.screenResolution : "—"}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onLaunchTool("settings")}
            className="text-xs font-medium text-[#E85D2A] hover:underline whitespace-nowrap min-h-[40px] px-1 inline-flex items-center"
          >
            Detail →
          </button>
        </div>
      </section>

      {/* Dropzone Media Universal */}
      <section>
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void handleIncomingFiles(e.dataTransfer.files);
          }}
          className={`rounded-xl border border-dashed p-5 sm:p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 transition-colors ${
            dragging
              ? "border-[#E85D2A] bg-[#E85D2A]/10"
              : "border-[#2A2E35] bg-[#181A1E] hover:border-[#3D434E]"
          }`}
        >
          <div className="space-y-1">
            <h2 className="font-display text-lg font-semibold text-[#F2F0EB]">Dropzone Media Universal</h2>
            <p className="text-xs text-[#8E939E] max-w-xl leading-relaxed">
              Pilih atau seret gambar, video, maupun dokumen PDF dari perangkat. Studio akan mendeteksi formatnya
              secara otomatis dan langsung membuka pratinjau.
            </p>
            {error && <p className="text-xs text-[#DC3E3E] pt-1">{error}</p>}
          </div>
          <input
            ref={dropInputRef}
            type="file"
            accept="image/*,video/*,.pdf,application/pdf"
            className="hidden"
            onChange={(e) => {
              void handleIncomingFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => dropInputRef.current?.click()}
            className="min-h-[44px] w-full sm:w-auto px-5 py-2.5 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors"
          >
            <Upload className="w-4 h-4" />
            Impor Media
          </button>
        </div>
      </section>

      {/* Kisi 10 Studio Kreatif */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-xl font-semibold text-[#F2F0EB]">Semua Studio Kreatif</h2>
          <span className="text-xs text-[#8E939E]">Pratinjau langsung sebelum ekspor</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {STUDIO_TOOLS.map((tool, index) => {
            const Icon = getToolIcon(tool.id);
            const canQuickSample = tool.category === "photo" || tool.id === "pdf-maker" || tool.id === "file-optimizer";
            return (
              <div
                key={tool.id}
                className="rounded-xl bg-[#181A1E] border border-[#2A2E35] hover:border-[#3D434E] p-4 flex flex-col justify-between gap-4 transition-colors"
              >
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-lg bg-[#202328] border border-[#2A2E35] flex items-center justify-center text-[#E85D2A] shrink-0">
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-[#F2F0EB]">{tool.name}</h3>
                    <p className="text-xs text-[#8E939E] mt-1 leading-relaxed">{tool.shortDesc}</p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 pt-2.5 border-t border-[#2A2E35]/70">
                  {canQuickSample ? (
                    <button
                      type="button"
                      onClick={() => void quickLoadSampleTo(tool.id, index % SAMPLE_IMAGES.length)}
                      className="text-xs text-[#8E939E] hover:text-[#F2F0EB] min-h-[44px] inline-flex items-center whitespace-nowrap"
                    >
                      Coba Sampel
                    </button>
                  ) : (
                    <span className="text-xs text-[#8E939E] truncate">
                      {tool.id === "video-downloader" ? "YT · TT · IG · FB · Pin" : "Siap di Perangkat"}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => onLaunchTool(tool.id)}
                    className="min-h-[44px] px-4 rounded-lg bg-[#202328] hover:bg-[#E85D2A] text-[#F2F0EB] hover:text-[#111214] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                  >
                    Buka
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
