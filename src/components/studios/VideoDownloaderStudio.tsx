import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Circle,
  Clapperboard,
  Download,
  ExternalLink,
  Film,
  FolderCheck,
  Image as ImageIcon,
  KeyRound,
  Link2,
  Loader2,
  Music,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Upload,
  X,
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
  upsertQueueTask,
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

type WizardStep = 1 | 2 | 3;
type DownloadStageKey = "extract" | "download" | "merge" | "save";

const URL_PLACEHOLDER = "Tempel tautan YouTube, TikTok, Instagram, Facebook, atau Pinterest...";

const DOWNLOAD_STAGES: Array<{ key: DownloadStageKey; title: string; subtitle: string }> = [
  {
    key: "extract",
    title: "Mengambil Stream Media",
    subtitle: "Menghubungi platform & menyiapkan sumber terbaik",
  },
  {
    key: "download",
    title: "Mengunduh Video & Audio",
    subtitle: "Mengunduh data video berkualitas pilihan Anda",
  },
  {
    key: "merge",
    title: "Menggabungkan & Verifikasi",
    subtitle: "Memastikan format file kompatibel di semua perangkat",
  },
  {
    key: "save",
    title: "Menyimpan ke Galeri / Download",
    subtitle: "Menulis hasil akhir ke penyimpanan perangkat",
  },
];

function detectPlatformBadge(raw: string): {
  platform: SocialPlatform;
  label: string;
  identified: boolean;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { platform: "auto", label: "Deteksi Otomatis", identified: false };
  }
  const low = trimmed.toLowerCase();
  if (low.includes("youtube.com") || low.includes("youtu.be")) {
    return { platform: "youtube", label: "YouTube", identified: true };
  }
  if (low.includes("tiktok.com")) {
    return { platform: "tiktok", label: "TikTok", identified: true };
  }
  if (low.includes("instagram.com") || low.includes("instagr.am")) {
    return { platform: "instagram", label: "Instagram", identified: true };
  }
  if (low.includes("facebook.com") || low.includes("fb.watch") || low.includes("fb.com")) {
    return { platform: "facebook", label: "Facebook", identified: true };
  }
  if (low.includes("pinterest.") || low.includes("pin.it")) {
    return { platform: "pinterest", label: "Pinterest", identified: true };
  }
  if (low.includes("x.com/") || low.includes("twitter.com/")) {
    return { platform: "auto", label: "X / Twitter", identified: true };
  }
  if (low.includes("threads.net")) {
    return { platform: "auto", label: "Threads", identified: true };
  }
  if (low.includes("reddit.com") || low.includes("redd.it")) {
    return { platform: "auto", label: "Reddit", identified: true };
  }
  if (low.includes("vimeo.com")) {
    return { platform: "auto", label: "Vimeo", identified: true };
  }
  if (/\.(mp4|webm|mov|m4v|mp3|m4a|jpg|jpeg|png|webp)(\?|#|$)/i.test(low)) {
    return { platform: "direct", label: "Media Langsung", identified: true };
  }
  try {
    const parsed = new URL(trimmed.startsWith("http") ? trimmed : `https://${trimmed}`);
    const host = parsed.hostname.replace(/^www\./i, "");
    if (host.includes(".")) {
      return { platform: "auto", label: host, identified: true };
    }
  } catch {
    // partial URL while typing
  }
  return { platform: "auto", label: "Deteksi Otomatis", identified: false };
}

function inferStreamMode(stream: InspectedVideoStream): "video" | "audio" | "image" {
  if (stream.mode) return stream.mode;
  if (stream.isImage) return "image";
  if (stream.isAudioOnly) return "audio";
  return "video";
}

function stageIndexFromStatus(
  status: MediaDownloadJobStatus["status"],
  progressPct: number
): number {
  if (status === "ready") return 4;
  if (status === "verifying") return 2;
  if (status === "encoding") return progressPct >= 75 ? 2 : 1;
  if (status === "extracting") return 0;
  return 0;
}

