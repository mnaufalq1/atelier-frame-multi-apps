import React from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Download,
  Film,
  History,
  Loader2,
  Trash2,
} from "lucide-react";
import { clearCompletedQueueTasks } from "../services/runtimeBridge";
import { QueueTaskItem, ToolId } from "../types/studio";

interface QueueViewProps {
  tasks: QueueTaskItem[];
  onLaunchTool: (tool: ToolId) => void;
  onOpenHistory: () => void;
}

export const QueueView: React.FC<QueueViewProps> = ({ tasks, onLaunchTool, onOpenHistory }) => {
  const activeCount = tasks.filter((t) => t.status === "running" || t.status === "queued").length;
  const completedCount = tasks.filter((t) => t.status === "done" || t.status === "error").length;

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-5xl w-full mx-auto space-y-6 pb-8">
      <div className="border-b border-[#2A2E35] pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-[#E85D2A] font-semibold">
            <Activity className="w-4 h-4" />
            <span>Antrean Proses Aktif</span>
          </div>
          <h1 className="font-display text-2xl font-bold text-[#F2F0EB]">Queue</h1>
          <p className="text-sm text-[#8E939E]">
            Pantau proses unduhan video multiplatform, rendering timeline, dan konversi berkas yang sedang berjalan.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {completedCount > 0 && (
            <button
              type="button"
              onClick={() => clearCompletedQueueTasks()}
              className="min-h-[42px] px-3.5 rounded-lg border border-[#2A2E35] bg-[#181A1E] hover:border-[#DC3E3E]/60 text-xs font-medium text-[#8E939E] hover:text-[#DC3E3E] inline-flex items-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Bersihkan Selesai
            </button>
          )}
          <button
            type="button"
            onClick={onOpenHistory}
            className="min-h-[42px] px-3.5 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] inline-flex items-center gap-1.5 transition-colors"
          >
            <History className="w-3.5 h-3.5 text-[#E85D2A]" />
            Lihat Riwayat
          </button>
        </div>
      </div>

      {/* Live Queue Counters */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <div className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-4">
          <div className="text-xs text-[#8E939E]">Sedang Diproses</div>
          <div className="font-mono-tabular text-2xl font-bold text-[#E85D2A] mt-1">{activeCount}</div>
        </div>
        <div className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-4">
          <div className="text-xs text-[#8E939E]">Selesai Sesi Ini</div>
          <div className="font-mono-tabular text-2xl font-bold text-[#2E9E66] mt-1">
            {tasks.filter((t) => t.status === "done").length}
          </div>
        </div>
        <div className="col-span-2 sm:col-span-1 rounded-xl border border-[#2A2E35] bg-[#181A1E] p-4">
          <div className="text-xs text-[#8E939E]">Total Antrean</div>
          <div className="font-mono-tabular text-2xl font-bold text-[#F2F0EB] mt-1">{tasks.length}</div>
        </div>
      </div>

      {tasks.length === 0 ? (
        <div className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-6 sm:p-10 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-[#202328] border border-[#2A2E35] flex items-center justify-center mx-auto text-[#E85D2A]">
            <Activity className="w-6 h-6" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h2 className="font-display text-base font-semibold text-[#F2F0EB]">Tidak ada proses di antrean</h2>
            <p className="text-xs text-[#8E939E] leading-relaxed">
              Saat Anda mengunduh video dari sosial media atau merender video di Video Studio, progresnya akan tampil di
              halaman ini secara real-time.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => onLaunchTool("video-downloader")}
              className="min-h-[44px] px-4 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Download className="w-4 h-4" />
              Buka Downloader
            </button>
            <button
              type="button"
              onClick={() => onLaunchTool("video-studio")}
              className="min-h-[44px] px-4 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] inline-flex items-center gap-1.5"
            >
              <Film className="w-4 h-4 text-[#E85D2A]" />
              Buka Video Studio
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {tasks.map((task) => {
            const isRunning = task.status === "running";
            const isQueued = task.status === "queued";
            const isDone = task.status === "done";
            const isError = task.status === "error";

            return (
              <div
                key={task.id}
                className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-4 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-lg bg-[#111214] border border-[#2A2E35] flex items-center justify-center shrink-0 mt-0.5">
                      {isRunning ? (
                        <Loader2 className="w-4 h-4 text-[#E85D2A] animate-spin" />
                      ) : isQueued ? (
                        <Clock className="w-4 h-4 text-[#D9822B]" />
                      ) : isDone ? (
                        <CheckCircle2 className="w-4 h-4 text-[#2E9E66]" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-[#DC3E3E]" />
                      )}
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-sm font-semibold text-[#F2F0EB] truncate">{task.title}</div>
                      <div className="text-xs text-[#8E939E] flex flex-wrap items-center gap-2">
                        <span className="text-[#F2F0EB]/80 font-medium">{task.toolName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{task.stageLabel}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                    <span
                      className={`text-xs font-mono-tabular font-semibold px-2.5 py-1 rounded-md border ${
                        isDone
                          ? "border-[#2E9E66]/40 bg-[#2E9E66]/10 text-[#2E9E66]"
                          : isError
                            ? "border-[#DC3E3E]/40 bg-[#DC3E3E]/10 text-[#DC3E3E]"
                            : "border-[#E85D2A]/40 bg-[#E85D2A]/10 text-[#E85D2A]"
                      }`}
                    >
                      {isDone ? "Selesai" : isError ? "Gagal" : `${task.progressPct}%`}
                    </span>
                    <button
                      type="button"
                      onClick={() => onLaunchTool(task.toolId)}
                      className="min-h-[38px] px-3 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-medium text-[#F2F0EB] inline-flex items-center gap-1"
                    >
                      Buka
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="w-full h-2 rounded-sm bg-[#111214] border border-[#2A2E35] overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      isDone ? "bg-[#2E9E66]" : isError ? "bg-[#DC3E3E]" : "bg-[#E85D2A]"
                    }`}
                    style={{ width: `${Math.max(4, Math.min(100, task.progressPct))}%` }}
                  />
                </div>

                {task.errorMessage && (
                  <p className="text-xs text-[#DC3E3E] leading-relaxed">{task.errorMessage}</p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
