import React, { useMemo, useState } from "react";
import { Activity, Download, ExternalLink, FolderCheck, History, Trash2 } from "lucide-react";
import { STUDIO_TOOLS } from "../data/samples";
import { formatBytes, triggerFileDownload } from "../services/runtimeBridge";
import { ExportJob, ToolId } from "../types/studio";

interface HistoryViewProps {
  jobs: ExportJob[];
  onClear: () => void;
  onLaunchTool: (tool: ToolId) => void;
  onOpenQueue: () => void;
}

type HistoryFilter = "all" | "video" | "photo" | "docs";

export const HistoryView: React.FC<HistoryViewProps> = ({
  jobs,
  onClear,
  onLaunchTool,
  onOpenQueue,
}) => {
  const [filter, setFilter] = useState<HistoryFilter>("all");

  const toolCategoryById = useMemo(() => {
    const map = new Map<ToolId, string>();
    STUDIO_TOOLS.forEach((t) => map.set(t.id, t.category));
    return map;
  }, []);

  const filteredJobs = useMemo(() => {
    if (filter === "all") return jobs;
    return jobs.filter((job) => toolCategoryById.get(job.toolId) === filter);
  }, [filter, jobs, toolCategoryById]);

  const totalSavedBytes = useMemo(
    () =>
      jobs.reduce((acc, j) => {
        const diff = j.originalBytes - j.outputBytes;
        return diff > 0 ? acc + diff : acc;
      }, 0),
    [jobs]
  );

  const formatTimestamp = (ts: number) => {
    try {
      return new Intl.DateTimeFormat("id-ID", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(ts));
    } catch {
      return "";
    }
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-5xl w-full mx-auto space-y-6 pb-8">
      <div className="border-b border-[#2A2E35] pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-[#E85D2A] font-semibold">
            <History className="w-4 h-4" />
            <span>Arsip Ekspor Lokal</span>
          </div>
          <h1 className="font-display text-2xl font-bold text-[#F2F0EB]">Riwayat</h1>
          <p className="text-sm text-[#8E939E]">
            Semua hasil edit foto, video, dokumen PDF, dan unduhan media tersimpan di halaman terpisah ini.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenQueue}
            className="min-h-[44px] px-3.5 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Activity className="w-3.5 h-3.5 text-[#E85D2A]" />
            Buka Antrean
          </button>
          {jobs.length > 0 && (
            <button
              type="button"
              onClick={onClear}
              className="min-h-[44px] px-3.5 rounded-lg border border-[#2A2E35] bg-[#181A1E] hover:border-[#DC3E3E]/60 text-xs font-medium text-[#8E939E] hover:text-[#DC3E3E] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Hapus Riwayat
            </button>
          )}
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-4">
          <div className="text-xs text-[#8E939E]">Total File Diekspor</div>
          <div className="font-mono-tabular text-2xl font-bold text-[#F2F0EB] mt-1">{jobs.length}</div>
        </div>
        <div className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-4">
          <div className="text-xs text-[#8E939E]">Total Ruang Dihemat</div>
          <div className="font-mono-tabular text-2xl font-bold text-[#2E9E66] mt-1">
            {formatBytes(totalSavedBytes)}
          </div>
        </div>
      </div>

      {/* Category Filters */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {(
          [
            { id: "all", label: "Semua" },
            { id: "video", label: "Video & Unduhan" },
            { id: "photo", label: "Foto & Stiker" },
            { id: "docs", label: "PDF & Pengoptimal" },
          ] as const
        ).map((tab) => {
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`min-h-[44px] px-3.5 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                active
                  ? "border-[#E85D2A] bg-[#E85D2A] text-[#111214]"
                  : "border-[#2A2E35] bg-[#181A1E] text-[#8E939E] hover:text-[#F2F0EB]"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {filteredJobs.length === 0 ? (
        <div className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-6 sm:p-10 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-[#202328] border border-[#2A2E35] flex items-center justify-center mx-auto text-[#E85D2A]">
            <History className="w-6 h-6" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h2 className="font-display text-base font-semibold text-[#F2F0EB]">
              {jobs.length === 0 ? "Belum ada riwayat ekspor" : "Tidak ada berkas di kategori ini"}
            </h2>
            <p className="text-xs text-[#8E939E] leading-relaxed">
              Setiap hasil unduhan video, edit foto, stiker, maupun dokumen PDF akan tercatat rapi di sini agar mudah
              disimpan ulang kapan saja.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onLaunchTool("video-downloader")}
            className="min-h-[44px] px-4 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Mulai di Pengunduh
          </button>
        </div>
      ) : (
        <div className="rounded-xl border border-[#2A2E35] bg-[#181A1E] divide-y divide-[#2A2E35] overflow-hidden">
          {filteredJobs.map((job) => {
            const savedPct =
              job.originalBytes > 0 && job.outputBytes < job.originalBytes
                ? Math.round(((job.originalBytes - job.outputBytes) / job.originalBytes) * 100)
                : 0;
            return (
              <div
                key={job.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#202328]/40 transition-colors"
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-sm font-semibold text-[#F2F0EB] truncate">{job.fileName}</div>
                  <div className="text-xs text-[#8E939E] flex flex-wrap items-center gap-2">
                    <span>{job.toolName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">{formatBytes(job.outputBytes)}</span>
                    {savedPct > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular text-[#2E9E66]">-{savedPct}% hemat</span>
                      </>
                    )}
                    {job.createdAt > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{formatTimestamp(job.createdAt)}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onLaunchTool(job.toolId)}
                    className="min-h-[44px] px-3 rounded-lg border border-[#2A2E35] text-xs font-medium text-[#8E939E] hover:text-[#F2F0EB] inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Buka Studio
                  </button>
                  {job.dataUrl ? (
                    <button
                      type="button"
                      onClick={() => void triggerFileDownload(job.dataUrl, job.fileName)}
                      className="min-h-[44px] px-3.5 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] active:scale-[0.98] text-xs font-semibold text-[#111214] inline-flex items-center gap-1.5 whitespace-nowrap transition-all"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Simpan ke HP
                    </button>
                  ) : (
                    <span className="min-h-[44px] px-2 text-xs text-[#2E9E66] inline-flex items-center gap-1.5 whitespace-nowrap">
                      <FolderCheck className="w-3.5 h-3.5" />
                      Tersimpan di Perangkat
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