export const VideoDownloaderStudio: React.FC<VideoDownloaderStudioProps> = ({
  onExportComplete,
  onSendToVideoStudio,
  onOpenSettings,
}) => {
  const [step, setStep] = useState<WizardStep>(1);
  const [url, setUrl] = useState("");
  const [pasteHint, setPasteHint] = useState<string | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [info, setInfo] = useState<InspectedVideoInfo | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number>(0);
  const [showInlinePlayer, setShowInlinePlayer] = useState(false);
  const [previewMediaError, setPreviewMediaError] = useState(false);
  const [thumbProxyAttempted, setThumbProxyAttempted] = useState(false);
  const [thumbLoadFailed, setThumbLoadFailed] = useState(false);

  const [downloading, setDownloading] = useState(false);
  const [activeStageIdx, setActiveStageIdx] = useState<number>(0);
  const [progressPct, setProgressPct] = useState<number>(0);
  const [stageMessage, setStageMessage] = useState<string>("Menyiapkan unduhan...");
  const [downloadFinished, setDownloadFinished] = useState(false);
  const [completedMeta, setCompletedMeta] = useState<{
    fileName: string;
    fileSizeBytes: number;
    destinationLabel: string;
    reSaveUrl?: string;
    codecSummary?: string;
  } | null>(null);

  const [activeJob, setActiveJob] = useState<MediaDownloadJobStatus | null>(null);
  const [verifiedJobsByIdx, setVerifiedJobsByIdx] = useState<Record<number, MediaDownloadJobStatus>>({});
  const [handoffLoading, setHandoffLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatingDownloader, setUpdatingDownloader] = useState(false);
  const [updateStatusNotice, setUpdateStatusNotice] = useState<string | null>(null);
  const [showYoutubeAuth, setShowYoutubeAuth] = useState(false);
  const [cookiesTxt, setCookiesTxt] = useState("");
  const [customMirrorUrl, setCustomMirrorUrl] = useState("");

  const pollTimerRef = useRef<number | null>(null);
  const nativeStageTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const urlInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (pollTimerRef.current !== null) window.clearTimeout(pollTimerRef.current);
      if (nativeStageTimerRef.current !== null) window.clearInterval(nativeStageTimerRef.current);
    };
  }, []);

  const stopTimers = () => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (nativeStageTimerRef.current !== null) {
      window.clearInterval(nativeStageTimerRef.current);
      nativeStageTimerRef.current = null;
    }
  };

  const detectedBadge = detectPlatformBadge(url);

  const handleResetForNewLink = () => {
    stopTimers();
    setUrl("");
    setInfo(null);
    setError(null);
    setPasteHint(null);
    setDownloadFinished(false);
    setCompletedMeta(null);
    setActiveJob(null);
    setVerifiedJobsByIdx({});
    setStep(1);
    window.setTimeout(() => {
      urlInputRef.current?.focus();
    }, 60);
  };

  const runInspect = async (overrideUrl?: string) => {
    const targetUrl = (overrideUrl ?? url).trim();
    if (!targetUrl) {
      setError("Tempel atau masukkan tautan video terlebih dahulu.");
      return;
    }
    stopTimers();
    setInspecting(true);
    setError(null);
    setPasteHint(null);
    setInfo(null);
    setActiveJob(null);
    setVerifiedJobsByIdx({});
    setDownloadFinished(false);
    setCompletedMeta(null);
    setSelectedIdx(0);
    setShowInlinePlayer(false);
    setPreviewMediaError(false);
    setThumbProxyAttempted(false);
    setThumbLoadFailed(false);

    try {
      const targetBadge = detectPlatformBadge(targetUrl);
      const data = await inspectMediaUrl(targetUrl, targetBadge.platform, {
        cookiesTxt: cookiesTxt.trim() || undefined,
        customMirrorUrl: customMirrorUrl.trim() || undefined,
      });
      if (!mountedRef.current) return;
      setInfo(data);
      if (data.blockedReason) {
        setShowYoutubeAuth(true);
      }
      setStep(2);
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : "Gagal memeriksa tautan media.");
      }
    } finally {
      if (mountedRef.current) {
        setInspecting(false);
      }
    }
  };

  const handleInspectSubmit = async (e: React.FormEvent) => {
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
            ? `Downloader diperbarui${res.version ? ` (${res.version})` : ""}. Silakan cek ulang tautan Anda.`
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
    idx: number,
    queueTaskId: string
  ): Promise<MediaDownloadJobStatus> => {
    stopTimers();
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
      setProgressPct(initialJob.progressPct);
      setStageMessage(initialJob.stageMessage);
      setActiveStageIdx(stageIndexFromStatus(initialJob.status, initialJob.progressPct));
    }

    upsertQueueTask({
      id: queueTaskId,
      toolId: "video-downloader",
      toolName: "Video Downloader",
      title: info?.title || "Media Social",
      stageLabel: initialJob.stageMessage,
      progressPct: initialJob.progressPct,
      status: "running",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    return new Promise<MediaDownloadJobStatus>((resolve, reject) => {
      const poll = async () => {
        try {
          const latest = await getMediaJobStatus(initialJob.id);
          if (!mountedRef.current) return;
          setActiveJob(latest);
          setProgressPct(latest.progressPct);
          setStageMessage(latest.stageMessage);
          setActiveStageIdx(stageIndexFromStatus(latest.status, latest.progressPct));

          upsertQueueTask({
            id: queueTaskId,
            toolId: "video-downloader",
            toolName: "Video Downloader",
            title: info?.title || latest.fileName,
            stageLabel: latest.stageMessage,
            progressPct: latest.progressPct,
            status: latest.status === "ready" ? "done" : latest.status === "error" ? "error" : "running",
            errorMessage: latest.errorMessage,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });

          if (latest.status === "ready") {
            setVerifiedJobsByIdx((prev) => ({ ...prev, [idx]: latest }));
            resolve(latest);
            return;
          }
          if (latest.status === "error") {
            reject(new Error(latest.errorMessage || "Pemrosesan dan verifikasi media gagal."));
            return;
          }
          pollTimerRef.current = window.setTimeout(() => void poll(), 500);
        } catch (err) {
          reject(err instanceof Error ? err : new Error("Gagal memantau progres unduhan."));
        }
      };

      pollTimerRef.current = window.setTimeout(() => void poll(), 450);
    });
  };

  const handleDownloadStream = async (idx: number) => {
    if (!info) return;
    const stream = info.streams[idx];
    if (!stream) return;

    stopTimers();
    setSelectedIdx(idx);
    setStep(3);
    setDownloading(true);
    setDownloadFinished(false);
    setCompletedMeta(null);
    setError(null);
    setActiveStageIdx(0);
    setProgressPct(12);
    setStageMessage("Menghubungi platform & menyiapkan stream...");

    const queueTaskId = `dl-${Date.now()}`;
    const mode = inferStreamMode(stream);
    const safeName = makeSafeFilename(stream);

    upsertQueueTask({
      id: queueTaskId,
      toolId: "video-downloader",
      toolName: "Video Downloader",
      title: info.title || safeName,
      stageLabel: "Mengambil stream media...",
      progressPct: 12,
      status: "running",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    try {
      // Path 1: Native Android Kotlin plugin or Desktop yt-dlp
      if (isTauriRuntime() && mode !== "image") {
        const rt = await getRuntimeInfo();
        if (rt.hasYtdlp) {
          let simPct = 16;
          nativeStageTimerRef.current = window.setInterval(() => {
            if (!mountedRef.current) return;
            simPct = Math.min(88, simPct + (simPct < 55 ? 7 : 3));
            const nextStage = simPct < 28 ? 0 : simPct < 72 ? 1 : 2;
            const nextMsg =
              nextStage === 0
                ? "Mengambil informasi stream..."
                : nextStage === 1
                  ? `Mengunduh ${stream.quality} ke perangkat...`
                  : "Menggabungkan video & audio ke MP4 universal...";
            setProgressPct(simPct);
            setActiveStageIdx(nextStage);
            setStageMessage(nextMsg);
            upsertQueueTask({
              id: queueTaskId,
              toolId: "video-downloader",
              toolName: "Video Downloader",
              title: info.title || safeName,
              stageLabel: nextMsg,
              progressPct: simPct,
              status: "running",
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });
          }, 900);

          let nativeErrMsg: string | null = null;
          try {
            const saved = await downloadMediaNativePlugin({
              url: url.trim(),
              mode,
              maxHeight: stream.maxHeight,
              title: info.title,
              cookiesTxt: cookiesTxt.trim() || undefined,
            });
            stopTimers();
            if (!mountedRef.current) return;

            const destLabel = saved.savedToGallery
              ? mode === "audio"
                ? "Musik (Music/AtelierFrame)"
                : "Galeri (Movies/AtelierFrame)"
              : saved.filePath;

            setActiveStageIdx(4);
            setProgressPct(100);
            setStageMessage(`Selesai! Tersimpan ke ${destLabel}`);
            setDownloadFinished(true);
            setCompletedMeta({
              fileName: saved.fileName || safeName,
              fileSizeBytes: saved.fileSizeBytes || stream.sizeBytes || 0,
              destinationLabel: destLabel,
              codecSummary: mode === "audio" ? "MP3 192kbps" : "Universal H.264 / AAC MP4",
            });

            upsertQueueTask({
              id: queueTaskId,
              toolId: "video-downloader",
              toolName: "Video Downloader",
              title: saved.fileName || info.title,
              stageLabel: `Tersimpan ke ${destLabel}`,
              progressPct: 100,
              status: "done",
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });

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
            stopTimers();
            nativeErrMsg =
              nativeErr instanceof Error ? nativeErr.message : "Pengunduh perangkat gagal memproses tautan.";
          }

          if (!hasCompanionServerConfigured()) {
            throw new Error(
              `${nativeErrMsg} — Ketuk 'Update Downloader' atau atur Companion Server URL di Settings.`
            );
          }
        }
      }

      // Path 2: Standalone APK image cover or direct stream URL saved via native MediaStore
      if (isStandaloneApkWithoutServer()) {
        setActiveStageIdx(3);
        setProgressPct(85);
        setStageMessage("Menyimpan berkas ke Galeri / Download perangkat...");
        const outcome = await triggerFileDownload(stream.downloadUrl, safeName);
        if (!mountedRef.current) return;
        if (!outcome.ok) {
          throw new Error("Gagal menyimpan berkas langsung ke perangkat.");
        }
        setActiveStageIdx(4);
        setProgressPct(100);
        setStageMessage(`Selesai! Tersimpan ke ${outcome.destinationLabel}`);
        setDownloadFinished(true);
        setCompletedMeta({
          fileName: safeName,
          fileSizeBytes: stream.sizeBytes || 0,
          destinationLabel: outcome.destinationLabel,
          reSaveUrl: stream.downloadUrl,
        });
        upsertQueueTask({
          id: queueTaskId,
          toolId: "video-downloader",
          toolName: "Video Downloader",
          title: safeName,
          stageLabel: `Tersimpan ke ${outcome.destinationLabel}`,
          progressPct: 100,
          status: "done",
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        onExportComplete({
          id: `job-${Date.now()}`,
          toolId: "video-downloader",
          toolName: `${info.platform.toUpperCase()} Downloader`,
          fileName: safeName,
          mimeType: stream.mimeType,
          originalBytes: stream.sizeBytes || 0,
          outputBytes: stream.sizeBytes || 0,
          dataUrl: "",
          createdAt: Date.now(),
        });
        return;
      }

      // Path 3: Server / Companion Server verified pipeline
      const existingReady = verifiedJobsByIdx[idx];
      const finalJob =
        existingReady && existingReady.status === "ready"
          ? existingReady
          : await runVerifiedJob(stream, idx, queueTaskId);

      if (!mountedRef.current) return;

      setActiveStageIdx(3);
      setProgressPct(95);
      setStageMessage("Menyimpan berkas terverifikasi ke perangkat...");
      const fileUrl = getMediaJobFileUrl(finalJob.id, false);
      const outcome = await triggerFileDownload(fileUrl, finalJob.fileName);

      if (!mountedRef.current) return;
      setActiveStageIdx(4);
      setProgressPct(100);
      setStageMessage(`Selesai! Tersimpan ke ${outcome.destinationLabel || "Perangkat"}`);
      setDownloadFinished(true);
      setCompletedMeta({
        fileName: finalJob.fileName,
        fileSizeBytes: finalJob.fileSizeBytes || 0,
        destinationLabel: outcome.destinationLabel || "Perangkat",
        reSaveUrl: fileUrl,
        codecSummary: finalJob.codecSummary,
      });

      upsertQueueTask({
        id: queueTaskId,
        toolId: "video-downloader",
        toolName: "Video Downloader",
        title: finalJob.fileName,
        stageLabel: `Tersimpan ke ${outcome.destinationLabel || "Perangkat"}`,
        progressPct: 100,
        status: "done",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });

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
      stopTimers();
      const msg = err instanceof Error ? err.message : "Download gagal.";
      if (mountedRef.current) {
        setError(msg);
        setStageMessage("Proses terhenti karena kesalahan.");
      }
      upsertQueueTask({
        id: queueTaskId,
        toolId: "video-downloader",
        toolName: "Video Downloader",
        title: info.title || safeName,
        stageLabel: "Download gagal",
        progressPct,
        status: "error",
        errorMessage: msg,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    } finally {
      if (mountedRef.current) {
        setDownloading(false);
      }
    }
  };

  const handleSendToEditor = async (stream: InspectedVideoStream, idx: number) => {
    setHandoffLoading(true);
    setError(null);
    const queueTaskId = `handoff-${Date.now()}`;
    try {
      const existing = verifiedJobsByIdx[idx];
      const readyJob =
        existing && existing.status === "ready" ? existing : await runVerifiedJob(stream, idx, queueTaskId);

      const previewUrl = getMediaJobFileUrl(readyJob.id, true);
      const res = await fetch(previewUrl);
      if (!res.ok) throw new Error("Gagal memuat MP4 ke Video Studio.");
      const blob = await res.blob();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Gagal membaca data video."));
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
        setError(err instanceof Error ? err.message : "Gagal membuka video di Video Studio.");
      }
    } finally {
      if (mountedRef.current) {
        setHandoffLoading(false);
      }
    }
  };

  const selectedStream = info?.streams[selectedIdx] || info?.streams[0];
  const activeVerifiedJob = verifiedJobsByIdx[selectedIdx];
  const firstVideoIdx = info?.streams.findIndex((s) => !s.isAudioOnly && !s.isImage) ?? -1;
  const firstVideoStream = firstVideoIdx >= 0 ? info?.streams[firstVideoIdx] : undefined;

  const previewSourceUrl = selectedStream
    ? activeVerifiedJob?.status === "ready"
      ? getMediaJobFileUrl(activeVerifiedJob.id, true)
      : getMediaProxyUrl(selectedStream, makeSafeFilename(selectedStream), true)
    : "";

  const resolvedThumbnailUrl =
    !info?.thumbnailUrl || thumbLoadFailed
      ? null
      : thumbProxyAttempted && !isStandaloneApkWithoutServer()
        ? getMediaProxyUrl(
            {
              label: "Cover Thumbnail",
              format: "JPG",
              quality: "Cover",
              sizeBytes: null,
              downloadUrl: info.thumbnailUrl,
              mimeType: "image/jpeg",
              isImage: true,
            },
            "thumbnail.jpg",
            true
          )
        : info.thumbnailUrl;

  const isTikTokStandalonePreDownload =
    info?.platform === "tiktok" && isStandaloneApkWithoutServer() && !activeVerifiedJob;
  const useThumbnailFallback = previewMediaError || isTikTokStandalonePreDownload;

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-4xl w-full mx-auto space-y-5 pb-8">
      {/* Header */}
      <div className="border-b border-[#2A2E35] pb-4 space-y-1">
        <h1 className="font-display text-2xl font-bold text-[#F2F0EB]">Pengunduh Video Sosial</h1>
        <p className="text-sm text-[#8E939E]">
          Unduh video, audio, dan sampul dari YouTube, TikTok, Instagram, Facebook, dan Pinterest dalam 3 langkah mudah.
        </p>
      </div>

      {/* 3-Step Guided Wizard Bar */}
      <nav aria-label="Tahapan unduh video" className="grid grid-cols-3 gap-2">
        {(
          [
            { id: 1 as WizardStep, title: "Tempel Link", sub: "Pilih & cek URL" },
            { id: 2 as WizardStep, title: "Pilih Kualitas", sub: "Pratinjau video" },
            { id: 3 as WizardStep, title: "Progres & Hasil", sub: "Simpan ke HP" },
          ] as const
        ).map((s) => {
          const isCurrent = step === s.id;
          const isDone = step > s.id || (s.id === 3 && downloadFinished);
          const canJump =
            s.id === 1 || (s.id === 2 && Boolean(info)) || (s.id === 3 && (downloading || downloadFinished || Boolean(completedMeta)));
          return (
            <button
              key={s.id}
              type="button"
              disabled={!canJump}
              onClick={() => {
                if (!canJump) return;
                setStep(s.id);
              }}
              className={`p-2.5 sm:p-3 rounded-xl border text-left transition-all flex items-center gap-2.5 ${
                isCurrent
                  ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                  : isDone
                    ? "border-[#2E9E66]/50 bg-[#2E9E66]/10 text-[#F2F0EB]"
                    : "border-[#2A2E35] bg-[#181A1E] text-[#8E939E] opacity-70"
              }`}
            >
              <span
                className={`w-6 h-6 rounded-full text-xs font-mono-tabular font-bold flex items-center justify-center shrink-0 ${
                  isDone
                    ? "bg-[#2E9E66] text-[#111214]"
                    : isCurrent
                      ? "bg-[#E85D2A] text-[#111214]"
                      : "bg-[#202328] text-[#8E939E]"
                }`}
              >
                {isDone ? <Check className="w-3.5 h-3.5" /> : s.id}
              </span>
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">{s.title}</div>
                <div className="hidden sm:block text-[11px] text-[#8E939E] truncate">{s.sub}</div>
              </div>
            </button>
          );
        })}
      </nav>

      {/* Global / Active Error Card */}
      {error && (
        <div className="p-4 rounded-xl bg-[#DC3E3E]/15 border border-[#DC3E3E]/40 text-xs text-[#F2F0EB] space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-[#DC3E3E] shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <div className="font-semibold">Gagal Mengunduh</div>
              <div className="text-[#F2F0EB]/90 leading-relaxed break-words">{error}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {isTauriRuntime() && (
              <button
                type="button"
                disabled={updatingDownloader}
                onClick={() => void handleUpdateDownloader()}
                className="min-h-[44px] px-3.5 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] disabled:opacity-50 text-[#111214] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                {updatingDownloader ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                {updatingDownloader ? "Memperbarui..." : "Perbarui Pengunduh"}
              </button>
            )}
            {onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="min-h-[44px] px-3.5 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-[#F2F0EB] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Settings className="w-3.5 h-3.5 text-[#E85D2A]" />
                Pengaturan Server
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowYoutubeAuth(true)}
              className="min-h-[44px] px-3 rounded-lg border border-[#2A2E35] bg-[#181A1E] text-[#8E939E] hover:text-[#F2F0EB] font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <KeyRound className="w-3.5 h-3.5 text-[#E85D2A]" />
              Cookies / Mirror
            </button>
          </div>
        </div>
      )}

      {updateStatusNotice && (
        <div className="p-3 rounded-lg bg-[#181A1E] border border-[#2A2E35] text-xs text-[#F2F0EB] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#2E9E66] shrink-0" />
          <span>{updateStatusNotice}</span>
        </div>
      )}

      {/* STEP 1: PASTE & REPLACE LINK */}
      {step === 1 && (
        <div className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-4 sm:p-6 space-y-5">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-semibold text-[#F2F0EB]">Langkah 1 · Tempel Tautan Video</h2>
            <p className="text-xs text-[#8E939E]">
              Tempel tautan video di kolom di bawah, maka sistem akan otomatis mendeteksi link tautan yang Anda taruh.
            </p>
          </div>

          {/* Auto-Detected Platform Card */}
          <div className="flex items-center">
            <div
              className={`inline-flex items-center gap-2 min-h-[40px] px-3 rounded-lg border text-xs font-semibold transition-colors ${
                detectedBadge.identified
                  ? "border-[#E85D2A]/60 bg-[#E85D2A]/12 text-[#F2F0EB]"
                  : "border-[#2A2E35] bg-[#111214] text-[#8E939E]"
              }`}
            >
              <Link2
                className={`w-3.5 h-3.5 shrink-0 ${
                  detectedBadge.identified ? "text-[#E85D2A]" : "text-[#8E939E]"
                }`}
              />
              <span>{detectedBadge.label}</span>
            </div>
          </div>

          {/* Touch-Friendly URL Input with Auto-Select + Inline Clear */}
          <form onSubmit={handleInspectSubmit} className="space-y-3">
            <div className="relative flex items-center">
              <input
                ref={urlInputRef}
                type="url"
                value={url}
                onFocus={(e) => {
                  if (e.currentTarget.value) {
                    e.currentTarget.select();
                  }
                }}
                onChange={(e) => {
                  setUrl(e.target.value);
                  setPasteHint(null);
                }}
                placeholder={URL_PLACEHOLDER}
                className="w-full min-h-[50px] pl-4 pr-11 rounded-xl bg-[#111214] border border-[#2A2E35] text-sm text-[#F2F0EB] placeholder-[#8E939E]/60 focus:outline-none focus:border-[#E85D2A]"
              />
              {url.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setUrl("");
                    setPasteHint(null);
                    urlInputRef.current?.focus();
                  }}
                  aria-label="Hapus tautan"
                  className="absolute right-1.5 min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center text-[#8E939E] hover:text-[#F2F0EB] hover:bg-[#202328]"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {pasteHint && <p className="text-xs text-[#2E9E66]">{pasteHint}</p>}

            <div>
              <button
                type="submit"
                disabled={inspecting || !url.trim()}
                className="w-full min-h-[46px] px-5 rounded-xl bg-[#E85D2A] hover:bg-[#D34E1E] disabled:opacity-50 text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
              >
                {inspecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                {inspecting ? "Memeriksa Tautan..." : "Cek & Pratinjau Video"}
              </button>
            </div>
          </form>

          {/* Secondary Helpers */}
          <div className="pt-2 border-t border-[#2A2E35] flex flex-wrap items-center justify-between gap-2 text-xs text-[#8E939E]">
            <div className="flex flex-wrap items-center gap-3">
              {isTauriRuntime() && (
                <button
                  type="button"
                  disabled={updatingDownloader}
                  onClick={() => void handleUpdateDownloader()}
                  className="text-[#F2F0EB] hover:text-[#E85D2A] inline-flex items-center gap-1.5 min-h-[40px] whitespace-nowrap"
                >
                  {updatingDownloader ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E85D2A]" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5 text-[#E85D2A]" />
                  )}
                  Perbarui Pengunduh
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowYoutubeAuth((v) => !v)}
                className="text-[#8E939E] hover:text-[#F2F0EB] inline-flex items-center gap-1 min-h-[40px] whitespace-nowrap"
              >
                <KeyRound className="w-3.5 h-3.5 text-[#E85D2A]" />
                {showYoutubeAuth ? "Sembunyikan Cookies" : "Cookies YouTube / Mirror"}
              </button>
            </div>

            <button
              type="button"
              onClick={() => setUrl("https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4")}
              className="text-[#E85D2A] hover:underline min-h-[40px] whitespace-nowrap"
            >
              Coba Stream MP4
            </button>
          </div>
        </div>
      )}

      {/* Optional YouTube Auth Card */}
      {showYoutubeAuth && (
        <div className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-[#F2F0EB]">Buka Tautan YouTube Terbatas (Opsional)</h3>
              <p className="text-[11px] text-[#8E939E]">
                Muat berkas cookies.txt atau masukkan URL mirror jika video meminta login.
              </p>
            </div>
            <label className="min-h-[40px] px-3 rounded-lg border border-[#2A2E35] bg-[#111214] hover:border-[#E85D2A] text-xs font-medium text-[#F2F0EB] inline-flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap">
              <Upload className="w-3.5 h-3.5 text-[#E85D2A]" />
              Unggah Cookies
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
            <textarea
              value={cookiesTxt}
              onChange={(e) => setCookiesTxt(e.target.value)}
              rows={3}
              placeholder="Tempel isi cookies.txt di sini..."
              className="w-full px-3 py-2 rounded-lg bg-[#111214] border border-[#2A2E35] font-mono-tabular text-[11px] text-[#F2F0EB] focus:outline-none focus:border-[#E85D2A]"
            />
            <div className="space-y-2">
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
                  disabled={inspecting}
                  onClick={() => void runInspect()}
                  className="min-h-[40px] px-4 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  {inspecting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                  Cek Ulang Stream
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* STEP 2: PREVIEW & SELECT QUALITY */}
      {step === 2 && info && (
        <div className="rounded-xl border border-[#2A2E35] bg-[#181A1E] overflow-hidden">
          {/* Step 2 Toolbar */}
          <div className="px-4 py-3 border-b border-[#2A2E35] bg-[#111214]/50 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="min-h-[38px] px-3 rounded-lg border border-[#2A2E35] bg-[#181A1E] text-xs font-medium text-[#F2F0EB] inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Ganti Tautan
            </button>
          </div>

          {/* Media Summary */}
          <div className="p-4 sm:p-5 border-b border-[#2A2E35] flex flex-col sm:flex-row gap-4 items-start justify-between">
            <div className="flex flex-col sm:flex-row gap-4 items-start min-w-0 flex-1">
              {resolvedThumbnailUrl ? (
                <img
                  src={resolvedThumbnailUrl}
                  alt={info.title}
                  referrerPolicy="no-referrer"
                  onError={() => {
                    if (!thumbProxyAttempted && !isStandaloneApkWithoutServer()) {
                      setThumbProxyAttempted(true);
                    } else {
                      setThumbLoadFailed(true);
                    }
                  }}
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
                <h2 className="font-display text-base sm:text-lg font-semibold text-[#F2F0EB] break-words">
                  {info.title}
                </h2>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {selectedStream && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowInlinePlayer((v) => {
                          const next = !v;
                          if (next) setPreviewMediaError(false);
                          return next;
                        });
                      }}
                      className="min-h-[36px] px-3 rounded-lg border border-[#2A2E35] bg-[#111214] text-xs font-medium text-[#F2F0EB]"
                    >
                      {showInlinePlayer
                        ? useThumbnailFallback && !selectedStream.isImage && !selectedStream.isAudioOnly
                          ? "Tutup Thumbnail"
                          : "Tutup Pratinjau Player"
                        : useThumbnailFallback && !selectedStream.isImage && !selectedStream.isAudioOnly
                          ? "Lihat Thumbnail Video"
                          : "Lihat Pratinjau Video"}
                    </button>
                  )}
                  {firstVideoStream && !isStandaloneApkWithoutServer() && (
                    <button
                      type="button"
                      disabled={handoffLoading || downloading}
                      onClick={() => void handleSendToEditor(firstVideoStream, firstVideoIdx)}
                      className="min-h-[36px] px-3 rounded-lg border border-[#2A2E35] bg-[#202328] text-xs font-medium text-[#F2F0EB] inline-flex items-center gap-1.5"
                    >
                      {handoffLoading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E85D2A]" />
                      ) : (
                        <Clapperboard className="w-3.5 h-3.5 text-[#E85D2A]" />
                      )}
                      Edit di Video Studio
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Optional Inline Preview Player (with automatic thumbnail fallback) */}
          {showInlinePlayer && selectedStream && (
            <div className="p-4 bg-[#111214] border-b border-[#2A2E35] flex flex-col items-center gap-2.5">
              {selectedStream.isImage ? (
                <img
                  src={previewSourceUrl}
                  alt={info.title}
                  referrerPolicy="no-referrer"
                  className="max-h-[300px] rounded-lg border border-[#2A2E35] object-contain"
                />
              ) : selectedStream.isAudioOnly ? (
                previewMediaError ? (
                  <p className="text-xs text-[#8E939E] py-3">
                    Pratinjau audio tidak dapat diputar langsung. Ketuk Download &amp; Simpan di bawah untuk mengunduh MP3.
                  </p>
                ) : (
                  <audio
                    key={previewSourceUrl}
                    controls
                    src={previewSourceUrl}
                    onError={() => setPreviewMediaError(true)}
                    className="w-full max-w-md"
                  />
                )
              ) : useThumbnailFallback ? (
                <div className="w-full max-w-md flex flex-col items-center gap-2.5 text-center">
                  {resolvedThumbnailUrl ? (
                    <img
                      src={resolvedThumbnailUrl}
                      alt={info.title}
                      referrerPolicy="no-referrer"
                      onError={() => {
                        if (!thumbProxyAttempted && !isStandaloneApkWithoutServer()) {
                          setThumbProxyAttempted(true);
                        } else {
                          setThumbLoadFailed(true);
                        }
                      }}
                      className="max-h-[300px] w-auto rounded-lg border border-[#2A2E35] object-contain"
                    />
                  ) : (
                    <div className="w-full aspect-video max-h-[240px] rounded-lg border border-[#2A2E35] bg-[#181A1E] flex flex-col items-center justify-center gap-2 text-[#8E939E]">
                      <Film className="w-8 h-8 text-[#E85D2A]" />
                      <span className="text-xs">Thumbnail tidak tersedia</span>
                    </div>
                  )}
                  <p className="text-[11px] text-[#8E939E]">
                    Pratinjau video tidak didukung oleh tautan ini — menampilkan thumbnail video. Ketuk{" "}
                    <span className="text-[#F2F0EB] font-medium">Download &amp; Simpan</span> untuk mengunduh video lengkap.
                  </p>
                </div>
              ) : (
                <video
                  key={previewSourceUrl}
                  src={previewSourceUrl}
                  poster={resolvedThumbnailUrl || undefined}
                  controls
                  playsInline
                  onError={() => setPreviewMediaError(true)}
                  className="max-h-[300px] w-full max-w-2xl rounded-lg border border-[#2A2E35] bg-black"
                />
              )}
            </div>
          )}

          {/* Quality Selection Cards */}
          <div className="p-4 sm:p-5 space-y-4">
            <div className="text-xs font-semibold text-[#F2F0EB]">Langkah 2 · Pilih Format &amp; Kualitas</div>
            {info.streams.length === 0 ? (
              <div className="p-4 rounded-xl bg-[#111214] border border-[#2A2E35] text-xs text-[#8E939E]">
                Tidak ada stream publik yang ditemukan. Jika postingan bersifat privat, buka akses via Cookies/Mirror di
                Langkah 1.
              </div>
            ) : (
              <div className="space-y-2">
                {info.streams.map((st, idx) => {
                  const Icon = st.isImage ? ImageIcon : st.isAudioOnly ? Music : Film;
                  const selected = selectedIdx === idx;
                  return (
                    <div
                      key={idx}
                      onClick={() => {
                        setSelectedIdx(idx);
                        setPreviewMediaError(false);
                      }}
                      className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 cursor-pointer transition-all ${
                        selected
                          ? "border-[#E85D2A] bg-[#E85D2A]/12"
                          : "border-[#2A2E35] bg-[#111214] hover:border-[#3D434E]"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-lg bg-[#181A1E] border border-[#2A2E35] flex items-center justify-center text-[#E85D2A] shrink-0">
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-[#F2F0EB] truncate">{st.label}</div>
                          <div className="text-xs text-[#8E939E] font-mono-tabular">
                            {st.format} · {st.quality}
                            {st.sizeBytes ? ` · ${formatBytes(st.sizeBytes)}` : ""}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <a
                          href={st.downloadUrl}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          aria-label="Buka sumber langsung"
                          className="hidden lg:inline-flex min-h-[38px] min-w-[38px] rounded-lg border border-[#2A2E35] text-[#8E939E] hover:text-[#F2F0EB] items-center justify-center"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                        <div
                          className={`w-5 h-5 rounded-full border flex items-center justify-center ${
                            selected ? "border-[#E85D2A] bg-[#E85D2A] text-[#111214]" : "border-[#3A404A]"
                          }`}
                        >
                          {selected && <Check className="w-3 h-3" />}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {selectedStream && (
              <button
                type="button"
                disabled={downloading}
                onClick={() => void handleDownloadStream(selectedIdx)}
                className="w-full min-h-[48px] px-5 rounded-xl bg-[#E85D2A] hover:bg-[#D34E1E] disabled:opacity-50 text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
              >
                <Download className="w-4 h-4" />
                Download &amp; Simpan ({selectedStream.format} · {selectedStream.quality})
              </button>
            )}
          </div>
        </div>
      )}

      {/* STEP 3: CLEAR MULTI-STAGE PROGRESS CARD & RESULT */}
      {step === 3 && (
        <div className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-4 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2A2E35] pb-3.5">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#E85D2A]">Langkah 3 · Proses &amp; Penyimpanan</div>
              <h2 className="font-display text-base sm:text-lg font-semibold text-[#F2F0EB] truncate">
                {info?.title || completedMeta?.fileName || "Mengunduh Media"}
              </h2>
            </div>
            <span className="font-mono-tabular text-lg font-bold text-[#F2F0EB]">{progressPct}%</span>
          </div>

          {/* Overall Progress Bar */}
          <div className="space-y-2">
            <div className="w-full h-2.5 rounded-full bg-[#111214] border border-[#2A2E35] overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  error ? "bg-[#DC3E3E]" : downloadFinished ? "bg-[#2E9E66]" : "bg-[#E85D2A]"
                }`}
                style={{ width: `${Math.max(4, Math.min(100, progressPct))}%` }}
              />
            </div>
            <div className="text-xs text-[#8E939E]">{stageMessage}</div>
          </div>

          {/* 4-Stage Guided Milestone Checklist */}
          <div className="space-y-2.5">
            {DOWNLOAD_STAGES.map((stg, idx) => {
              const isCompleted = downloadFinished || idx < activeStageIdx;
              const isActive = !downloadFinished && !error && idx === activeStageIdx;
              return (
                <div
                  key={stg.key}
                  className={`p-3 rounded-xl border flex items-start gap-3 transition-colors ${
                    isCompleted
                      ? "border-[#2E9E66]/40 bg-[#2E9E66]/10"
                      : isActive
                        ? "border-[#E85D2A]/50 bg-[#E85D2A]/10"
                        : "border-[#2A2E35] bg-[#111214]/60 opacity-65"
                  }`}
                >
                  <div className="mt-0.5 shrink-0">
                    {isCompleted ? (
                      <CheckCircle2 className="w-4 h-4 text-[#2E9E66]" />
                    ) : isActive ? (
                      <Loader2 className="w-4 h-4 text-[#E85D2A] animate-spin" />
                    ) : (
                      <Circle className="w-4 h-4 text-[#3A404A]" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#F2F0EB]">{stg.title}</div>
                    <div className="text-[11px] text-[#8E939E]">{stg.subtitle}</div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Completed Summary Card */}
          {downloadFinished && completedMeta && (
            <div className="p-4 rounded-xl border border-[#2E9E66]/50 bg-[#2E9E66]/12 space-y-3">
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="w-5 h-5 text-[#2E9E66] shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-1">
                  <div className="text-sm font-semibold text-[#2E9E66]">Unduhan Selesai &amp; Tersimpan!</div>
                  <div className="text-xs font-medium text-[#F2F0EB] break-all">{completedMeta.fileName}</div>
                  <div className="text-xs text-[#8E939E] flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 text-[#F2F0EB]/90">
                      <FolderCheck className="w-3.5 h-3.5 text-[#2E9E66]" />
                      {completedMeta.destinationLabel}
                    </span>
                    {completedMeta.fileSizeBytes > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular">{formatBytes(completedMeta.fileSizeBytes)}</span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="pt-1">
                <button
                  type="button"
                  onClick={handleResetForNewLink}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] text-xs font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <ArrowRight className="w-4 h-4" />
                  Unduh Video Lain
                </button>
              </div>

              {completedMeta.reSaveUrl && (
                <button
                  type="button"
                  onClick={() => void triggerFileDownload(completedMeta.reSaveUrl!, completedMeta.fileName)}
                  className="w-full min-h-[44px] px-3.5 rounded-lg border border-[#2E9E66]/40 text-xs font-medium text-[#F2F0EB] inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-[#2E9E66]" />
                  Simpan Ulang ke Perangkat
                </button>
              )}
            </div>
          )}

          {!downloadFinished && !downloading && (
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setStep(info ? 2 : 1)}
                className="min-h-[44px] px-4 rounded-lg border border-[#2A2E35] bg-[#202328] text-xs font-semibold text-[#F2F0EB] inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                {info ? "Kembali Pilih Kualitas" : "Kembali ke Tautan"}
              </button>
              {selectedStream && (
                <button
                  type="button"
                  onClick={() => void handleDownloadStream(selectedIdx)}
                  className="min-h-[44px] px-4 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Coba Lagi
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
