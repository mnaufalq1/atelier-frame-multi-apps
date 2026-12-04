import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Film,
  Loader2,
  Package,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Scissors,
  Send,
  Trash2,
  Video,
  Volume2,
  VolumeX,
  Wand2,
} from "lucide-react";
import { MediaDropPrompt } from "../MediaDropPrompt";
import {
  DecodedGifSequence,
  StickerFitMode,
  StickerStyleConfig,
  decodeAnimatedGif,
  drawStyledStickerFrame,
  exportAnimatedWaStickerWebp,
  exportSquareStickerVideoWithAudio,
} from "../../services/animatedStickerEngine";
import {
  matteWhiteBackdropToAlpha,
  renderBgEraserLocal,
  renderWaSticker,
  renderWaTrayIcon,
} from "../../services/imageEngine";
import {
  addWhatsAppStickerPack,
  formatBytes,
  requestAiImageEdit,
  triggerFileDownload,
} from "../../services/runtimeBridge";
import {
  clearPersistedStickerPack,
  loadPersistedStickerPack,
  removeStickerFromPersistedPack,
  savePersistedStickerPack,
} from "../../services/stickerPackStore";
import { EditorExitGuard, ExportJob, StickerItem, WorkspaceMedia } from "../../types/studio";

interface WaStickerStudioProps {
  media: WorkspaceMedia | null;
  onMediaChange: (m: WorkspaceMedia | null) => void;
  onExportComplete: (job: ExportJob) => void;
  registerExitGuard?: (guard: EditorExitGuard | null) => void;
  confirmIfDirty?: (action: () => void) => void;
}

type StickerSourceKind = "photo" | "gif" | "video";

function detectStickerSourceKind(media: WorkspaceMedia | null): StickerSourceKind {
  if (!media) return "photo";
  if (media.kind === "video" || media.mimeType.startsWith("video/")) return "video";
  if (media.mimeType.toLowerCase() === "image/gif" || /\.gif$/i.test(media.name)) return "gif";
  return "photo";
}

function formatSec(sec: number): string {
  const safe = Math.max(0, sec);
  return `${safe.toFixed(1)}d`;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Gagal membaca berkas stiker."));
    reader.readAsDataURL(blob);
  });
}

function validateWhatsAppPackRequirements(
  packItems: StickerItem[],
  packTitle: string
): { valid: boolean; message?: string } {
  const trimmed = packTitle.trim();
  if (!trimmed) {
    return {
      valid: false,
      message: "Nama paket stiker tidak boleh kosong. Silakan beri nama paket stiker Anda.",
    };
  }

  if (packItems.length === 0) {
    return {
      valid: false,
      message: "Belum ada stiker di dalam paket. Buat stiker lalu ketuk 'Tambah ke Paket' terlebih dahulu.",
    };
  }

  if (packItems.length < 3) {
    const sisa = 3 - packItems.length;
    return {
      valid: false,
      message: `Paket stiker WhatsApp memerlukan minimal 3 stiker agar bisa dipasang. Saat ini baru ada ${packItems.length} stiker. Silakan tambahkan ${sisa} stiker lagi ke paket.`,
    };
  }

  if (packItems.length > 30) {
    return {
      valid: false,
      message: `Paket stiker WhatsApp maksimal 30 stiker. Saat ini ada ${packItems.length} stiker. Hapus ${packItems.length - 30} stiker terlebih dahulu.`,
    };
  }

  for (let i = 0; i < packItems.length; i++) {
    const item = packItems[i];
    const maxAllowed = item.isAnimated ? 500_000 : 100_000;
    if (item.sizeBytes > maxAllowed) {
      return {
        valid: false,
        message: `Stiker nomor ${i + 1} (${item.name}) berukuran ${formatBytes(item.sizeBytes)}, melebihi batas resmi WhatsApp (${item.isAnimated ? "500 KB untuk animasi" : "100 KB untuk foto statis"}). Sesuaikan atau buat ulang stiker tersebut agar lolos syarat WhatsApp.`,
      };
    }
  }

  return { valid: true };
}

