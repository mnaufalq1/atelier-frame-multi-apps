import React, { useRef, useState } from "react";
import { Upload, ArrowRight, Sparkles, Loader2, Laptop, Smartphone, ExternalLink, Cpu, Monitor } from "lucide-react";
import { STUDIO_TOOLS, SAMPLE_IMAGES, loadSampleAsWorkspaceMedia } from "../data/samples";
import { useDeviceTelemetry } from "../services/deviceTelemetry";
import { fileToWorkspaceMedia, formatBytes, requestAiAnalysis, triggerFileDownload } from "../services/runtimeBridge";
import { ExportJob, ToolId, WorkspaceMedia } from "../types/studio";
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
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiAdvice, setAiAdvice] = useState<{ headline?: string; summary?: string; tool?: ToolId } | null>(null);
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
      setError(err instanceof Error ? err.message : "Could not open file.");
    }
  };

  const handleSmartRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiPrompt.trim()) return;
    setAiLoading(true);
    setError(null);
    try {
      const result = await requestAiAnalysis({
        prompt: aiPrompt.trim(),
        contextTool: "dashboard",
      });
      setAiAdvice({
        headline: result.headline,
        summary: result.summary,
        tool: result.recommendedTool,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI router unavailable. Check your API key in Settings.");
    } finally {
      setAiLoading(false);
    }
  };

  const quickLoadSampleTo = async (toolId: ToolId, sampleIdx: number) => {
    const sample = SAMPLE_IMAGES[sampleIdx] ?? SAMPLE_IMAGES[0];
    const media = await loadSampleAsWorkspaceMedia(sample);
    onLaunchTool(toolId, media);
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-[1320px] w-full mx-auto space-y-6">
      {/* Studio Overview & Native Target Header */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[#2A2E35] pb-5">
        <div className="space-y-2 max-w-2xl">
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
            <span>Works Offline &amp; Online</span>
          </div>
          <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-[#F2F0EB]">
            Photo, Video &amp; Media Studio
          </h1>
          <p className="text-sm text-[#8E939E] leading-relaxed">
            Edit photos, remove backgrounds, trim clips, build PDFs, and save social videos—preview every pixel before
            exporting.
          </p>
        </div>

        {/* Session Summary (Unboxed, Tabular Numerals) */}
        <div className="flex items-center gap-6 shrink-0 border-t lg:border-t-0 pt-3 lg:pt-0 border-[#2A2E35]">
          <div>
            <div className="text-[11px] text-[#8E939E]">Processed Jobs</div>
            <div className="font-mono-tabular text-xl font-semibold text-[#F2F0EB]">{exportHistory.length}</div>
          </div>
          <div className="h-8 w-px bg-[#2A2E35]" />
          <div>
            <div className="text-[11px] text-[#8E939E]">Space Saved</div>
            <div className="font-mono-tabular text-xl font-semibold text-[#2E9E66]">
              {formatBytes(totalSavedBytes)}
            </div>
          </div>
          <div className="h-8 w-px bg-[#2A2E35]" />
          <div>
            <div className="text-[11px] text-[#8E939E]">App Mode</div>
            <div className="text-xs font-medium text-[#F2F0EB] max-w-[150px] truncate">{runtimeLabel}</div>
          </div>
        </div>
      </section>

      {/* Compact Host Device Summary Strip */}
      <section className="rounded-xl border border-[#2A2E35] bg-[#181A1E] px-4 py-2.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
          <div className="flex items-center gap-1.5 text-[#F2F0EB] font-semibold">
            <Cpu className="w-3.5 h-3.5 text-[#E85D2A]" />
            <span>Your Device</span>
          </div>
          <span className="text-[#2A2E35]" aria-hidden="true">|</span>
          <div className="flex items-center gap-1.5 text-[#8E939E]">
            <span>OS</span>
            <span className="text-[#F2F0EB] font-medium">{telemetry ? telemetry.osName : "Detecting..."}</span>
          </div>
          <span aria-hidden="true" className="text-[#3A404A]">·</span>
          <div className="flex items-center gap-1.5 text-[#8E939E]">
            <span>CPU</span>
            <span className="font-mono-tabular text-[#F2F0EB]">
              {telemetry ? `${telemetry.cpuCores} Cores` : "—"}
            </span>
          </div>
          <span aria-hidden="true" className="text-[#3A404A]">·</span>
          <div className="flex items-center gap-1.5 text-[#8E939E]">
            <span>RAM</span>
            <span className="font-mono-tabular text-[#F2F0EB]">{telemetry?.ramLabel || "—"}</span>
          </div>
          <span aria-hidden="true" className="text-[#3A404A]">·</span>
          <div className="flex items-center gap-1.5 text-[#8E939E]">
            <span>Graphics</span>
            <span className="text-[#F2F0EB] max-w-[160px] truncate">{telemetry?.gpuRenderer || "—"}</span>
          </div>
          <span aria-hidden="true" className="text-[#3A404A]">·</span>
          <div className="flex items-center gap-1.5 text-[#8E939E]">
            <Monitor className="w-3.5 h-3.5 text-[#8E939E]" />
            <span className="font-mono-tabular text-[#F2F0EB]">
              {telemetry ? telemetry.screenResolution : "—"}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onLaunchTool("settings")}
          className="text-xs font-medium text-[#E85D2A] hover:underline whitespace-nowrap self-start lg:self-auto"
        >
          Full Specs →
        </button>
      </section>

      {/* Universal Dropzone + AI Task Router Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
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
          className={`lg:col-span-7 rounded-xl border border-dashed p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 transition-colors ${
            dragging
              ? "border-[#E85D2A] bg-[#E85D2A]/10"
              : "border-[#2A2E35] bg-[#181A1E] hover:border-[#3D434E]"
          }`}
        >
          <div className="space-y-1.5">
            <h2 className="font-display text-lg font-semibold text-[#F2F0EB]">Universal File Dropzone</h2>
            <p className="text-xs text-[#8E939E] max-w-md">
              Drop an image, video, or PDF. Atelier Frame auto-detects the format and opens a live interactive preview.
            </p>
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
            className="min-h-[44px] px-4 py-2.5 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] font-semibold text-sm flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
          >
            <Upload className="w-4 h-4" />
            Import Media
          </button>
        </div>

        {/* AI Smart Task Router */}
        <div className="lg:col-span-5 rounded-xl border border-[#2A2E35] bg-[#181A1E] p-5 flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-[#F2F0EB] flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#E85D2A]" />
                AI Studio Task Router
              </h2>
              <button
                type="button"
                onClick={() => onLaunchTool("settings")}
                className="text-xs text-[#8E939E] hover:text-[#F2F0EB] underline underline-offset-4"
              >
                API Settings
              </button>
            </div>
            <p className="text-xs text-[#8E939E]">
              Describe your goal to get a tool recommendation and parameter advice.
            </p>
          </div>

          <form onSubmit={handleSmartRoute} className="flex gap-2">
            <input
              type="text"
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              placeholder="e.g. Download a Pinterest or TikTok reel..."
              className="flex-1 min-w-0 min-h-[44px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-sm text-[#F2F0EB] placeholder-[#8E939E]/60 focus:outline-none focus:border-[#E85D2A]"
            />
            <button
              type="submit"
              disabled={aiLoading || !aiPrompt.trim()}
              className="min-h-[44px] px-4 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-sm font-medium text-[#F2F0EB] disabled:opacity-50 whitespace-nowrap shrink-0 flex items-center gap-1.5"
            >
              {aiLoading ? <Loader2 className="w-4 h-4 animate-spin text-[#E85D2A]" /> : "Route"}
            </button>
          </form>

          {aiAdvice && (
            <div className="pt-2 border-t border-[#2A2E35] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#F2F0EB] truncate">{aiAdvice.headline}</div>
                <div className="text-xs text-[#8E939E] line-clamp-2">{aiAdvice.summary}</div>
              </div>
              {aiAdvice.tool && (
                <button
                  type="button"
                  onClick={() => onLaunchTool(aiAdvice.tool!)}
                  className="px-3 py-1.5 min-h-[36px] rounded-md bg-[#E85D2A] text-[#111214] text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  Open Studio
                </button>
              )}
            </div>
          )}
          {error && <p className="text-xs text-[#DC3E3E]">{error}</p>}
        </div>
      </section>

      {/* 10 Studio Modules Grid */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-xl font-semibold text-[#F2F0EB]">All 10 Creative Studios</h2>
          <span className="text-xs text-[#8E939E]">Live preview before export</span>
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
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-lg bg-[#202328] border border-[#2A2E35] flex items-center justify-center text-[#E85D2A] shrink-0">
                      <Icon className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-[#F2F0EB]">{tool.name}</h3>
                      <p className="text-xs text-[#8E939E] mt-1 leading-relaxed">{tool.shortDesc}</p>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-[#2A2E35]/70">
                  {canQuickSample ? (
                    <button
                      type="button"
                      onClick={() => void quickLoadSampleTo(tool.id, index % SAMPLE_IMAGES.length)}
                      className="text-xs text-[#8E939E] hover:text-[#F2F0EB] min-h-[36px] inline-flex items-center"
                    >
                      Try with Sample
                    </button>
                  ) : (
                    <span className="text-xs text-[#8E939E]">
                      {tool.id === "video-downloader" ? "YT · TT · IG · FB · Pin" : "On-Device Ready"}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => onLaunchTool(tool.id)}
                    className="min-h-[36px] px-3 rounded-lg bg-[#202328] hover:bg-[#E85D2A] text-[#F2F0EB] hover:text-[#111214] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    Open
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Recent Local Session Exports */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold text-[#F2F0EB]">Recent Exports</h2>
          <span className="text-xs text-[#8E939E]">Stored locally on this device</span>
        </div>

        {exportHistory.length === 0 ? (
          <div className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-6 text-center text-xs text-[#8E939E]">
            No exported files yet in this session. Open any studio above to preview and export your first asset.
          </div>
        ) : (
          <div className="rounded-xl border border-[#2A2E35] bg-[#181A1E] divide-y divide-[#2A2E35] overflow-hidden">
            {exportHistory.slice(0, 6).map((job) => {
              const savedPct =
                job.originalBytes > 0 && job.outputBytes < job.originalBytes
                  ? Math.round(((job.originalBytes - job.outputBytes) / job.originalBytes) * 100)
                  : 0;
              return (
                <div
                  key={job.id}
                  className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-[#202328]/40 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[#F2F0EB] truncate">{job.fileName}</div>
                    <div className="text-xs text-[#8E939E] flex items-center gap-2">
                      <span>{job.toolName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{formatBytes(job.outputBytes)}</span>
                      {savedPct > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular text-[#2E9E66]">-{savedPct}% saved</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onLaunchTool(job.toolId)}
                      className="min-h-[36px] px-3 rounded-md border border-[#2A2E35] text-xs text-[#8E939E] hover:text-[#F2F0EB]"
                    >
                      Open Studio
                    </button>
                    {job.dataUrl && (
                      <button
                        type="button"
                        onClick={() => triggerFileDownload(job.dataUrl, job.fileName)}
                        className="min-h-[36px] px-3 rounded-md bg-[#202328] hover:bg-[#2A2E35] text-xs font-medium text-[#F2F0EB] inline-flex items-center gap-1.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-[#E85D2A]" />
                        Save
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
