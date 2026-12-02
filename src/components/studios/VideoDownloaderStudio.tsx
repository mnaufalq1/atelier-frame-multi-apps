import React, { useEffect, useRef, useState } from "react";
import {
  Download,
  Search,
  Loader2,
  Film,
  ExternalLink,
  Clapperboard,
  Image as ImageIcon,
  Music,
  CheckCircle2,
  ShieldCheck,
  AlertTriangle,
  KeyRound,
  Upload,
  RefreshCw,
  Settings,
} from "lucide-react";
import {
  downloadMediaNativePlugin,
  formatBytes,
  getMediaJobFileUrl,
  getMediaJobStatus,
  getMediaProxyUrl,
  getRuntimeInfo,
  hasCompanionServerConfigured,
  inspectMediaUrl,
  isStandaloneApkWithoutServer,
  isTauriRuntime,
  startMediaJob,
  triggerFileDownload,
  updateNativeMediaExtractor,
} from "../../services/runtimeBridge";
import {
  ExportJob,
  InspectedVideoInfo,
  InspectedVideoStream,
  MediaDownloadJobStatus,
  SocialPlatform,
  WorkspaceMedia,
} from "../../types/studio";

interface VideoDownloaderStudioProps {
  onExportComplete: (job: ExportJob) => void;
  onSendToVideoStudio: (media: WorkspaceMedia) => void;
  onOpenSettings?: () => void;
}

const PLATFORMS: Array<{ id: SocialPlatform; label: string; placeholder: string }> = [
  { id: "auto", label: "All / Auto", placeholder: "Paste YouTube, TikTok, Instagram, Facebook, or Pinterest URL..." },
  { id: "youtube", label: "YouTube", placeholder: "https://www.youtube.com/watch?v=... or https://youtu.be/..." },
  { id: "tiktok", label: "TikTok", placeholder: "https://www.tiktok.com/@user/video/... or https://vt.tiktok.com/..." },
  { id: "instagram", label: "Instagram", placeholder: "https://www.instagram.com/reel/... or /p/..." },
  { id: "facebook", label: "Facebook", placeholder: "https://www.facebook.com/watch/?v=... or https://fb.watch/..." },
  { id: "pinterest", label: "Pinterest", placeholder: "https://www.pinterest.com/pin/... or https://pin.it/..." },
];

function detectPlatformClient(raw: string): SocialPlatform {
  const low = raw.toLowerCase();
  if (low.includes("youtube.com") || low.includes("youtu.be")) return "youtube";
  if (low.includes("tiktok.com")) return "tiktok";
  if (low.includes("instagram.com") || low.includes("instagr.am")) return "instagram";
  if (low.includes("facebook.com") || low.includes("fb.watch") || low.includes("fb.com")) return "facebook";
  if (low.includes("pinterest.") || low.includes("pin.it")) return "pinterest";
  return "auto";
}

function inferStreamMode(stream: InspectedVideoStream): "video" | "audio" | "image" {
  if (stream.mode) return stream.mode;
  if (stream.isImage) return "image";
  if (stream.isAudioOnly) return "audio";
  return "video";
}