export const WaStickerStudio: React.FC<WaStickerStudioProps> = ({
  media,
  onMediaChange,
  onExportComplete,
  registerExitGuard,
  confirmIfDirty,
}) => {
  const sourceKind = detectStickerSourceKind(media);

  // Shared sticker styling controls
  const [autoCutout, setAutoCutout] = useState(true);
  const [fitMode, setFitMode] = useState<StickerFitMode>("contain");
  const [cornerRadius, setCornerRadius] = useState(28);
  const [strokeWidth, setStrokeWidth] = useState(14);
  const [strokeColor, setStrokeColor] = useState("#FFFFFF");
  const [topText, setTopText] = useState("");
  const [bottomText, setBottomText] = useState("");
  const [textColor, setTextColor] = useState("#F2F0EB");
  const [padding, setPadding] = useState(24);
  const [chatTheme, setChatTheme] = useState<"dark" | "light">("dark");

  // Motion & Audio controls (GIF / Video)
  const [sourceDuration, setSourceDuration] = useState(3);
  const [trimStartSec, setTrimStartSec] = useState(0);
  const [trimEndSec, setTrimEndSec] = useState(3);
  const [muteAudio, setMuteAudio] = useState(false);
  const [volume, setVolume] = useState(100);
  const [videoFormat, setVideoFormat] = useState<"mp4" | "webm">("mp4");
  const [isPlaying, setIsPlaying] = useState(true);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [previewSoundOn, setPreviewSoundOn] = useState(false);

  // Decoded GIF frames / Video playback element
  const [decodedGif, setDecodedGif] = useState<DecodedGifSequence | null>(null);
  const [decodingMedia, setDecodingMedia] = useState(false);

  // Static WebP & Rendered Animated output cache
  const [cutoutSource, setCutoutSource] = useState<string | null>(null);
  const [stickerPreviewUrl, setStickerPreviewUrl] = useState<string | null>(null);
  const [stickerBlob, setStickerBlob] = useState<Blob | null>(null);
  const [stickerBytes, setStickerBytes] = useState(0);
  const [animatedWebpInfo, setAnimatedWebpInfo] = useState<{
    url: string;
    blob: Blob;
    bytes: number;
    fps: number;
    withinLimit: boolean;
  } | null>(null);

  // Persistent Pack state loaded from IndexedDB
  const [pack, setPack] = useState<StickerItem[]>([]);
  const [packName, setPackName] = useState("Atelier Frame Stickers");
  const [packLoaded, setPackLoaded] = useState(false);

  // Export & Alert state
  const [aiLoading, setAiLoading] = useState(false);
  const [waLoading, setWaLoading] = useState(false);
  const [exportingMode, setExportingMode] = useState<"webp" | "video" | "both" | "pack" | null>(null);
  const [exportProgress, setExportProgress] = useState(0);
  const [waNotice, setWaNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  // Canvas & Video refs for live 60fps animated preview
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const chatCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const silhouetteScratchRef = useRef<HTMLCanvasElement | null>(null);

  const animatedStyle: StickerStyleConfig = useMemo(
    () => ({
      fitMode,
      cornerRadius: sourceKind === "photo" ? 0 : cornerRadius,
      strokeWidth,
      strokeColor,
      topText,
      bottomText,
      textColor,
      padding,
    }),
    [fitMode, sourceKind, cornerRadius, strokeWidth, strokeColor, topText, bottomText, textColor, padding]
  );

  // Load persistent sticker pack from IndexedDB on mount
  useEffect(() => {
    let cancelled = false;
    void loadPersistedStickerPack().then((persisted) => {
      if (cancelled) return;
      if (persisted.stickers.length > 0) {
        setPack(persisted.stickers);
      }
      if (persisted.packName) {
        setPackName(persisted.packName);
      }
      setPackLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Reset per-media state cleanly whenever a new file is loaded
  useEffect(() => {
    setCutoutSource(null);
    setDecodedGif(null);
    setAnimatedWebpInfo(null);
    setStickerPreviewUrl(null);
    setStickerBlob(null);
    setStickerBytes(0);
    setError(null);
    setWaNotice(null);
    setHasUnsavedChanges(false);
    setIsPlaying(true);
    setPreviewSoundOn(false);

    if (!media) {
      setSourceDuration(3);
      setTrimStartSec(0);
      setTrimEndSec(3);
      return;
    }

    const kind = detectStickerSourceKind(media);
    if (kind === "photo") {
      setPadding(32);
      setStrokeWidth(14);
    } else if (kind === "gif") {
      setPadding(16);
      setCornerRadius(24);
      setStrokeWidth(10);
    } else {
      const initialDur = Math.max(0.5, media.durationSec || 3);
      setSourceDuration(initialDur);
      setTrimStartSec(0);
      setTrimEndSec(Math.min(initialDur, 6));
      setPlayheadSec(0);
      setPadding(16);
      setCornerRadius(32);
      setStrokeWidth(12);
      setMuteAudio(false);
      setVolume(100);
    }
  }, [media]);

  // Clear cached animated WebP when parameters affecting animation change
  useEffect(() => {
    setAnimatedWebpInfo(null);
  }, [
    media?.id,
    trimStartSec,
    trimEndSec,
    fitMode,
    cornerRadius,
    strokeWidth,
    strokeColor,
    topText,
    bottomText,
    textColor,
    padding,
  ]);

  // Decode GIF frames once when a GIF is loaded
  useEffect(() => {
    if (!media || sourceKind !== "gif") return;
    let cancelled = false;
    setDecodingMedia(true);
    setError(null);

    void decodeAnimatedGif(media.dataUrl)
      .then((seq) => {
        if (cancelled) return;
        setDecodedGif(seq);
        setSourceDuration(seq.totalDurationSec);
        setTrimStartSec(0);
        setTrimEndSec(Math.min(seq.totalDurationSec, 8));
        setPlayheadSec(0);
        if (seq.hasTransparency) {
          setCornerRadius(0);
          setFitMode("contain");
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Gagal membaca frame GIF.");
        }
      })
      .finally(() => {
        if (!cancelled) setDecodingMedia(false);
      });

    return () => {
      cancelled = true;
    };
  }, [media, sourceKind]);

  // Static Photo live 512x512 WebP renderer
  useEffect(() => {
    if (!media || sourceKind !== "photo") return;
    let cancelled = false;

    const run = async () => {
      let baseSrc = cutoutSource || media.dataUrl;
      if (autoCutout && !cutoutSource) {
        const res = await renderBgEraserLocal({
          src: media.dataUrl,
          tolerance: 28,
          feather: 2,
          edgeContrast: 50,
          backdrop: "transparent",
        });
        baseSrc = res.cutoutPngDataUrl;
      }

      const st = await renderWaSticker({
        src: baseSrc,
        strokeWidth,
        strokeColor,
        topText,
        bottomText,
        textColor,
        padding,
      });

      if (!cancelled) {
        setStickerPreviewUrl(st.dataUrl);
        setStickerBlob(st.webpBlob);
        setStickerBytes(st.sizeBytes);
      }
    };

    const timer = setTimeout(() => {
      void run().catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Gagal membuat pratinjau stiker.");
      });
    }, 90);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [media, sourceKind, autoCutout, cutoutSource, strokeWidth, strokeColor, topText, bottomText, textColor, padding]);

  // Sync hidden video element volume / mute / playback for live video sticker preview
  useEffect(() => {
    const vid = videoElRef.current;
    if (!vid || sourceKind !== "video") return;
    vid.muted = muteAudio || !previewSoundOn || exportingMode !== null;
    vid.volume = Math.max(0, Math.min(1, volume / 100));
  }, [sourceKind, muteAudio, volume, previewSoundOn, exportingMode]);

  useEffect(() => {
    const vid = videoElRef.current;
    if (!vid || sourceKind !== "video") return;
    if (exportingMode !== null) {
      vid.pause();
      return;
    }
    if (isPlaying) {
      if (vid.currentTime < trimStartSec || vid.currentTime >= trimEndSec - 0.03) {
        vid.currentTime = trimStartSec;
      }
      void vid.play().catch(() => {
        vid.muted = true;
        setPreviewSoundOn(false);
        void vid.play().catch(() => {});
      });
    } else {
      vid.pause();
    }
  }, [sourceKind, isPlaying, trimStartSec, trimEndSec, exportingMode]);

  // Live 512x512 Canvas animation loop for GIF & Video
  useEffect(() => {
    if (!media || sourceKind === "photo") return;
    let rafId = 0;
    let lastTs = performance.now();
    let gifElapsed = Math.max(0, playheadSec - trimStartSec);

    if (!silhouetteScratchRef.current) {
      silhouetteScratchRef.current = document.createElement("canvas");
    }

    const paintToTargets = (
      source: CanvasImageSource,
      srcW: number,
      srcH: number,
      hasAlpha: boolean
    ) => {
      const mainCtx = mainCanvasRef.current?.getContext("2d");
      if (mainCtx) {
        drawStyledStickerFrame(mainCtx, source, srcW, srcH, animatedStyle, {
          hasSourceTransparency: hasAlpha,
          silhouetteScratch: silhouetteScratchRef.current ?? undefined,
        });
      }
      const chatCtx = chatCanvasRef.current?.getContext("2d");
      if (chatCtx && mainCanvasRef.current) {
        chatCtx.clearRect(0, 0, 512, 512);
        chatCtx.drawImage(mainCanvasRef.current, 0, 0, 512, 512);
      }
    };

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      if (sourceKind === "gif" && decodedGif && decodedGif.frames.length > 0) {
        const segDur = Math.max(0.2, trimEndSec - trimStartSec);
        if (isPlaying && exportingMode === null) {
          gifElapsed = (gifElapsed + dt) % segDur;
        }
        const targetSec = (trimStartSec + gifElapsed) % Math.max(0.1, decodedGif.totalDurationSec);
        let chosen = decodedGif.frames[0];
        for (const f of decodedGif.frames) {
          if (f.startSec <= targetSec) chosen = f;
          else break;
        }
        paintToTargets(chosen.canvas, decodedGif.width, decodedGif.height, decodedGif.hasTransparency);
        if (isPlaying) {
          setPlayheadSec(trimStartSec + gifElapsed);
        }
      } else if (sourceKind === "video" && videoElRef.current) {
        const vid = videoElRef.current;
        if (vid.readyState >= 2) {
          if (vid.currentTime >= trimEndSec - 0.02 || vid.currentTime < trimStartSec - 0.05) {
            vid.currentTime = trimStartSec;
          }
          paintToTargets(
            vid,
            vid.videoWidth || 512,
            vid.videoHeight || 512,
            false
          );
          setPlayheadSec(Math.max(trimStartSec, Math.min(trimEndSec, vid.currentTime)));
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    media,
    sourceKind,
    decodedGif,
    animatedStyle,
    trimStartSec,
    trimEndSec,
    isPlaying,
    exportingMode,
  ]);

  const ensureAnimatedWebpBuilt = useCallback(async () => {
    if (!media || sourceKind === "photo") return null;
    if (animatedWebpInfo) return animatedWebpInfo;

    const webpEnd = Math.min(trimEndSec, trimStartSec + 8);
    const res = await exportAnimatedWaStickerWebp({
      sourceKind: sourceKind === "gif" ? "gif" : "video",
      srcDataUrl: media.dataUrl,
      trimStartSec,
      trimEndSec: Math.max(trimStartSec + 0.25, webpEnd),
      style: animatedStyle,
      decodedGif,
      onProgress: (p) => setExportProgress(p),
    });
    const info = {
      url: res.dataUrl,
      blob: res.blob,
      bytes: res.sizeBytes,
      fps: res.fps,
      withinLimit: res.compressedWithinLimit,
    };
    setAnimatedWebpInfo(info);
    return info;
  }, [media, sourceKind, animatedWebpInfo, trimStartSec, trimEndSec, animatedStyle, decodedGif]);

  const handleExportStaticSingle = useCallback(async (): Promise<boolean> => {
    if (!media || sourceKind !== "photo" || !stickerPreviewUrl || !stickerBlob) return false;
    const base = media.name.replace(/\.[^/.]+$/, "");
    const fileName = `${base}_wa_sticker.webp`;
    await triggerFileDownload(stickerPreviewUrl, fileName);
    onExportComplete({
      id: `job-${Date.now()}`,
      toolId: "wa-sticker",
      toolName: "WA Sticker Maker",
      fileName,
      mimeType: "image/webp",
      originalBytes: media.sizeBytes,
      outputBytes: stickerBytes,
      dataUrl: stickerPreviewUrl,
      createdAt: Date.now(),
    });
    setHasUnsavedChanges(false);
    return true;
  }, [media, sourceKind, onExportComplete, stickerBlob, stickerBytes, stickerPreviewUrl]);

  const handleExportAnimatedWebp = useCallback(async (): Promise<boolean> => {
    if (!media || sourceKind === "photo") return false;
    setError(null);
    setWaNotice(null);
    setExportingMode("webp");
    setExportProgress(5);
    try {
      const built = await ensureAnimatedWebpBuilt();
      if (!built) return false;
      const base = media.name.replace(/\.[^/.]+$/, "");
      const fileName = `${base}_wa_animasi.webp`;
      await triggerFileDownload(built.url, fileName);
      onExportComplete({
        id: `job-${Date.now()}`,
        toolId: "wa-sticker",
        toolName: "WA Stiker Animasi",
        fileName,
        mimeType: "image/webp",
        originalBytes: media.sizeBytes,
        outputBytes: built.bytes,
        dataUrl: built.url,
        createdAt: Date.now(),
      });
      setWaNotice(
        `Stiker Animated WebP tersimpan (${formatBytes(built.bytes)} · ${built.fps} fps${
          built.withinLimit ? " · Lolos batas 500 KB WA" : ""
        }).`
      );
      setHasUnsavedChanges(false);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengekspor stiker animasi WebP.");
      return false;
    } finally {
      setExportingMode(null);
      setExportProgress(0);
    }
  }, [media, sourceKind, ensureAnimatedWebpBuilt, onExportComplete]);

  const handleExportVideoSticker = useCallback(async (): Promise<boolean> => {
    if (!media || sourceKind === "photo") return false;
    setError(null);
    setWaNotice(null);
    setExportingMode("video");
    setExportProgress(5);
    try {
      const res = await exportSquareStickerVideoWithAudio({
        sourceKind: sourceKind === "gif" ? "gif" : "video",
        srcDataUrl: media.dataUrl,
        trimStartSec,
        trimEndSec,
        muteAudio,
        volume,
        style: animatedStyle,
        targetFormat: videoFormat,
        decodedGif,
        onProgress: (p) => setExportProgress(p),
      });
      const base = media.name.replace(/\.[^/.]+$/, "");
      const fileName = `${base}_stiker_bersuara.${res.ext}`;
      await triggerFileDownload(res.dataUrl, fileName);
      onExportComplete({
        id: `job-${Date.now()}`,
        toolId: "wa-sticker",
        toolName: "WA Video Stiker",
        fileName,
        mimeType: res.mimeType,
        originalBytes: media.sizeBytes,
        outputBytes: res.sizeBytes,
        dataUrl: res.dataUrl,
        createdAt: Date.now(),
      });
      setWaNotice(
        `Klip stiker kotak 512×512 (${res.ext.toUpperCase()}) tersimpan (${formatBytes(res.sizeBytes)}${
          res.hasAudioTrack ? " · Dengan suara" : " · Tanpa suara"
        }).`
      );
      setHasUnsavedChanges(false);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengekspor video stiker bersuara.");
      return false;
    } finally {
      setExportingMode(null);
      setExportProgress(0);
    }
  }, [
    media,
    sourceKind,
    trimStartSec,
    trimEndSec,
    muteAudio,
    volume,
    animatedStyle,
    videoFormat,
    decodedGif,
    onExportComplete,
  ]);

  const handleExportBothWebpAndVideo = useCallback(async (): Promise<boolean> => {
    if (!media || sourceKind === "photo") return false;
    setError(null);
    setWaNotice(null);
    setExportingMode("both");
    setExportProgress(5);
    try {
      const base = media.name.replace(/\.[^/.]+$/, "");
      const webpBuilt = await ensureAnimatedWebpBuilt();
      if (!webpBuilt) return false;
      const webpName = `${base}_wa_animasi.webp`;
      await triggerFileDownload(webpBuilt.url, webpName);
      onExportComplete({
        id: `job-${Date.now()}-w`,
        toolId: "wa-sticker",
        toolName: "WA Stiker Animasi",
        fileName: webpName,
        mimeType: "image/webp",
        originalBytes: media.sizeBytes,
        outputBytes: webpBuilt.bytes,
        dataUrl: webpBuilt.url,
        createdAt: Date.now(),
      });

      setExportProgress(50);
      const vidRes = await exportSquareStickerVideoWithAudio({
        sourceKind: sourceKind === "gif" ? "gif" : "video",
        srcDataUrl: media.dataUrl,
        trimStartSec,
        trimEndSec,
        muteAudio,
        volume,
        style: animatedStyle,
        targetFormat: videoFormat,
        decodedGif,
        onProgress: (p) => setExportProgress(50 + Math.round(p * 0.5)),
      });
      const vidName = `${base}_stiker_bersuara.${vidRes.ext}`;
      await triggerFileDownload(vidRes.dataUrl, vidName);
      onExportComplete({
        id: `job-${Date.now()}-v`,
        toolId: "wa-sticker",
        toolName: "WA Video Stiker",
        fileName: vidName,
        mimeType: vidRes.mimeType,
        originalBytes: media.sizeBytes,
        outputBytes: vidRes.sizeBytes,
        dataUrl: vidRes.dataUrl,
        createdAt: Date.now(),
      });

      setWaNotice(
        `Berhasil menyimpan Animated WebP (${formatBytes(webpBuilt.bytes)}) dan Video Stiker ${vidRes.ext.toUpperCase()} (${formatBytes(vidRes.sizeBytes)}).`
      );
      setHasUnsavedChanges(false);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengekspor paket WebP dan Video.");
      return false;
    } finally {
      setExportingMode(null);
      setExportProgress(0);
    }
  }, [
    media,
    sourceKind,
    ensureAnimatedWebpBuilt,
    onExportComplete,
    trimStartSec,
    trimEndSec,
    muteAudio,
    volume,
    animatedStyle,
    videoFormat,
    decodedGif,
  ]);

  const handleExportPackZip = useCallback(async (): Promise<boolean> => {
    if (pack.length === 0) return false;
    setExportingMode("pack");
    try {
      const zip = new JSZip();
      for (const item of pack) {
        zip.file(item.name, item.blob);
        if (item.companionVideoBlob && item.companionVideoName) {
          zip.file(`video_bersuara/${item.companionVideoName}`, item.companionVideoBlob);
        }
      }
      const zipBlob = await zip.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(zipBlob);
      const fileName = `${(packName.trim() || "atelier_sticker_pack").replace(/\s+/g, "_")}_${pack.length}.zip`;
      await triggerFileDownload(url, fileName);
      onExportComplete({
        id: `job-${Date.now()}`,
        toolId: "wa-sticker",
        toolName: "WA Sticker Pack",
        fileName,
        mimeType: "application/zip",
        originalBytes: pack.reduce((s, p) => s + p.sizeBytes + (p.companionVideoBytes || 0), 0),
        outputBytes: zipBlob.size,
        dataUrl: "",
        createdAt: Date.now(),
      });
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membuat arsip ZIP paket stiker.");
      return false;
    } finally {
      setExportingMode(null);
    }
  }, [onExportComplete, pack, packName]);

  const handleAddToPack = useCallback(async (): Promise<boolean> => {
    if (!media) return false;
    setError(null);
    setWaNotice(null);

    try {
      if (sourceKind === "photo") {
        if (!stickerPreviewUrl || !stickerBlob) return false;
        const idx = pack.length + 1;
        const newItem: StickerItem = {
          id: `stk-${Date.now()}`,
          name: `sticker_${String(idx).padStart(2, "0")}.webp`,
          previewDataUrl: stickerPreviewUrl,
          blob: stickerBlob,
          sizeBytes: stickerBytes,
          isAnimated: false,
        };
        const updated = [...pack, newItem];
        setPack(updated);
        await savePersistedStickerPack({
          packName,
          stickers: updated,
        });
        setHasUnsavedChanges(false);
        setWaNotice(`Stiker ditambahkan ke paket aplikasi (${formatBytes(stickerBytes)}).`);
        return true;
      }

      setExportingMode("pack");
      setExportProgress(8);
      const webpBuilt = await ensureAnimatedWebpBuilt();
      if (!webpBuilt) return false;

      const idx = pack.length + 1;
      let companionVideo: {
        url: string;
        blob: Blob;
        name: string;
        bytes: number;
      } | null = null;

      if (sourceKind === "video" && !muteAudio) {
        setExportProgress(55);
        const vidRes = await exportSquareStickerVideoWithAudio({
          sourceKind: "video",
          srcDataUrl: media.dataUrl,
          trimStartSec,
          trimEndSec,
          muteAudio,
          volume,
          style: animatedStyle,
          targetFormat: videoFormat,
          onProgress: (p) => setExportProgress(55 + Math.round(p * 0.45)),
        });
        companionVideo = {
          url: vidRes.dataUrl,
          blob: vidRes.blob,
          name: `sticker_${String(idx).padStart(2, "0")}_bersuara.${vidRes.ext}`,
          bytes: vidRes.sizeBytes,
        };
      }

      const newItem: StickerItem = {
        id: `stk-${Date.now()}`,
        name: `sticker_${String(idx).padStart(2, "0")}.webp`,
        previewDataUrl: webpBuilt.url,
        blob: webpBuilt.blob,
        sizeBytes: webpBuilt.bytes,
        isAnimated: true,
        companionVideoUrl: companionVideo?.url,
        companionVideoBlob: companionVideo?.blob,
        companionVideoName: companionVideo?.name,
        companionVideoBytes: companionVideo?.bytes,
      };

      const updated = [...pack, newItem];
      setPack(updated);
      await savePersistedStickerPack({
        packName,
        stickers: updated,
      });
      setHasUnsavedChanges(false);
      setWaNotice(
        companionVideo
          ? `Ditambahkan ke paket: Animated WebP (${formatBytes(webpBuilt.bytes)}) + video bersuara.`
          : `Stiker Animated WebP (${formatBytes(webpBuilt.bytes)}) ditambahkan ke paket aplikasi.`
      );
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menambahkan stiker ke paket aplikasi.");
      return false;
    } finally {
      setExportingMode(null);
      setExportProgress(0);
    }
  }, [
    sourceKind,
    stickerPreviewUrl,
    stickerBlob,
    stickerBytes,
    pack,
    packName,
    ensureAnimatedWebpBuilt,
    muteAudio,
    media?.dataUrl,
    trimStartSec,
    trimEndSec,
    volume,
    animatedStyle,
    videoFormat,
  ]);

  const handleDeleteStickerFromPack = useCallback(
    async (id: string) => {
      try {
        const updated = await removeStickerFromPersistedPack(id);
        setPack(updated);
      } catch {
        setPack((p) => p.filter((x) => x.id !== id));
      }
    },
    []
  );

  const handlePackNameChange = useCallback(
    (newName: string) => {
      setPackName(newName);
      void savePersistedStickerPack({
        packName: newName,
        stickers: pack,
      });
    },
    [pack]
  );

  const handleClearPack = useCallback(async () => {
    await clearPersistedStickerPack();
    setPack([]);
  }, []);

  const handleSaveBeforeExit = useCallback(async (): Promise<boolean> => {
    // When prompted to save before exit, simply save current active sticker to persistent app pack!
    return await handleAddToPack();
  }, [handleAddToPack]);

  const handleDiscard = useCallback(() => {
    // Discard only resets active media/edits without touching the persistent pack!
    setCutoutSource(null);
    setDecodedGif(null);
    setAnimatedWebpInfo(null);
    setTopText("");
    setBottomText("");
    setStrokeWidth(14);
    setPadding(24);
    setHasUnsavedChanges(false);
    onMediaChange(null);
  }, [onMediaChange]);

  // Only prompt exit confirmation if active canvas has unsaved changes that haven't been added to the pack!
  const isDirty = Boolean(media && hasUnsavedChanges);

  useEffect(() => {
    if (!registerExitGuard) return;
    registerExitGuard(
      isDirty
        ? {
            isDirty: true,
            editorName: "Studio Stiker WA",
            title: "Simpan ke Paket Stiker?",
            description: `Desain stiker untuk "${media?.name || "media"}" belum disimpan ke paket aplikasi.`,
            saveLabel: "Simpan ke Paket",
            discardLabel: "Buang",
            onSave: handleSaveBeforeExit,
            onDiscard: handleDiscard,
          }
        : null
    );
    return () => registerExitGuard(null);
  }, [registerExitGuard, isDirty, media?.name, handleSaveBeforeExit, handleDiscard]);

  const handleAiStickerCutout = async () => {
    if (sourceKind !== "photo" || !media) return;
    setAiLoading(true);
    setError(null);
    try {
      const res = await requestAiImageEdit({
        mode: "wa-sticker",
        imageBase64: media.dataUrl,
        mimeType: media.mimeType,
      });
      const alpha = await matteWhiteBackdropToAlpha(res.imageDataUrl);
      setCutoutSource(alpha);
      setAutoCutout(true);
      setHasUnsavedChanges(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pemotongan stiker AI gagal.");
    } finally {
      setAiLoading(false);
    }
  };

  const handleAddToWhatsApp = async () => {
    setError(null);
    setWaNotice(null);

    const validation = validateWhatsAppPackRequirements(pack, packName);
    if (!validation.valid) {
      setError(validation.message || "Paket stiker belum memenuhi syarat WhatsApp.");
      return;
    }

    setWaLoading(true);
    try {
      const isPackAnimated = pack.some((p) => p.isAnimated);
      const preparedStickers = await Promise.all(
        pack.map(async (item) => {
          let dataUrl = item.previewDataUrl;
          if (!dataUrl || !dataUrl.startsWith("data:")) {
            dataUrl = await blobToDataUrl(item.blob);
          }
          return {
            base64Webp: dataUrl,
            emojis: ["😄", "✨"],
          };
        })
      );

      const trayBase64Png = await renderWaTrayIcon(preparedStickers[0].base64Webp);
      const res = await addWhatsAppStickerPack({
        packName: packName.trim() || "Atelier Frame Stickers",
        publisher: "Atelier Frame",
        trayBase64Png,
        stickers: preparedStickers,
        animated: isPackAnimated,
      });

      if (res.deliveryMethod === "native_intent") {
        setWaNotice(
          `Membuka WhatsApp untuk menambahkan ${res.stickerCount} stiker ke paket "${res.packName}". Ketuk "Tambah" / "Add" pada dialog WhatsApp.`
        );
      } else if (res.deliveryMethod === "web_share") {
        setWaNotice(
          `Membuka dialog berbagi untuk paket "${res.packName}". Pilih WhatsApp untuk mengirim atau memasang paket stiker.`
        );
      } else {
        setWaNotice(
          `Paket stiker "${res.packName}.wastickers" (${res.stickerCount} stiker) berhasil diunduh. Buka berkas ini di aplikasi pembuka stiker untuk memasangnya ke WhatsApp.`
        );
      }

      onExportComplete({
        id: `job-${Date.now()}`,
        toolId: "wa-sticker",
        toolName: "WA Sticker Pack",
        fileName: `${(packName.trim() || "atelier_stickers").replace(/\s+/g, "_")}.wastickers`,
        mimeType: "application/octet-stream",
        originalBytes: pack.reduce((s, p) => s + p.sizeBytes, 0),
        outputBytes: pack.reduce((s, p) => s + p.sizeBytes, 0),
        dataUrl: preparedStickers[0].base64Webp,
        createdAt: Date.now(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menambahkan stiker ke WhatsApp.");
    } finally {
      setWaLoading(false);
    }
  };

  const applyQuickTrim = (maxSec: number) => {
    const start = Math.max(0, Math.min(trimStartSec, Math.max(0, sourceDuration - 0.5)));
    const nextEnd = Math.min(sourceDuration, start + maxSec);
    setTrimStartSec(Number(start.toFixed(1)));
    setTrimEndSec(Number(Math.max(start + 0.5, nextEnd).toFixed(1)));
    setHasUnsavedChanges(true);
  };

  const selectedSegDur = Math.max(0.2, trimEndSec - trimStartSec);
  const busyExport = exportingMode !== null || waLoading;
  const packValidation = validateWhatsAppPackRequirements(pack, packName);

  // If no active media is loaded, show DropPrompt along with the Persistent Pack Manager below
  if (!media) {
    return (
      <div className="flex-1 flex flex-col min-h-0 overflow-y-auto studio-dot-grid p-4 sm:p-6 space-y-6">
        <MediaDropPrompt
          mode="sticker"
          title="Pembuat Stiker WhatsApp (Foto, GIF & Video)"
          description="Buat stiker WebP 512×512 statis maupun animasi (otomatis ≤ 500 KB), potong durasi GIF/video, atur suara, tambah teks, dan ekspor klip video bersuara siap chat."
          onMediaLoaded={onMediaChange}
        />

        {/* Persistent Pack Section on Zero-State */}
        {pack.length > 0 && (
          <div className="w-full max-w-2xl mx-auto rounded-xl border border-[#2A2E35] bg-[#181A1E] p-4 sm:p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between gap-2 border-b border-[#2A2E35] pb-3">
              <div>
                <h3 className="text-sm font-semibold text-[#F2F0EB]">
                  Paket Stiker Tersimpan di Aplikasi ({pack.length})
                </h3>
                <p className="text-xs text-[#8E939E]">
                  Stiker tersimpan permanen di aplikasi tanpa perlu mengekspor ZIP dahulu.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleClearPack()}
                className="text-xs text-[#8E939E] hover:text-[#DC3E3E] flex items-center gap-1 shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Kosongkan
              </button>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="zero-pack-name" className="block text-[11px] text-[#8E939E]">
                Nama Paket Stiker WhatsApp
              </label>
              <input
                id="zero-pack-name"
                type="text"
                value={packName}
                onChange={(e) => handlePackNameChange(e.target.value)}
                placeholder="Atelier Frame Stickers"
                className="w-full min-h-[38px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB] focus:outline-none focus:border-[#2E9E66]"
              />
            </div>

            {/* Sticker Grid */}
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {pack.map((item, idx) => (
                <div
                  key={item.id}
                  className="relative group aspect-square rounded-lg bg-[#111214] border border-[#2A2E35] p-1 flex flex-col justify-between"
                  title={`${item.name} · ${formatBytes(item.sizeBytes)}${
                    item.companionVideoName ? " + Video Bersuara" : ""
                  }`}
                >
                  <div className="flex-1 min-h-0 flex items-center justify-center">
                    <img
                      src={item.previewDataUrl}
                      alt={item.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div className="shrink-0 pt-0.5 text-[9px] font-mono-tabular text-[#8E939E] truncate text-center leading-none">
                    #{idx + 1} {item.companionVideoName ? "Anim+Suara" : item.isAnimated ? "Anim" : "Foto"}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteStickerFromPack(item.id)}
                    aria-label="Hapus stiker dari paket"
                    className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#111214] border border-[#2A2E35] text-[#8E939E] hover:text-[#DC3E3E] flex items-center justify-center opacity-80 group-hover:opacity-100"
                  >
                    <Trash2 className="w-2.5 h-2.5" />
                  </button>
                </div>
              ))}
            </div>

            {error && (
              <div className="p-2.5 rounded-lg bg-[#DC3E3E]/15 border border-[#DC3E3E]/40 text-xs text-[#F2F0EB] flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-[#DC3E3E] shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}
            {waNotice && (
              <div className="p-2.5 rounded-lg bg-[#2E9E66]/15 border border-[#2E9E66]/40 text-xs text-[#F2F0EB] flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#2E9E66] shrink-0 mt-0.5" />
                <span>{waNotice}</span>
              </div>
            )}

            {/* Actions on Zero-State */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={busyExport}
                onClick={() => void handleAddToWhatsApp()}
                className={`min-h-[44px] px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap transition-colors ${
                  packValidation.valid
                    ? "bg-[#2E9E66] hover:bg-[#268756] text-[#111214]"
                    : "bg-[#202328] hover:bg-[#2A2E35] text-[#8E939E] border border-[#2A2E35]"
                }`}
              >
                {waLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                {packValidation.valid
                  ? `Tambah ke WhatsApp (${pack.length} Stiker)`
                  : `Tambah ke WhatsApp (${pack.length}/3 Stiker)`}
              </button>

              <button
                type="button"
                disabled={busyExport}
                onClick={() => void handleExportPackZip()}
                className="min-h-[44px] rounded-xl bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <Package className="w-4 h-4 text-[#E85D2A]" />
                Ekspor ZIP ({pack.length})
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0">
      {/* Offscreen video driver for live preview */}
      {sourceKind === "video" && (
        <video
          ref={videoElRef}
          src={media.dataUrl}
          playsInline
          muted={muteAudio || !previewSoundOn || exportingMode !== null}
          className="hidden"
          onLoadedMetadata={(e) => {
            const vid = e.currentTarget;
            if (Number.isFinite(vid.duration) && vid.duration > 0) {
              setSourceDuration(vid.duration);
              setTrimEndSec((prev) => Math.min(vid.duration, Math.max(0.5, prev)));
            }
          }}
        />
      )}

      {/* Live Canvas + WhatsApp Chat Mockup Preview */}
      <div className="flex-1 flex flex-col min-w-0 studio-dot-grid">
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-[#2A2E35] bg-[#181A1E]">
          <div className="flex items-center gap-2 text-xs text-[#F2F0EB] min-w-0">
            <span className="font-medium truncate">
              {sourceKind === "photo"
                ? "Pratinjau Stiker · 512×512 WebP"
                : sourceKind === "gif"
                  ? "Pratinjau Stiker GIF · 512×512 Animated WebP"
                  : "Pratinjau Stiker Video · 512×512 & Klip Bersuara"}
            </span>
          </div>
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#111214] border border-[#2A2E35] shrink-0">
            <button
              type="button"
              onClick={() => setChatTheme("dark")}
              className={`min-h-[34px] px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap ${
                chatTheme === "dark" ? "bg-[#202328] text-[#F2F0EB]" : "text-[#8E939E]"
              }`}
            >
              Chat Gelap
            </button>
            <button
              type="button"
              onClick={() => setChatTheme("light")}
              className={`min-h-[34px] px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap ${
                chatTheme === "light" ? "bg-[#202328] text-[#F2F0EB]" : "text-[#8E939E]"
              }`}
            >
              Chat Terang
            </button>
          </div>
        </div>

        <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-6 p-6 items-center justify-items-center overflow-y-auto">
          {/* 512x512 Alpha Canvas */}
          <div className="w-full max-w-[320px] space-y-2.5">
            <div className="text-xs text-[#8E939E] text-center">Kanvas Stiker Transparan 512×512</div>
            <div className="relative aspect-square rounded-xl border border-[#2A2E35] alpha-checkerboard p-4 flex items-center justify-center overflow-hidden">
              {sourceKind === "photo" ? (
                stickerPreviewUrl && (
                  <img
                    src={stickerPreviewUrl}
                    alt="Pratinjau stiker WhatsApp"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain"
                  />
                )
              ) : (
                <>
                  <canvas
                    ref={mainCanvasRef}
                    width={512}
                    height={512}
                    className="w-full h-full object-contain"
                  />
                  {decodingMedia && (
                    <div className="absolute inset-0 bg-[#111214]/75 flex flex-col items-center justify-center gap-2 text-xs text-[#F2F0EB]">
                      <Loader2 className="w-5 h-5 animate-spin text-[#E85D2A]" />
                      <span>Membaca frame animasi...</span>
                    </div>
                  )}
                </>
              )}
            </div>

            {sourceKind === "photo" ? (
              <div className="text-center font-mono-tabular text-xs text-[#8E939E]">
                512 × 512 px · {formatBytes(stickerBytes)}{" "}
                {stickerBytes > 100_000 ? "(Melebihi batas 100KB WA)" : "(Sesuai syarat ≤ 100KB WA)"}
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 px-1">
                <button
                  type="button"
                  onClick={() => setIsPlaying((p) => !p)}
                  className="min-h-[36px] px-3 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-medium text-[#F2F0EB] flex items-center gap-1.5 whitespace-nowrap"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5 text-[#E85D2A]" /> : <Play className="w-3.5 h-3.5 text-[#E85D2A]" />}
                  {isPlaying ? "Jeda" : "Putar"}
                </button>
                <span className="font-mono-tabular text-xs text-[#8E939E]">
                  {formatSec(playheadSec)} · Durasi {formatSec(selectedSegDur)}
                </span>
              </div>
            )}

            {sourceKind !== "photo" && animatedWebpInfo && (
              <div className="text-center font-mono-tabular text-xs text-[#2E9E66]">
                Animated WebP: {formatBytes(animatedWebpInfo.bytes)} · {animatedWebpInfo.fps} fps{" "}
                {animatedWebpInfo.withinLimit ? "· Lolos ≤ 500 KB WA" : "· > 500 KB"}
              </div>
            )}
          </div>

          {/* WhatsApp Chat Bubble Preview */}
          <div className="w-full max-w-[340px] space-y-2.5">
            <div className="text-xs text-[#8E939E] text-center">Pratinjau di Chat WhatsApp</div>
            <div
              className={`rounded-2xl border border-[#2A2E35] p-4 space-y-3 ${
                chatTheme === "dark" ? "bg-[#0B141A]" : "bg-[#EFEAE2]"
              }`}
            >
              <div
                className={`max-w-[82%] rounded-xl px-3 py-2 text-xs ${
                  chatTheme === "dark" ? "bg-[#202328] text-[#E9EDEF]" : "bg-white text-[#111B21]"
                }`}
              >
                {sourceKind === "video"
                  ? "Kirim stiker gerak & video bersuaranya!"
                  : sourceKind === "gif"
                    ? "Kirim stiker GIF animasinya!"
                    : "Kirim paket stiker barunya!"}
              </div>

              <div className="flex justify-end">
                <div className="relative w-36 h-36 flex items-center justify-center">
                  {sourceKind === "photo" ? (
                    stickerPreviewUrl && (
                      <img
                        src={stickerPreviewUrl}
                        alt="Stiker dalam obrolan"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain drop-shadow-md"
                      />
                    )
                  ) : (
                    <canvas
                      ref={chatCanvasRef}
                      width={512}
                      height={512}
                      className="w-full h-full object-contain drop-shadow-md"
                    />
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                {sourceKind === "video" ? (
                  <button
                    type="button"
                    disabled={muteAudio}
                    onClick={() => {
                      setIsPlaying(true);
                      setPreviewSoundOn((s) => !s);
                    }}
                    className={`min-h-[34px] px-2.5 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                      chatTheme === "dark"
                        ? "bg-[#202C33] border-[#2A3942] text-[#E9EDEF]"
                        : "bg-white border-[#D1D7DB] text-[#111B21]"
                    } disabled:opacity-50`}
                  >
                    {muteAudio || !previewSoundOn ? (
                      <VolumeX className="w-3.5 h-3.5 text-[#8696A0]" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5 text-[#2E9E66]" />
                    )}
                    {muteAudio ? "Audio Dibisukan" : previewSoundOn ? "Suara Aktif" : "Putar Suara"}
                  </button>
                ) : (
                  <span />
                )}
                <span
                  className={`text-[10px] font-mono-tabular ${
                    chatTheme === "dark" ? "text-[#8696A0]" : "text-[#667781]"
                  }`}
                >
                  20:14 ✓✓
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Controls & Pack Builder */}
      <aside className="w-full lg:w-[350px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#2A2E35] bg-[#181A1E] p-4 space-y-4 overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-[#F2F0EB] truncate">Studio Stiker</h2>
            <p className="text-[11px] text-[#8E939E] truncate">
              {sourceKind === "photo"
                ? "Mode Foto Statis"
                : sourceKind === "gif"
                  ? "Mode GIF Animasi"
                  : "Mode Video Stiker Bersuara"}
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              confirmIfDirty ? confirmIfDirty(() => onMediaChange(null)) : onMediaChange(null)
            }
            className="min-h-[40px] px-3 rounded-md border border-[#2A2E35] text-xs text-[#8E939E] hover:text-[#F2F0EB] flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Ganti Media
          </button>
        </div>

        {/* Photo-only AI Cutout & Auto Bg Erase */}
        {sourceKind === "photo" && (
          <>
            <button
              type="button"
              disabled={aiLoading}
              onClick={() => void handleAiStickerCutout()}
              className="w-full min-h-[44px] rounded-lg border border-[#E85D2A]/60 bg-[#E85D2A]/12 hover:bg-[#E85D2A]/20 text-xs font-semibold text-[#F2F0EB] flex items-center justify-center gap-2 whitespace-nowrap"
            >
              {aiLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E85D2A]" />
              ) : (
                <Wand2 className="w-3.5 h-3.5 text-[#E85D2A]" />
              )}
              Potong Stiker Bersih (AI)
            </button>

            <label className="flex items-center justify-between text-xs text-[#F2F0EB] py-1">
              <span>Hapus Latar Otomatis</span>
              <input
                type="checkbox"
                checked={autoCutout}
                onChange={(e) => {
                  setCutoutSource(null);
                  setAutoCutout(e.target.checked);
                  setHasUnsavedChanges(true);
                }}
                className="w-4 h-4 accent-[#E85D2A]"
              />
            </label>
          </>
        )}

        {/* Trim Duration for GIF & Video */}
        {sourceKind !== "photo" && (
          <div className="space-y-3 border-t border-[#2A2E35] pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#F2F0EB] flex items-center gap-1.5">
                <Scissors className="w-3.5 h-3.5 text-[#E85D2A]" />
                Potong Durasi
              </span>
              <span className="font-mono-tabular text-xs text-[#8E939E]">
                {formatSec(trimStartSec)} – {formatSec(trimEndSec)} ({formatSec(selectedSegDur)})
              </span>
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {[
                { label: "3d", max: 3 },
                { label: "5d", max: 5 },
                { label: "8d", max: 8 },
                { label: "Utuh", max: sourceDuration },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => applyQuickTrim(preset.max)}
                  className="min-h-[36px] rounded-md bg-[#111214] hover:bg-[#202328] border border-[#2A2E35] text-xs font-medium text-[#F2F0EB] whitespace-nowrap"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="space-y-2">
              <div>
                <div className="flex justify-between text-[11px] mb-0.5">
                  <span className="text-[#8E939E]">Mulai</span>
                  <span className="font-mono-tabular text-[#F2F0EB]">{formatSec(trimStartSec)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0.1, Number((sourceDuration - 0.3).toFixed(1)))}
                  step={0.1}
                  value={trimStartSec}
                  onChange={(e) => {
                    const nextStart = Number(e.target.value);
                    setTrimStartSec(nextStart);
                    if (trimEndSec < nextStart + 0.3) {
                      setTrimEndSec(Math.min(sourceDuration, Number((nextStart + 0.3).toFixed(1))));
                    }
                    setHasUnsavedChanges(true);
                  }}
                  className="w-full accent-[#E85D2A] h-7"
                />
              </div>
              <div>
                <div className="flex justify-between text-[11px] mb-0.5">
                  <span className="text-[#8E939E]">Akhir</span>
                  <span className="font-mono-tabular text-[#F2F0EB]">{formatSec(trimEndSec)}</span>
                </div>
                <input
                  type="range"
                  min={Number(Math.min(sourceDuration, trimStartSec + 0.3).toFixed(1))}
                  max={Math.max(0.5, Number(sourceDuration.toFixed(1)))}
                  step={0.1}
                  value={trimEndSec}
                  onChange={(e) => {
                    setTrimEndSec(Number(e.target.value));
                    setHasUnsavedChanges(true);
                  }}
                  className="w-full accent-[#E85D2A] h-7"
                />
              </div>
            </div>

            {selectedSegDur > 8 && (
              <p className="text-[11px] text-[#8E939E] leading-relaxed">
                Animated WebP WA memakai 8 detik pertama segmen; ekspor Video Bersuara memakai durasi penuh {formatSec(selectedSegDur)}.
              </p>
            )}
          </div>
        )}

        {/* Audio Control for Video */}
        {sourceKind === "video" && (
          <div className="space-y-2.5 border-t border-[#2A2E35] pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#F2F0EB] flex items-center gap-1.5">
                {muteAudio ? (
                  <VolumeX className="w-3.5 h-3.5 text-[#8E939E]" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 text-[#2E9E66]" />
                )}
                Audio Stiker Video
              </span>
              <button
                type="button"
                onClick={() => {
                  setMuteAudio((m) => !m);
                  setHasUnsavedChanges(true);
                }}
                className={`min-h-[34px] px-2.5 rounded-md border text-xs font-medium whitespace-nowrap ${
                  muteAudio
                    ? "bg-[#111214] border-[#2A2E35] text-[#8E939E]"
                    : "bg-[#2E9E66]/15 border-[#2E9E66]/50 text-[#F2F0EB]"
                }`}
              >
                {muteAudio ? "Dibisukan" : "Suara Aktif"}
              </button>
            </div>

            {!muteAudio && (
              <div>
                <div className="flex justify-between text-[11px] mb-0.5">
                  <span className="text-[#8E939E]">Volume Suara</span>
                  <span className="font-mono-tabular text-[#F2F0EB]">{volume}%</span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={100}
                  step={5}
                  value={volume}
                  onChange={(e) => {
                    setVolume(Number(e.target.value));
                    setHasUnsavedChanges(true);
                  }}
                  className="w-full accent-[#2E9E66] h-7"
                />
              </div>
            )}

            <p className="text-[11px] text-[#8E939E] leading-relaxed">
              Animated WebP WA otomatis hening (standar WhatsApp). Audio disimpan penuh di ekspor Klip Video Stiker.
            </p>
          </div>
        )}

        {/* Frame, Border, Padding & Text */}
        <div className="space-y-3 border-t border-[#2A2E35] pt-3">
          {sourceKind !== "photo" && (
            <>
              <div className="space-y-1.5">
                <span className="text-xs text-[#8E939E]">Bingkai Kanvas 512×512</span>
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-[#111214] border border-[#2A2E35]">
                  <button
                    type="button"
                    onClick={() => {
                      setFitMode("contain");
                      setHasUnsavedChanges(true);
                    }}
                    className={`min-h-[36px] rounded text-xs font-medium whitespace-nowrap ${
                      fitMode === "contain" ? "bg-[#202328] text-[#F2F0EB]" : "text-[#8E939E]"
                    }`}
                  >
                    Pas Utuh
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFitMode("cover");
                      setHasUnsavedChanges(true);
                    }}
                    className={`min-h-[36px] rounded text-xs font-medium whitespace-nowrap ${
                      fitMode === "cover" ? "bg-[#202328] text-[#F2F0EB]" : "text-[#8E939E]"
                    }`}
                  >
                    Penuh Kotak 1:1
                  </button>
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-[#8E939E]">Sudut Membulat</span>
                  <span className="font-mono-tabular text-[#F2F0EB]">{cornerRadius} px</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={72}
                  value={cornerRadius}
                  onChange={(e) => {
                    setCornerRadius(Number(e.target.value));
                    setHasUnsavedChanges(true);
                  }}
                  className="w-full accent-[#E85D2A] h-7"
                />
              </div>
            </>
          )}

          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-[#8E939E]">Tebal Garis Tepi</span>
              <span className="font-mono-tabular text-[#F2F0EB]">{strokeWidth} px</span>
            </div>
            <input
              type="range"
              min={0}
              max={28}
              value={strokeWidth}
              onChange={(e) => {
                setStrokeWidth(Number(e.target.value));
                setHasUnsavedChanges(true);
              }}
              className="w-full accent-[#E85D2A] h-7"
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-[#8E939E]">Warna Garis</span>
            <div className="flex items-center gap-1.5">
              {["#FFFFFF", "#111214", "#E85D2A", "#FACC15"].map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    setStrokeColor(c);
                    setHasUnsavedChanges(true);
                  }}
                  style={{ backgroundColor: c }}
                  aria-label={`Pilih warna ${c}`}
                  className={`w-6 h-6 rounded-full border ${
                    strokeColor === c ? "border-[#E85D2A] scale-110" : "border-[#2A2E35]"
                  }`}
                />
              ))}
              <input
                type="color"
                value={strokeColor}
                onChange={(e) => {
                  setStrokeColor(e.target.value);
                  setHasUnsavedChanges(true);
                }}
                className="w-7 h-7 rounded bg-transparent border border-[#2A2E35]"
              />
            </div>
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-[#8E939E]">Jarak Tepi Kanvas</span>
              <span className="font-mono-tabular text-[#F2F0EB]">{padding} px</span>
            </div>
            <input
              type="range"
              min={sourceKind === "photo" ? 16 : 0}
              max={72}
              value={padding}
              onChange={(e) => {
                setPadding(Number(e.target.value));
                setHasUnsavedChanges(true);
              }}
              className="w-full accent-[#E85D2A] h-7"
            />
          </div>

          <div className="space-y-2">
            <input
              type="text"
              value={topText}
              onChange={(e) => {
                setTopText(e.target.value);
                setHasUnsavedChanges(true);
              }}
              placeholder="Teks atas stiker..."
              className="w-full min-h-[40px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB]"
            />
            <input
              type="text"
              value={bottomText}
              onChange={(e) => {
                setBottomText(e.target.value);
                setHasUnsavedChanges(true);
              }}
              placeholder="Teks bawah stiker..."
              className="w-full min-h-[40px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB]"
            />
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#8E939E]">Warna Teks</span>
              <input
                type="color"
                value={textColor}
                onChange={(e) => {
                  setTextColor(e.target.value);
                  setHasUnsavedChanges(true);
                }}
                className="w-8 h-7 rounded bg-transparent border border-[#2A2E35]"
              />
            </div>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-[#DC3E3E]/15 border border-[#DC3E3E]/40 text-xs text-[#F2F0EB] flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-[#DC3E3E] shrink-0 mt-0.5" />
            <span className="leading-relaxed">{error}</span>
          </div>
        )}
        {waNotice && (
          <div className="p-3 rounded-lg bg-[#2E9E66]/15 border border-[#2E9E66]/40 text-xs text-[#F2F0EB] flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#2E9E66] shrink-0 mt-0.5" />
            <span className="leading-relaxed">{waNotice}</span>
          </div>
        )}

        {exportingMode && (
          <div className="space-y-1.5 p-3 rounded-lg bg-[#111214] border border-[#2A2E35]">
            <div className="flex justify-between text-xs text-[#F2F0EB]">
              <span>
                {exportingMode === "webp"
                  ? "Mengompres Animated WebP ≤ 500 KB..."
                  : exportingMode === "video"
                    ? "Merender Klip Video Stiker..."
                    : exportingMode === "both"
                      ? "Merender Animated WebP & Video..."
                      : "Menyiapkan Paket Stiker..."}
              </span>
              <span className="font-mono-tabular text-[#E85D2A]">{exportProgress}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[#202328] overflow-hidden">
              <div
                className="h-full bg-[#E85D2A] transition-all duration-150"
                style={{ width: `${Math.max(5, exportProgress)}%` }}
              />
            </div>
          </div>
        )}

        {/* Actions & WhatsApp Export */}
        <div className="space-y-2.5 border-t border-[#2A2E35] pt-3">
          <div className="space-y-1.5">
            <label htmlFor="wa-pack-name" className="block text-[11px] text-[#8E939E]">
              Nama Paket Stiker WhatsApp
            </label>
            <input
              id="wa-pack-name"
              type="text"
              value={packName}
              onChange={(e) => handlePackNameChange(e.target.value)}
              placeholder="Atelier Frame Stickers"
              className="w-full min-h-[38px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB] focus:outline-none focus:border-[#2E9E66]"
            />
          </div>

          {/* WhatsApp Export Button */}
          <button
            type="button"
            disabled={busyExport}
            onClick={() => void handleAddToWhatsApp()}
            className={`w-full min-h-[46px] px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap transition-colors ${
              packValidation.valid
                ? "bg-[#2E9E66] hover:bg-[#268756] text-[#111214]"
                : "bg-[#202328] hover:bg-[#2A2E35] text-[#8E939E] border border-[#2A2E35]"
            }`}
          >
            {waLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {packValidation.valid
              ? `Tambah ke WhatsApp (${pack.length} Stiker)`
              : `Tambah ke WhatsApp (${pack.length}/3 Stiker)`}
          </button>

          {!packValidation.valid && (
            <p className="text-[11px] text-[#8E939E] leading-relaxed">
              {pack.length === 0
                ? "Paket stiker masih kosong. Ketuk 'Tambah ke Paket' di bawah untuk menyimpan stiker ke aplikasi."
                : `Paket saat ini berisi ${pack.length} stiker. WhatsApp memerlukan minimal 3 stiker agar paket dapat ditambahkan.`}
            </p>
          )}

          {/* Add to Pack & Direct Single Export */}
          {sourceKind === "photo" ? (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busyExport || !stickerPreviewUrl}
                onClick={() => void handleAddToPack()}
                className="min-h-[44px] rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 text-[#E85D2A]" />
                Tambah ke Paket
              </button>
              <button
                type="button"
                disabled={busyExport || !stickerPreviewUrl}
                onClick={() => void handleExportStaticSingle()}
                className="min-h-[44px] rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Simpan WebP
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {sourceKind === "video" && (
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-[#8E939E]">Format Klip Bersuara</span>
                  <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#111214] border border-[#2A2E35]">
                    {(["mp4", "webm"] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => setVideoFormat(fmt)}
                        className={`min-h-[30px] px-2.5 rounded text-[11px] font-semibold uppercase whitespace-nowrap ${
                          videoFormat === fmt ? "bg-[#202328] text-[#F2F0EB]" : "text-[#8E939E]"
                        }`}
                      >
                        {fmt}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busyExport || decodingMedia}
                  onClick={() => void handleAddToPack()}
                  className="min-h-[44px] px-2.5 rounded-lg bg-[#202328] hover:bg-[#2A2E35] disabled:opacity-50 border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5 text-[#E85D2A]" />
                  Tambah ke Paket
                </button>
                <button
                  type="button"
                  disabled={busyExport || decodingMedia}
                  onClick={() => void handleExportAnimatedWebp()}
                  className="min-h-[44px] px-2.5 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] disabled:opacity-50 text-[#111214] text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Film className="w-3.5 h-3.5" />
                  Animated WebP
                </button>
              </div>

              {sourceKind === "video" && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busyExport}
                    onClick={() => void handleExportVideoSticker()}
                    className="min-h-[44px] px-2.5 rounded-lg bg-[#202328] hover:bg-[#2A2E35] disabled:opacity-50 border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <Video className="w-3.5 h-3.5 text-[#2E9E66]" />
                    Video Bersuara
                  </button>
                  <button
                    type="button"
                    disabled={busyExport}
                    onClick={() => void handleExportBothWebpAndVideo()}
                    className="min-h-[44px] px-2.5 rounded-lg bg-[#202328] hover:bg-[#2A2E35] disabled:opacity-50 border border-[#E85D2A]/50 text-xs font-semibold text-[#F2F0EB] flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 text-[#E85D2A]" />
                    Simpan Keduanya
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Persistent Sticker Pack Preview List */}
          {pack.length > 0 && (
            <div className="border-t border-[#2A2E35] pt-3 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#F2F0EB]">
                  Paket Tersimpan ({pack.length})
                </span>
                <button
                  type="button"
                  disabled={busyExport}
                  onClick={() => void handleExportPackZip()}
                  className="text-xs font-semibold text-[#E85D2A] flex items-center gap-1 whitespace-nowrap"
                >
                  <Package className="w-3.5 h-3.5" />
                  Ekspor ZIP
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {pack.map((item, idx) => (
                  <div
                    key={item.id}
                    className="relative group aspect-square rounded bg-[#111214] border border-[#2A2E35] p-1 flex flex-col justify-between"
                    title={`${item.name} · ${formatBytes(item.sizeBytes)}${
                      item.companionVideoName ? " + Video Bersuara" : ""
                    }`}
                  >
                    <div className="flex-1 min-h-0 flex items-center justify-center">
                      <img
                        src={item.previewDataUrl}
                        alt={item.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain"
                      />
                    </div>
                    <div className="shrink-0 pt-0.5 text-[9px] font-mono-tabular text-[#8E939E] truncate text-center leading-none">
                      #{idx + 1} {item.companionVideoName ? "Anim+Suara" : item.isAnimated ? "Anim" : "Foto"}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteStickerFromPack(item.id)}
                      aria-label="Hapus stiker dari paket"
                      className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#111214] border border-[#2A2E35] text-[#8E939E] hover:text-[#DC3E3E] flex items-center justify-center"
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
