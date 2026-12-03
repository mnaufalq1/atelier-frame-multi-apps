import React, { useEffect, useRef, useState } from "react";
import { Download, Play, Pause, RefreshCw, Loader2, Scissors } from "lucide-react";
import { MediaDropPrompt } from "../MediaDropPrompt";
import { VideoEditParams, exportEditedVideo } from "../../services/videoEngine";
import { formatBytes, triggerFileDownload, upsertQueueTask } from "../../services/runtimeBridge";
import { ExportJob, WorkspaceMedia } from "../../types/studio";

interface VideoStudioProps {
  media: WorkspaceMedia | null;
  onMediaChange: (m: WorkspaceMedia | null) => void;
  onExportComplete: (job: ExportJob) => void;
}

const EXPORT_FORMATS: Array<{ id: "mp4" | "webm" | "gif"; label: string; note: string }> = [
  { id: "mp4", label: "MP4", note: "Semua HP" },
  { id: "webm", label: "WebM", note: "Ringan" },
  { id: "gif", label: "GIF", note: "Animasi" },
];

export const VideoStudio: React.FC<VideoStudioProps> = ({ media, onMediaChange, onExportComplete }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [duration, setDuration] = useState(3);
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);

  const [startTime, setStartTime] = useState(0);
  const [endTime, setEndTime] = useState(3);
  const [speed, setSpeed] = useState(1);
  const [aspect, setAspect] = useState<VideoEditParams["aspect"]>("original");
  const [filter, setFilter] = useState<VideoEditParams["filter"]>("none");
  const [overlayText, setOverlayText] = useState("");
  const [muteAudio, setMuteAudio] = useState(false);
  const [targetFormat, setTargetFormat] = useState<"mp4" | "webm" | "gif">("mp4");
  const [maxWidth, setMaxWidth] = useState<number>(1280);

  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setStartTime(0);
    setEndTime(media?.durationSec && media.durationSec > 0 ? Number(media.durationSec.toFixed(1)) : 3);
    setDuration(media?.durationSec && media.durationSec > 0 ? media.durationSec : 3);
    setPlaying(false);
    setError(null);
  }, [media?.id]);

  if (!media || media.kind !== "video") {
    return (
      <MediaDropPrompt
        mode="video"
        title="Studio Video — Potong & Ubah Rasio"
        description="Potong klip video, atur kecepatan putar, ubah rasio bingkai 16:9 / 9:16 / 1:1, pasang filter warna, dan simpan langsung ke MP4, WebM, atau GIF."
        onMediaLoaded={onMediaChange}
      />
    );
  }

  const cssFilter =
    filter === "warm"
      ? "sepia(0.25) saturate(1.25) brightness(1.04)"
      : filter === "bw"
        ? "grayscale(1) contrast(1.18)"
        : filter === "high-contrast"
          ? "contrast(1.32) saturate(1.12)"
          : filter === "vintage"
            ? "sepia(0.38) contrast(0.94)"
            : "none";

  const togglePlay = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      if (vid.currentTime < startTime || vid.currentTime >= endTime) {
        vid.currentTime = startTime;
      }
      vid.playbackRate = speed;
      vid.muted = muteAudio;
      void vid.play();
      setPlaying(true);
    } else {
      vid.pause();
      setPlaying(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    setProgress(5);
    setError(null);
    const queueId = `vid-${Date.now()}`;
    const formatUpper = targetFormat.toUpperCase();

    upsertQueueTask({
      id: queueId,
      toolId: "video-studio",
      toolName: "Video Studio",
      title: `${media.name} → ${formatUpper}`,
      stageLabel: `Merender timeline (${formatUpper})...`,
      progressPct: 5,
      status: "running",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    try {
      const res = await exportEditedVideo({
        srcDataUrl: media.dataUrl,
        edit: {
          startTime,
          endTime,
          speed,
          aspect,
          filter,
          overlayText,
          muteAudio,
          targetFormat,
          qualityBitrateMbps: 2.5,
          maxWidth,
        },
        onProgress: (pct) => {
          setProgress(pct);
          upsertQueueTask({
            id: queueId,
            toolId: "video-studio",
            toolName: "Video Studio",
            title: `${media.name} → ${formatUpper}`,
            stageLabel:
              pct >= 75 && targetFormat === "mp4"
                ? "Mengonversi MP4 kompatibel semua perangkat..."
                : `Merender timeline (${formatUpper})...`,
            progressPct: pct,
            status: "running",
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });
        },
      });
      const base = media.name.replace(/\.[^/.]+$/, "");
      const fileName = `${base}_edited.${res.ext}`;
      const outcome = await triggerFileDownload(res.dataUrl, fileName);

      upsertQueueTask({
        id: queueId,
        toolId: "video-studio",
        toolName: "Video Studio",
        title: fileName,
        stageLabel: outcome.ok ? `Tersimpan ke ${outcome.destinationLabel}` : "Selesai dirender",
        progressPct: 100,
        status: "done",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });

      onExportComplete({
        id: `job-${Date.now()}`,
        toolId: "video-studio",
        toolName: "Video Studio",
        fileName,
        mimeType: res.mimeType,
        originalBytes: media.sizeBytes,
        outputBytes: res.blob.size,
        dataUrl: res.blob.size <= 3_500_000 ? res.dataUrl : "",
        createdAt: Date.now(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Ekspor video gagal.";
      setError(msg);
      upsertQueueTask({
        id: queueId,
        toolId: "video-studio",
        toolName: "Video Studio",
        title: `${media.name} → ${formatUpper}`,
        stageLabel: "Render gagal",
        progressPct: progress,
        status: "error",
        errorMessage: msg,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0">
      {/* Video Live Preview Stage */}
      <div className="flex-1 flex flex-col min-w-0 studio-dot-grid">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#2A2E35] bg-[#181A1E] text-xs">
          <span className="font-medium text-[#F2F0EB]">Pratinjau Video Langsung</span>
          <span className="font-mono-tabular text-[#8E939E]">
            Potong: {startTime.toFixed(1)}s – {endTime.toFixed(1)}s · {speed}x · {aspect === "original" ? "Asli" : aspect}
          </span>
        </div>

        <div className="flex-1 flex items-center justify-center p-4 sm:p-6 min-h-[300px]">
          <div className="relative max-w-full max-h-[56vh] rounded-xl overflow-hidden border border-[#2A2E35] bg-black flex items-center justify-center">
            <video
              ref={videoRef}
              src={media.dataUrl}
              playsInline
              muted={muteAudio}
              style={{
                filter: cssFilter,
                aspectRatio: aspect === "original" ? undefined : aspect.replace(":", "/"),
              }}
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                if (Number.isFinite(d) && d > 0) {
                  setDuration(d);
                  setEndTime(Number(d.toFixed(1)));
                }
              }}
              onTimeUpdate={(e) => {
                const t = e.currentTarget.currentTime;
                setCurrentTime(t);
                if (t >= endTime && !e.currentTarget.paused) {
                  e.currentTarget.pause();
                  e.currentTarget.currentTime = startTime;
                  setPlaying(false);
                }
              }}
              onEnded={() => setPlaying(false)}
              className="max-h-[52vh] max-w-full object-cover"
            />
            {overlayText.trim() && (
              <div className="absolute bottom-4 left-4 right-4 text-center pointer-events-none">
                <span className="px-3 py-1 rounded bg-black/65 text-[#F2F0EB] font-semibold text-sm">
                  {overlayText}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Transport & Scrubber Bar */}
        <div className="px-4 py-3 border-t border-[#2A2E35] bg-[#181A1E] flex items-center gap-3">
          <button
            type="button"
            onClick={togglePlay}
            className="min-w-[44px] min-h-[40px] rounded-lg bg-[#E85D2A] text-[#111214] flex items-center justify-center"
          >
            {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
          </button>
          <input
            type="range"
            min={0}
            max={Math.max(0.5, duration)}
            step={0.1}
            value={currentTime}
            onChange={(e) => {
              const t = Number(e.target.value);
              setCurrentTime(t);
              if (videoRef.current) videoRef.current.currentTime = t;
            }}
            className="flex-1 accent-[#E85D2A]"
          />
          <span className="font-mono-tabular text-xs text-[#8E939E] shrink-0">
            {currentTime.toFixed(1)}s / {duration.toFixed(1)}s
          </span>
        </div>
      </div>

      {/* Inspector Rail */}
      <aside className="w-full lg:w-[330px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#2A2E35] bg-[#181A1E] p-4 space-y-4 overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-[#F2F0EB]">Studio Video</h2>
            <p className="text-xs text-[#8E939E] truncate">
              {media.name} · {formatBytes(media.sizeBytes)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onMediaChange(null)}
            className="min-h-[40px] px-3 rounded-md border border-[#2A2E35] text-xs text-[#8E939E] hover:text-[#F2F0EB] flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Ganti
          </button>
        </div>

        {/* Trim Range */}
        <div className="space-y-2 border-t border-[#2A2E35] pt-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#F2F0EB]">
            <Scissors className="w-3.5 h-3.5 text-[#E85D2A]" />
            Rentang Potong
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] text-[#8E939E]">Mulai (detik)</label>
              <input
                type="number"
                min={0}
                max={Math.max(0, endTime - 0.2)}
                step={0.1}
                value={startTime}
                onChange={(e) => setStartTime(Math.max(0, Number(e.target.value)))}
                className="w-full min-h-[40px] px-2.5 mt-1 rounded bg-[#111214] border border-[#2A2E35] font-mono-tabular text-xs text-[#F2F0EB]"
              />
            </div>
            <div>
              <label className="text-[11px] text-[#8E939E]">Selesai (detik)</label>
              <input
                type="number"
                min={startTime + 0.2}
                max={duration}
                step={0.1}
                value={endTime}
                onChange={(e) => setEndTime(Math.min(duration, Number(e.target.value)))}
                className="w-full min-h-[40px] px-2.5 mt-1 rounded bg-[#111214] border border-[#2A2E35] font-mono-tabular text-xs text-[#F2F0EB]"
              />
            </div>
          </div>
        </div>

        {/* Speed */}
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-[#F2F0EB]">Kecepatan Putar</div>
          <div className="grid grid-cols-4 gap-1.5">
            {[0.5, 1, 1.5, 2].map((sp) => (
              <button
                key={sp}
                type="button"
                onClick={() => {
                  setSpeed(sp);
                  if (videoRef.current) videoRef.current.playbackRate = sp;
                }}
                className={`min-h-[38px] rounded border font-mono-tabular text-xs ${
                  speed === sp
                    ? "border-[#E85D2A] bg-[#E85D2A]/20 text-[#F2F0EB]"
                    : "border-[#2A2E35] bg-[#111214] text-[#8E939E]"
                }`}
              >
                {sp}x
              </button>
            ))}
          </div>
        </div>

        {/* Aspect Framing */}
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-[#F2F0EB]">Rasio Bingkai</div>
          <div className="grid grid-cols-5 gap-1">
            {(["original", "16:9", "9:16", "1:1", "4:5"] as const).map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => setAspect(a)}
                className={`min-h-[38px] rounded border text-[11px] font-mono-tabular ${
                  aspect === a
                    ? "border-[#E85D2A] bg-[#E85D2A]/20 text-[#F2F0EB]"
                    : "border-[#2A2E35] bg-[#111214] text-[#8E939E]"
                }`}
              >
                {a === "original" ? "Asli" : a}
              </button>
            ))}
          </div>
        </div>

        {/* Color Filter */}
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-[#F2F0EB]">Filter Warna</div>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as VideoEditParams["filter"])}
            className="w-full min-h-[40px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB]"
          >
            <option value="none">Asli</option>
            <option value="warm">Film Hangat</option>
            <option value="bw">Monokrom</option>
            <option value="high-contrast">Kontras Tinggi</option>
            <option value="vintage">Vintage Matte</option>
          </select>
        </div>

        <div className="space-y-2">
          <input
            type="text"
            value={overlayText}
            onChange={(e) => setOverlayText(e.target.value)}
            placeholder="Teks keterangan bawah (opsional)..."
            className="w-full min-h-[40px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB]"
          />
          <label className="flex items-center justify-between text-xs text-[#F2F0EB]">
            <span>Bisukan Suara Video</span>
            <input
              type="checkbox"
              checked={muteAudio}
              onChange={(e) => setMuteAudio(e.target.checked)}
              className="w-4 h-4 accent-[#E85D2A]"
            />
          </label>
        </div>

        {/* Export Format & Resolution (Matches Photo Studio style) */}
        <div className="space-y-2 border-t border-[#2A2E35] pt-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#F2F0EB]">Format Ekspor</span>
            <span className="text-[11px] text-[#8E939E]">
              {targetFormat === "mp4"
                ? "Kompatibel semua HP"
                : targetFormat === "webm"
                  ? "Ukuran hemat web"
                  : "Animasi tanpa suara"}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {EXPORT_FORMATS.map((fmt) => {
              const active = targetFormat === fmt.id;
              return (
                <button
                  key={fmt.id}
                  type="button"
                  onClick={() => setTargetFormat(fmt.id)}
                  className={`min-h-[42px] px-2 py-1.5 rounded-lg border text-center transition-colors ${
                    active
                      ? "border-[#E85D2A] bg-[#E85D2A]/20 text-[#F2F0EB]"
                      : "border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
                  }`}
                >
                  <div className="text-xs font-semibold">{fmt.label}</div>
                  <div className="text-[10px] opacity-80">{fmt.note}</div>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-xs text-[#8E939E]">Resolusi Maks</span>
            <select
              value={maxWidth}
              onChange={(e) => setMaxWidth(Number(e.target.value))}
              className="min-h-[38px] px-2.5 rounded-lg bg-[#111214] border border-[#2A2E35] font-mono-tabular text-xs text-[#F2F0EB]"
            >
              <option value={1920}>1080p (Full HD)</option>
              <option value={1280}>720p (HD)</option>
              <option value={854}>480p (Ringan)</option>
            </select>
          </div>
        </div>

        {error && <div className="p-2.5 rounded-lg bg-[#DC3E3E]/15 border border-[#DC3E3E]/40 text-xs text-[#F2F0EB]">{error}</div>}

        {exporting && (
          <div className="space-y-1">
            <div className="flex justify-between text-xs font-mono-tabular text-[#8E939E]">
              <span>
                {progress >= 75 && targetFormat === "mp4"
                  ? "Mengonversi MP4..."
                  : `Merender ${targetFormat.toUpperCase()}...`}
              </span>
              <span>{progress}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-[#111214] overflow-hidden">
              <div className="h-full bg-[#E85D2A] transition-all" style={{ width: `${progress}%` }} />
            </div>
          </div>
        )}

        <button
          type="button"
          disabled={exporting}
          onClick={() => void handleExport()}
          className="w-full min-h-[46px] rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] active:scale-[0.99] disabled:opacity-50 text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 transition-all"
        >
          {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          Render &amp; Simpan {targetFormat.toUpperCase()}
        </button>
      </aside>
    </div>
  );
};