export const VideoDownloaderStudio: React.FC<VideoDownloaderStudioProps> = ({
  onExportComplete,
  onSendToVideoStudio,
  onOpenSettings,
}) => {
  const [selectedPlatform, setSelectedPlatform] = useState<SocialPlatform>("auto");
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [info, setInfo] = useState<InspectedVideoInfo | null>(null);
  const [previewIdx, setPreviewIdx] = useState<number>(0);
  const [downloadingIdx, setDownloadingIdx] = useState<number | null>(null);
  const [activeJob, setActiveJob] = useState<MediaDownloadJobStatus | null>(null);
  const [verifiedJobsByIdx, setVerifiedJobsByIdx] = useState<Record<number, MediaDownloadJobStatus>>({});
  const [nativeSavedPath, setNativeSavedPath] = useState<string | null>(null);
  const [handoffLoading, setHandoffLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatingDownloader, setUpdatingDownloader] = useState(false);
  const [updateStatusNotice, setUpdateStatusNotice] = useState<string | null>(null);
  const [showYoutubeAuth, setShowYoutubeAuth] = useState(false);
  const [cookiesTxt, setCookiesTxt] = useState("");
  const [customMirrorUrl, setCustomMirrorUrl] = useState("");

  const pollTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!url.trim()) return;
    const detected = detectPlatformClient(url);
    if (detected !== "auto") {
      setSelectedPlatform(detected);
    }
  }, [url]);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const activePlatformMeta = PLATFORMS.find((p) => p.id === selectedPlatform) || PLATFORMS[0];

  const runInspect = async () => {
    if (!url.trim()) return;
    stopPolling();
    setLoading(true);
    setError(null);
    setInfo(null);
    setActiveJob(null);
    setVerifiedJobsByIdx({});
    setNativeSavedPath(null);
    setPreviewIdx(0);
    try {
      const data = await inspectMediaUrl(url.trim(), selectedPlatform, {
        cookiesTxt: cookiesTxt.trim() || undefined,
        customMirrorUrl: customMirrorUrl.trim() || undefined,
      });
      if (mountedRef.current) {
        setInfo(data);
        if (data.blockedReason) {
          setShowYoutubeAuth(true);
        }
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : "Could not inspect media URL.");
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  };

  const handleInspect = async (e: React.FormEvent) => {
    e.preventDefault();
    await runInspect();
  };

  const handleUpdateDownloader = async () => {
    setUpdatingDownloader(true);
    setUpdateStatusNotice(null);
    try {
      const res = await updateNativeMediaExtractor();
      if (mountedRef.current) {
        setUpdateStatusNotice(
          res.updated
            ? `Downloader diperbarui${res.version ? ` (${res.version})` : ""}. Coba tempel dan Inspect ulang tautan Anda.`
            : `Downloader sudah versi terbaru${res.version ? ` (${res.version})` : ""}.`
        );
      }
    } catch (err) {
      if (mountedRef.current) {
        setUpdateStatusNotice(
          err instanceof Error ? err.message : "Gagal memperbarui downloader. Periksa koneksi internet Anda."
        );
      }
    } finally {
      if (mountedRef.current) {
        setUpdatingDownloader(false);
      }
    }
  };

  const makeSafeFilename = (stream: InspectedVideoStream) => {
    const base = (info?.title || "atelier_social_video")
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .replace(/_+/g, "_")
      .slice(0, 48);
    const ext = stream.format.toLowerCase() || "mp4";
    return `${base}.${ext}`;
  };

  const runVerifiedJob = async (
    stream: InspectedVideoStream,
    idx: number
  ): Promise<MediaDownloadJobStatus> => {
    stopPolling();
    const mode = inferStreamMode(stream);
    const initialJob = await startMediaJob({
      pageUrl: url.trim(),
      streamUrl: stream.downloadUrl,
      mode,
      title: info?.title || "atelier_video",
      maxHeight: stream.maxHeight,
      cookiesTxt: cookiesTxt.trim() || undefined,
      customMirrorUrl: customMirrorUrl.trim() || undefined,
    });

    if (mountedRef.current) {
      setActiveJob(initialJob);
    }

    return new Promise<MediaDownloadJobStatus>((resolve, reject) => {
      const poll = async () => {
        try {
          const latest = await getMediaJobStatus(initialJob.id);
          if (!mountedRef.current) return;
          setActiveJob(latest);

          if (latest.status === "ready") {
            setVerifiedJobsByIdx((prev) => ({ ...prev, [idx]: latest }));
            resolve(latest);
            return;
          }
          if (latest.status === "error") {
            reject(new Error(latest.errorMessage || "Media processing and verification failed."));
            return;
          }
          pollTimerRef.current = window.setTimeout(() => void poll(), 500);
        } catch (err) {
          reject(err instanceof Error ? err : new Error("Failed while tracking download job."));
        }
      };

      pollTimerRef.current = window.setTimeout(() => void poll(), 450);
    });
  };

  const handleDownloadStream = async (idx: number) => {
    if (!info) return;
    const stream = info.streams[idx];
    if (!stream) return;

    setDownloadingIdx(idx);
    setError(null);
    setNativeSavedPath(null);
    const mode = inferStreamMode(stream);
    const safeName = makeSafeFilename(stream);

    try {
      // Installed Mobile (Android Kotlin bridge) & Desktop direct device download path
      if (isTauriRuntime() && mode !== "image") {
        const rt = await getRuntimeInfo();
        if (rt.hasYtdlp) {
          let nativeErrMsg: string | null = null;
          try {
            const saved = await downloadMediaNativePlugin({
              url: url.trim(),
              mode,
              maxHeight: stream.maxHeight,
              title: info.title,
              cookiesTxt: cookiesTxt.trim() || undefined,
            });
            if (mountedRef.current) {
              setNativeSavedPath(
                saved.savedToGallery ? `Saved to Gallery (${saved.fileName})` : saved.filePath
              );
            }
            onExportComplete({
              id: `job-${Date.now()}`,
              toolId: "video-downloader",
              toolName: `${info.platform.toUpperCase()} Downloader`,
              fileName: saved.fileName || safeName,
              mimeType: saved.mimeType || stream.mimeType,
              originalBytes: stream.sizeBytes || saved.fileSizeBytes || 0,
              outputBytes: saved.fileSizeBytes || stream.sizeBytes || 0,
              dataUrl: "",
              createdAt: Date.now(),
            });
            return;
          } catch (nativeErr) {
            nativeErrMsg =
              nativeErr instanceof Error ? nativeErr.message : "Device downloader failed for this stream.";
          }

          if (!hasCompanionServerConfigured()) {
            throw new Error(
              `${nativeErrMsg} — Ketuk 'Update Downloader' atau atur Companion Server URL di Settings.`
            );
          }
        }
      }

      if (isStandaloneApkWithoutServer()) {
        // Standalone APK image cover or direct file stream fallback
        triggerFileDownload(stream.downloadUrl, safeName);
        if (mountedRef.current) {
          setNativeSavedPath(`Download started (${safeName})`);
        }
        return;
      }

      // If already verified in this session, re-download immediately
      const existingReady = verifiedJobsByIdx[idx];
      const finalJob =
        existingReady && existingReady.status === "ready"
          ? existingReady
          : await runVerifiedJob(stream, idx);

      if (!mountedRef.current) return;

      setPreviewIdx(idx);
      const fileUrl = getMediaJobFileUrl(finalJob.id, false);
      triggerFileDownload(fileUrl, finalJob.fileName);

      onExportComplete({
        id: `job-${Date.now()}`,
        toolId: "video-downloader",
        toolName: `${info.platform === "direct" ? "Video" : info.platform.toUpperCase()} Downloader`,
        fileName: finalJob.fileName,
        mimeType: finalJob.mimeType,
        originalBytes: stream.sizeBytes || finalJob.fileSizeBytes || 0,
        outputBytes: finalJob.fileSizeBytes || 0,
        dataUrl: "",
        createdAt: Date.now(),
      });
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : "Download failed.");
      }
    } finally {
      if (mountedRef.current) {
        setDownloadingIdx(null);
      }
    }
  };

  const handleSendToEditor = async (stream: InspectedVideoStream, idx: number) => {
    setHandoffLoading(true);
    setError(null);
    try {
      const existing = verifiedJobsByIdx[idx];
      const readyJob =
        existing && existing.status === "ready" ? existing : await runVerifiedJob(stream, idx);

      const previewUrl = getMediaJobFileUrl(readyJob.id, true);
      const res = await fetch(previewUrl);
      if (!res.ok) throw new Error("Failed to load verified MP4 into Video Studio.");
      const blob = await res.blob();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Could not read verified media buffer."));
        reader.readAsDataURL(blob);
      });
      onSendToVideoStudio({
        id: `dl-${Date.now()}`,
        name: readyJob.fileName,
        mimeType: blob.type || "video/mp4",
        sizeBytes: blob.size,
        dataUrl,
        durationSec: info?.durationSec,
        kind: "video",
      });
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : "Could not load stream into Video Studio.");
      }
    } finally {
      if (mountedRef.current) {
        setHandoffLoading(false);
      }
    }
  };

  const activePreviewStream = info?.streams[previewIdx] || info?.streams[0];
  const activeVerifiedJob = verifiedJobsByIdx[previewIdx];
  const firstVideoIdx = info?.streams.findIndex((s) => !s.isAudioOnly && !s.isImage) ?? -1;
  const firstVideoStream = firstVideoIdx >= 0 ? info?.streams[firstVideoIdx] : undefined;

  const previewSourceUrl = activePreviewStream
    ? activeVerifiedJob?.status === "ready"
      ? getMediaJobFileUrl(activeVerifiedJob.id, true)
      : getMediaProxyUrl(activePreviewStream, makeSafeFilename(activePreviewStream), true)
    : "";

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-5xl w-full mx-auto space-y-6">
      <div className="border-b border-[#2A2E35] pb-4 space-y-1">
        <h1 className="font-display text-2xl font-bold text-[#F2F0EB]">Social Media &amp; Pinterest Downloader</h1>
        <p className="text-sm text-[#8E939E]">
          Download videos, audio, and covers from YouTube, TikTok, Instagram, Facebook, and Pinterest in universal MP4
          format that plays smoothly on any phone or computer.
        </p>
      </div>

      {/* Platform Filter Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {PLATFORMS.map((p) => {
          const active = selectedPlatform === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setSelectedPlatform(p.id)}
              className={`min-h-[44px] px-3.5 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                active
                  ? "border-[#E85D2A] bg-[#E85D2A] text-[#111214]"
                  : "border-[#2A2E35] bg-[#181A1E] text-[#8E939E] hover:text-[#F2F0EB]"
              }`}
            >
              {p.label}
            </button>
          );
        })}
      </div>

      {/* URL Input Bar */}
      <form onSubmit={handleInspect} className="flex flex-col sm:flex-row gap-2.5">
        <input
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder={activePlatformMeta.placeholder}
          className="flex-1 min-h-[46px] px-4 rounded-lg bg-[#181A1E] border border-[#2A2E35] text-sm text-[#F2F0EB] placeholder-[#8E939E]/60 focus:outline-none focus:border-[#E85D2A]"
        />
        <button
          type="submit"
          disabled={loading || !url.trim()}
          className="min-h-[46px] px-5 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] disabled:opacity-50 text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
          Inspect & Preview
        </button>
      </form>

      {/* Platform Quick Hints */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#8E939E]">
        <span>
          Supported: YouTube · TikTok (No Watermark) · Instagram Reels · Facebook Watch · Pinterest Video & Cover Pins
        </span>
        <div className="flex flex-wrap items-center gap-3 sm:gap-4">
          {isTauriRuntime() && (
            <button
              type="button"
              disabled={updatingDownloader}
              onClick={() => void handleUpdateDownloader()}
              className="text-[#F2F0EB] hover:text-[#E85D2A] inline-flex items-center gap-1.5 whitespace-nowrap min-h-[36px]"
            >
              {updatingDownloader ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E85D2A]" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 text-[#E85D2A]" />
              )}
              Update Downloader
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowYoutubeAuth((v) => !v)}
            className="text-[#8E939E] hover:text-[#F2F0EB] inline-flex items-center gap-1 whitespace-nowrap min-h-[36px]"
          >
            <KeyRound className="w-3.5 h-3.5 text-[#E85D2A]" />
            {showYoutubeAuth ? "Hide YouTube Unlock" : "YouTube Cookies / Mirror"}
          </button>
          <button
            type="button"
            onClick={() => setUrl("https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4")}
            className="text-[#E85D2A] hover:underline whitespace-nowrap min-h-[36px]"
          >
            Test Direct MP4 Stream
          </button>
        </div>
      </div>

      {updateStatusNotice && (
        <div className="p-3 rounded-lg bg-[#181A1E] border border-[#2A2E35] text-xs text-[#F2F0EB] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#2E9E66] shrink-0" />
          <span>{updateStatusNotice}</span>
        </div>
      )}

      {showYoutubeAuth && (
        <div className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-[#F2F0EB]">
                Unlock Restricted YouTube Links (Optional)
              </h3>
              <p className="text-[11px] text-[#8E939E]">
                If a video requires sign-in or is temporarily limited in preview mode, load a browser cookies file or
                enter an alternate video mirror link below.
              </p>
            </div>
            <label className="min-h-[36px] px-3 rounded-lg border border-[#2A2E35] bg-[#111214] hover:border-[#E85D2A] text-xs font-medium text-[#F2F0EB] inline-flex items-center gap-1.5 cursor-pointer shrink-0">
              <Upload className="w-3.5 h-3.5 text-[#E85D2A]" />
              Upload Cookies File
              <input
                type="file"
                accept=".txt"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = () => setCookiesTxt(String(reader.result || ""));
                  reader.readAsText(file);
                }}
              />
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] text-[#8E939E] block">YouTube Cookies File Content (Optional)</label>
              <textarea
                value={cookiesTxt}
                onChange={(e) => setCookiesTxt(e.target.value)}
                rows={3}
                placeholder="Paste exported cookies.txt content here..."
                className="w-full px-3 py-2 rounded-lg bg-[#111214] border border-[#2A2E35] font-mono-tabular text-[11px] text-[#F2F0EB] focus:outline-none focus:border-[#E85D2A]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-[#8E939E] block">Alternate Video Mirror URL (Optional)</label>
              <input
                type="url"
                value={customMirrorUrl}
                onChange={(e) => setCustomMirrorUrl(e.target.value)}
                placeholder="https://alternate-video-mirror.example"
                className="w-full min-h-[42px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB] focus:outline-none focus:border-[#E85D2A]"
              />
              {url.trim() && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void runInspect()}
                  className="mt-2 min-h-[40px] px-4 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                  Re-Inspect &amp; Unlock Streams
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="p-4 rounded-xl bg-[#DC3E3E]/15 border border-[#DC3E3E]/40 text-xs text-[#F2F0EB] space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-[#DC3E3E] shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <div className="font-semibold">Downloader Error</div>
              <div className="text-[#F2F0EB]/90 leading-relaxed break-words">{error}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {isTauriRuntime() && (
              <button
                type="button"
                disabled={updatingDownloader}
                onClick={() => void handleUpdateDownloader()}
                className="min-h-[40px] px-3.5 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] disabled:opacity-50 text-[#111214] font-semibold inline-flex items-center gap-1.5"
              >
                {updatingDownloader ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                {updatingDownloader ? "Updating..." : "Update Downloader"}
              </button>
            )}
            {onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="min-h-[40px] px-3.5 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-[#F2F0EB] font-semibold inline-flex items-center gap-1.5"
              >
                <Settings className="w-3.5 h-3.5 text-[#E85D2A]" />
                Companion Server Settings
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowYoutubeAuth(true)}
              className="min-h-[40px] px-3 rounded-lg border border-[#2A2E35] bg-[#181A1E] text-[#8E939E] hover:text-[#F2F0EB] font-medium inline-flex items-center gap-1.5"
            >
              <KeyRound className="w-3.5 h-3.5 text-[#E85D2A]" />
              Cookies / Mirror
            </button>
          </div>
        </div>
      )}

      {nativeSavedPath && (
        <div className="p-3.5 rounded-lg bg-[#2E9E66]/15 border border-[#2E9E66]/40 text-xs text-[#F2F0EB] flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-[#2E9E66] shrink-0 mt-0.5" />
          <div className="space-y-0.5 min-w-0">
            <div className="font-semibold text-[#2E9E66]">Verified Universal File Saved Locally</div>
            <div className="font-mono-tabular text-[#F2F0EB]/90 break-all">{nativeSavedPath}</div>
          </div>
        </div>
      )}

      {/* Staged Extraction, Encoding & Integrity Verification Progress */}
      {activeJob && (
        <div className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {activeJob.status === "ready" ? (
                <ShieldCheck className="w-4 h-4 text-[#2E9E66] shrink-0" />
              ) : activeJob.status === "error" ? (
                <AlertTriangle className="w-4 h-4 text-[#DC3E3E] shrink-0" />
              ) : (
                <Loader2 className="w-4 h-4 text-[#E85D2A] animate-spin shrink-0" />
              )}
              <span className="text-xs font-semibold uppercase tracking-wider text-[#F2F0EB]">
                {activeJob.status === "ready"
                  ? "Verified & Ready"
                  : activeJob.status === "error"
                    ? "Verification Failed"
                    : activeJob.status}
              </span>
              <span className="text-xs text-[#8E939E] truncate">{activeJob.stageMessage}</span>
            </div>
            <span className="text-xs font-mono-tabular font-semibold text-[#F2F0EB]">
              {activeJob.progressPct}%
            </span>
          </div>

          <div className="w-full h-2 rounded-sm bg-[#111214] border border-[#2A2E35] overflow-hidden">
            <div
              className={`h-full w-full origin-left transition-transform duration-300 ease-out ${
                activeJob.status === "ready"
                  ? "bg-[#2E9E66]"
                  : activeJob.status === "error"
                    ? "bg-[#DC3E3E]"
                    : "bg-[#E85D2A]"
              }`}
              style={{ transform: `scaleX(${Math.max(0.04, Math.min(1, activeJob.progressPct / 100))})` }}
            />
          </div>

          {activeJob.status === "ready" && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-xs text-[#8E939E] font-mono-tabular">
                {activeJob.codecSummary || "Universal Media"}
                {activeJob.fileSizeBytes ? ` · ${formatBytes(activeJob.fileSizeBytes)}` : ""}
              </div>
              <button
                type="button"
                onClick={() => triggerFileDownload(getMediaJobFileUrl(activeJob.id, false), activeJob.fileName)}
                className="min-h-[38px] px-3.5 rounded-lg bg-[#2E9E66] hover:bg-[#268455] text-[#111214] text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Re-save Verified File
              </button>
            </div>
          )}
        </div>
      )}

      {/* Inspected Media Preview & Stream Picker */}
      {info && (
        <div className="rounded-xl border border-[#2A2E35] bg-[#181A1E] overflow-hidden">
          <div className="p-5 border-b border-[#2A2E35] flex flex-col sm:flex-row gap-4 items-start justify-between">
            <div className="flex flex-col sm:flex-row gap-4 items-start min-w-0 flex-1">
              {info.thumbnailUrl ? (
                <img
                  src={info.thumbnailUrl}
                  alt={info.title}
                  referrerPolicy="no-referrer"
                  className="w-full sm:w-44 aspect-video object-cover rounded-lg border border-[#2A2E35] shrink-0"
                />
              ) : (
                <div className="w-full sm:w-44 aspect-video rounded-lg border border-[#2A2E35] bg-[#111214] flex items-center justify-center text-[#E85D2A] shrink-0">
                  <Film className="w-8 h-8" />
                </div>
              )}
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#8E939E]">
                  <span className="font-semibold text-[#E85D2A] uppercase">{info.platform}</span>
                  <span aria-hidden="true">·</span>
                  <span>{info.sourceHost}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular text-[#F2F0EB]">
                    {info.engine === "yt-dlp"
                      ? "Direct Media"
                      : info.engine === "piped" || info.engine === "invidious"
                        ? "Cloud Mirror"
                        : "Universal MP4"}
                  </span>
                  {info.author && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>@{info.author}</span>
                    </>
                  )}
                  {info.durationSec ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{Math.round(info.durationSec)}s</span>
                    </>
                  ) : null}
                </div>
                <h2 className="font-display text-lg font-semibold text-[#F2F0EB] break-words">{info.title}</h2>
                {info.note && <p className="text-xs text-[#8E939E] leading-relaxed">{info.note}</p>}
              </div>
            </div>

            {firstVideoStream && (
              <button
                type="button"
                disabled={handoffLoading || downloadingIdx !== null}
                onClick={() => void handleSendToEditor(firstVideoStream, firstVideoIdx)}
                className="min-h-[44px] px-3.5 rounded-lg bg-[#202328] hover:bg-[#2A2E35] disabled:opacity-50 border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                {handoffLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E85D2A]" />
                ) : (
                  <Clapperboard className="w-3.5 h-3.5 text-[#E85D2A]" />
                )}
                Open in Video Studio
              </button>
            )}
          </div>

          {/* Live Inline Stream Preview Player */}
          {activePreviewStream && (
            <div className="p-4 bg-[#111214] border-b border-[#2A2E35] flex flex-col items-center gap-2">
              {activePreviewStream.isImage ? (
                <img
                  src={previewSourceUrl}
                  alt={info.title}
                  referrerPolicy="no-referrer"
                  className="max-h-[340px] rounded-lg border border-[#2A2E35] object-contain"
                />
              ) : activePreviewStream.isAudioOnly ? (
                <audio key={previewSourceUrl} controls src={previewSourceUrl} className="w-full max-w-md" />
              ) : (
                <video
                  key={previewSourceUrl}
                  src={previewSourceUrl}
                  poster={info.thumbnailUrl || undefined}
                  controls
                  playsInline
                  className="max-h-[340px] w-full max-w-2xl rounded-lg border border-[#2A2E35] bg-black"
                />
              )}
              <div className="text-[11px] text-[#8E939E] font-mono-tabular flex flex-wrap items-center justify-center gap-2">
                <span>
                  {activeVerifiedJob?.status === "ready"
                    ? `Verified Playback: ${activeVerifiedJob.codecSummary}`
                    : `Previewing: ${activePreviewStream.label}`}
                </span>
              </div>
            </div>
          )}

          {/* YouTube Bot-Block Notice Banner */}
          {info.blockedReason && (
            <div className="px-5 py-3.5 bg-[#E85D2A]/10 border-b border-[#2A2E35] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs text-[#F2F0EB] max-w-2xl">
                <AlertTriangle className="w-4 h-4 text-[#E85D2A] shrink-0 mt-0.5" />
                <span>{info.blockedReason}</span>
              </div>
              <button
                type="button"
                onClick={() => setShowYoutubeAuth(true)}
                className="min-h-[38px] px-3.5 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] text-xs font-semibold whitespace-nowrap shrink-0"
              >
                Unlock with Cookies / Mirror
              </button>
            </div>
          )}

          {/* Available Download Streams */}
          <div className="divide-y divide-[#2A2E35]">
            {info.streams.length === 0 ? (
              <div className="p-5 text-xs text-[#8E939E] leading-relaxed">
                No public downloadable streams were found for this link. If the post is private or restricted, unlock
                access above or open it from the installed Desktop App.
              </div>
            ) : (
              info.streams.map((st, idx) => {
                const Icon = st.isImage ? ImageIcon : st.isAudioOnly ? Music : Film;
                const verifiedForRow = verifiedJobsByIdx[idx];
                const isBusy = downloadingIdx === idx;
                return (
                  <div key={idx} className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-lg bg-[#111214] border border-[#2A2E35] flex items-center justify-center text-[#E85D2A] shrink-0">
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#F2F0EB] truncate">{st.label}</div>
                        <div className="text-xs text-[#8E939E] font-mono-tabular flex flex-wrap items-center gap-1.5">
                          <span>
                            {st.format} · {st.quality}
                          </span>
                          {verifiedForRow?.fileSizeBytes ? (
                            <span className="text-[#2E9E66]">
                              · Verified {formatBytes(verifiedForRow.fileSizeBytes)}
                            </span>
                          ) : st.sizeBytes ? (
                            <span>· {formatBytes(st.sizeBytes)}</span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPreviewIdx(idx)}
                        className={`min-h-[44px] px-3 rounded-lg border text-xs font-medium transition-colors ${
                          previewIdx === idx
                            ? "border-[#E85D2A] text-[#E85D2A] bg-[#E85D2A]/10"
                            : "border-[#2A2E35] text-[#8E939E] hover:text-[#F2F0EB]"
                        }`}
                      >
                        Preview
                      </button>
                      <a
                        href={st.downloadUrl}
                        target="_blank"
                        rel="noreferrer"
                        aria-label="Open direct stream source"
                        className="min-h-[44px] min-w-[44px] rounded-lg border border-[#2A2E35] text-[#8E939E] hover:text-[#F2F0EB] inline-flex items-center justify-center"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      <button
                        type="button"
                        disabled={downloadingIdx !== null || handoffLoading}
                        onClick={() => void handleDownloadStream(idx)}
                        className="min-h-[44px] px-4 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] disabled:opacity-50 text-[#111214] text-xs font-semibold flex items-center gap-1.5"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        {isBusy ? "Processing..." : `Download ${st.format}`}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
