import React, { useState } from "react";
import { Download, RefreshCw, Loader2 } from "lucide-react";
import { MediaDropPrompt } from "../MediaDropPrompt";
import { exportEditedVideo } from "../../services/videoEngine";
import { formatBytes, triggerFileDownload } from "../../services/runtimeBridge";
import { ExportJob, WorkspaceMedia } from "../../types/studio";

interface VideoConverterStudioProps {
  media: WorkspaceMedia | null;
  onMediaChange: (m: WorkspaceMedia | null) => void;
  onExportComplete: (job: ExportJob) => void;
}

export const VideoConverterStudio: React.FC<VideoConverterStudioProps> = ({
  media,
  onMediaChange,
  onExportComplete,
}) => {
  const [targetFormat, setTargetFormat] = useState<"mp4" | "webm" | "gif" | "wav">("mp4");
  const [maxWidth, setMaxWidth] = useState<number>(1280);
  const [bitrateMbps, setBitrateMbps] = useState<number>(2.5);
  const [converting, setConverting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [convertedPreview, setConvertedPreview] = useState<{
    dataUrl: string;
    mimeType: string;
    ext: string;
    sizeBytes: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!media || media.kind !== "video") {
    return (
      <MediaDropPrompt
        mode="video"
        title="Video Format Converter"
        description="Transcode video to WebM, animated GIF, or extract WAV audio. Preview playback and target resolution before converting."
        onMediaLoaded={(m) => {
          setConvertedPreview(null);
          onMediaChange(m);
        }}
      />
    );
  }

  const dur = media.durationSec && media.durationSec > 0 ? media.durationSec : 3;
  const estSize =
    targetFormat === "wav"
      ? Math.round(dur * 176_400)
      : targetFormat === "gif"
        ? Math.round(dur * 420_000)
        : Math.round((dur * bitrateMbps * 1_000_000) / 8);

  const handleConvert = async () => {
    setConverting(true);
    setProgress(5);
    setError(null);
    try {
      const res = await exportEditedVideo({
        srcDataUrl: media.dataUrl,
        edit: {
          startTime: 0,
          endTime: dur,
          speed: 1,
          aspect: "original",
          filter: "none",
          overlayText: "",
          muteAudio: false,
          targetFormat,
          qualityBitrateMbps: bitrateMbps,
          maxWidth,
        },
        onProgress: setProgress,
      });
      setConvertedPreview({
        dataUrl: res.dataUrl,
        mimeType: res.mimeType,
        ext: res.ext,
        sizeBytes: res.blob.size,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Conversion failed.");
    } finally {
      setConverting(false);
    }
  };

  const handleSaveConverted = () => {
    if (!convertedPreview) return;
    const base = media.name.replace(/\.[^/.]+$/, "");
    const fileName = `${base}_converted.${convertedPreview.ext}`;
    triggerFileDownload(convertedPreview.dataUrl, fileName);
    onExportComplete({
      id: `job-${Date.now()}`,
      toolId: "video-convert",
      toolName: "Video Converter",
      fileName,
      mimeType: convertedPreview.mimeType,
      originalBytes: media.sizeBytes,
      outputBytes: convertedPreview.sizeBytes,
      dataUrl: convertedPreview.dataUrl,
      createdAt: Date.now(),
    });
  };

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0">
      <div className="flex-1 flex flex-col min-w-0 studio-dot-grid">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#2A2E35] bg-[#181A1E] text-xs">
          <span className="font-medium text-[#F2F0EB]">
            {convertedPreview ? `Converted Preview (${convertedPreview.ext.toUpperCase()})` : "Source Video Preview"}
          </span>
          <span className="font-mono-tabular text-[#8E939E]">
            {media.width ?? "?"}×{media.height ?? "?"} · {dur.toFixed(1)}s
          </span>
        </div>

        <div className="flex-1 flex items-center justify-center p-6">
          {convertedPreview ? (
            convertedPreview.ext === "gif" ? (
              <img
                src={convertedPreview.dataUrl}
                alt="Converted GIF preview"
                className="max-h-[54vh] max-w-full rounded-xl border border-[#2A2E35]"
              />
            ) : convertedPreview.ext === "wav" ? (
              <div className="w-full max-w-md rounded-xl border border-[#2A2E35] bg-[#181A1E] p-6 space-y-4 text-center">
                <div className="text-sm font-semibold text-[#F2F0EB]">Extracted WAV Audio Ready</div>
                <audio controls src={convertedPreview.dataUrl} className="w-full" />
                <div className="font-mono-tabular text-xs text-[#2E9E66]">
                  {formatBytes(convertedPreview.sizeBytes)}
                </div>
              </div>
            ) : (
              <video
                src={convertedPreview.dataUrl}
                controls
                playsInline
                className="max-h-[54vh] max-w-full rounded-xl border border-[#2A2E35] bg-black"
              />
            )
          ) : (
            <video
              src={media.dataUrl}
              controls
              playsInline
              className="max-h-[54vh] max-w-full rounded-xl border border-[#2A2E35] bg-black"
            />
          )}
        </div>
      </div>

      <aside className="w-full lg:w-[320px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#2A2E35] bg-[#181A1E] p-4 space-y-5 overflow-y-auto">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F2F0EB]">Video Converter</h2>
            <p className="text-xs text-[#8E939E] truncate max-w-[180px]">{media.name}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              setConvertedPreview(null);
              onMediaChange(null);
            }}
            className="min-h-[36px] px-2.5 rounded-md border border-[#2A2E35] text-xs text-[#8E939E] hover:text-[#F2F0EB] flex items-center gap-1"
          >
            <RefreshCw className="w-3 h-3" />
            Replace
          </button>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-medium text-[#F2F0EB]">Output Format</div>
          <div className="space-y-1.5">
            {(
              [
                { id: "mp4", label: "MP4 (Universal H.264)", note: "Semua perangkat" },
                { id: "webm", label: "WebM (VP9/VP8)", note: "High-efficiency video" },
                { id: "gif", label: "Animated GIF", note: "Looping clip preview" },
                { id: "wav", label: "WAV Audio", note: "Uncompressed PCM audio" },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  setConvertedPreview(null);
                  setTargetFormat(f.id);
                }}
                className={`w-full min-h-[44px] px-3 rounded-lg border flex items-center justify-between text-left ${
                  targetFormat === f.id
                    ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                    : "border-[#2A2E35] bg-[#111214] text-[#8E939E]"
                }`}
              >
                <span className="text-xs font-semibold">{f.label}</span>
                <span className="text-[11px] opacity-80">{f.note}</span>
              </button>
            ))}
          </div>
        </div>

        {targetFormat !== "wav" && (
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-[#F2F0EB] mb-1">Max Resolution Width</label>
              <select
                value={maxWidth}
                onChange={(e) => setMaxWidth(Number(e.target.value))}
                className="w-full min-h-[40px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs font-mono-tabular text-[#F2F0EB]"
              >
                <option value={1920}>1920 px (1080p)</option>
                <option value={1280}>1280 px (720p)</option>
                <option value={854}>854 px (480p)</option>
                <option value={480}>480 px (Compact)</option>
              </select>
            </div>

            {(targetFormat === "webm" || targetFormat === "mp4") && (
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-[#8E939E]">Target Bitrate</span>
                  <span className="font-mono-tabular text-[#F2F0EB]">{bitrateMbps} Mbps</span>
                </div>
                <input
                  type="range"
                  min={0.8}
                  max={6}
                  step={0.2}
                  value={bitrateMbps}
                  onChange={(e) => setBitrateMbps(Number(e.target.value))}
                  className="w-full accent-[#E85D2A] h-8"
                />
              </div>
            )}
          </div>
        )}

        <div className="rounded-lg bg-[#111214] border border-[#2A2E35] p-3 text-xs space-y-1">
          <div className="flex justify-between">
            <span className="text-[#8E939E]">Original Size</span>
            <span className="font-mono-tabular text-[#F2F0EB]">{formatBytes(media.sizeBytes)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#8E939E]">
              {convertedPreview ? "Converted Size" : "Estimated Output"}
            </span>
            <span className="font-mono-tabular text-[#F2F0EB]">
              ~{formatBytes(convertedPreview ? convertedPreview.sizeBytes : estSize)}
            </span>
          </div>
        </div>

        {error && <div className="p-2.5 rounded-lg bg-[#DC3E3E]/15 border border-[#DC3E3E]/40 text-xs text-[#F2F0EB]">{error}</div>}

        {converting && (
          <div className="space-y-1">
            <div className="flex justify-between text-xs font-mono-tabular text-[#8E939E]">
              <span>Encoding {targetFormat.toUpperCase()}...</span>
              <span>{progress}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-[#111214] overflow-hidden">
              <div className="h-full bg-[#E85D2A]" style={{ width: `${progress}%` }} />
            </div>
          </div>
        )}

        <div className="space-y-2">
          <button
            type="button"
            disabled={converting}
            onClick={() => void handleConvert()}
            className="w-full min-h-[44px] rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] flex items-center justify-center gap-2"
          >
            {converting && <Loader2 className="w-4 h-4 animate-spin text-[#E85D2A]" />}
            {convertedPreview ? "Re-render Preview" : `Convert & Preview ${targetFormat.toUpperCase()}`}
          </button>

          {convertedPreview && (
            <button
              type="button"
              onClick={handleSaveConverted}
              className="w-full min-h-[46px] rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] font-semibold text-sm flex items-center justify-center gap-2"
            >
              <Download className="w-4 h-4" />
              Save Converted File
            </button>
          )}
        </div>
      </aside>
    </div>
  );
};
