import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Download,
  Loader2,
  Package,
  Palette,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Scissors,
  Send,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { MediaDropPrompt } from "../MediaDropPrompt";
import { useBodyScrollLock } from "../../hooks/useBodyScrollLock";
import {
  DecodedGifSequence,
  StickerFitMode,
  StickerStyleConfig,
  decodeAnimatedGif,
  drawStyledStickerFrame,
  exportAnimatedWaStickerWebp,
} from "../../services/animatedStickerEngine";
import {
  matteWhiteBackdropToAlpha,
  renderBgEraserLocal,
  renderWaSticker,
  renderWaTrayIcon,
} from "../../services/imageEngine";
import { AiErrorBanner } from "../AiErrorBanner";
import {
  addWhatsAppStickerPack,
  formatBytes,
  isAiSettingsError,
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
  onBack?: () => void;
  onOpenAiSettings?: () => void;
  registerExitGuard?: (guard: EditorExitGuard | null) => void;
  confirmIfDirty?: (action: () => void) => void;
}

type StickerSourceKind = "photo" | "gif" | "video";
type StickerEditorTab = "media" | "style" | "pack";
type PreviewViewMode = "canvas" | "chat";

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
      message: "Nama paket stiker tidak boleh kosong. Silakan isi nama paket stiker Anda terlebih dahulu.",
    };
  }

  if (packItems.length === 0) {
    return {
      valid: false,
      message: "Belum ada stiker di dalam paket. Buat stiker lalu ketuk '+ Paket' terlebih dahulu.",
    };
  }

  if (packItems.length < 3) {
    const sisa = 3 - packItems.length;
    return {
      valid: false,
      message: `Paket stiker WhatsApp memerlukan minimal 3 stiker agar bisa dipasang. Saat ini baru ada ${packItems.length} stiker. Tambahkan ${sisa} stiker lagi ke paket.`,
    };
  }

  if (packItems.length > 30) {
    return {
      valid: false,
      message: `Paket stiker WhatsApp maksimal 30 stiker. Saat ini ada ${packItems.length} stiker. Hapus ${packItems.length - 30} stiker terlebih dahulu.`,
    };
  }

  const hasAnimated = packItems.some((item) => item.isAnimated);
  const hasStatic = packItems.some((item) => !item.isAnimated);
  if (hasAnimated && hasStatic) {
    return {
      valid: false,
      message:
        "WhatsApp tidak memperbolehkan mencampur stiker foto statis dan stiker animasi dalam satu paket yang sama. Hapus salah satu jenis di tab Paket WA.",
    };
  }

  for (let i = 0; i < packItems.length; i++) {
    const item = packItems[i];
    const maxAllowed = item.isAnimated ? 500_000 : 100_000;
    if (item.sizeBytes > maxAllowed) {
      return {
        valid: false,
        message: `Stiker #${i + 1} (${item.name}) berukuran ${formatBytes(item.sizeBytes)}, melebihi batas resmi WhatsApp (${
          item.isAnimated ? "500 KB untuk animasi" : "100 KB untuk foto statis"
        }).`,
      };
    }
  }

  return { valid: true };
}

export const WaStickerStudio: React.FC<WaStickerStudioProps> = ({
  media,
  onMediaChange,
  onExportComplete,
  onBack,
  onOpenAiSettings,
  registerExitGuard,
  confirmIfDirty,
}) => {
  const sourceKind = detectStickerSourceKind(media);

  // Studio layout & view state
  const [activeTab, setActiveTab] = useState<StickerEditorTab>("media");
  const [previewMode, setPreviewMode] = useState<PreviewViewMode>("canvas");
  const [chatTheme, setChatTheme] = useState<"dark" | "light">("dark");
  const [exportOpen, setExportOpen] = useState(false);
  useBodyScrollLock(exportOpen);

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

  // Motion trim controls (GIF / Video -> silent Animated WebP)
  const [sourceDuration, setSourceDuration] = useState(3);
  const [trimStartSec, setTrimStartSec] = useState(0);
  const [trimEndSec, setTrimEndSec] = useState(3);
  const [isPlaying, setIsPlaying] = useState(true);
  const [playheadSec, setPlayheadSec] = useState(0);

  // Decoded GIF frames
  const [decodedGif, setDecodedGif] = useState<DecodedGifSequence | null>(null);
  const [decodingMedia, setDecodingMedia] = useState(false);

  // Rendered sticker outputs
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

  // Export & feedback state
  const [aiLoading, setAiLoading] = useState(false);
  const [waLoading, setWaLoading] = useState(false);
  const [exportingMode, setExportingMode] = useState<"webp" | "pack" | null>(null);
  const [exportProgress, setExportProgress] = useState(0);
  const [waNotice, setWaNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorNeedsSettings, setErrorNeedsSettings] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [justAddedToPack, setJustAddedToPack] = useState(false);

  // Canvas & hidden muted video driver refs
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
    setJustAddedToPack(false);
    setIsPlaying(true);
    setActiveTab("media");
    setPreviewMode("canvas");
    setExportOpen(false);
    setTopText("");
    setBottomText("");
    setStrokeColor("#FFFFFF");
    setTextColor("#F2F0EB");

    if (!media) {
      setSourceDuration(3);
      setTrimStartSec(0);
      setTrimEndSec(3);
      return;
    }

    const kind = detectStickerSourceKind(media);
    if (kind === "photo") {
      setAutoCutout(true);
      setPadding(28);
      setStrokeWidth(14);
    } else if (kind === "gif") {
      setPadding(16);
      setCornerRadius(24);
      setStrokeWidth(10);
      setFitMode("contain");
    } else {
      const initialDur = Math.max(0.5, media.durationSec || 3);
      setSourceDuration(initialDur);
      setTrimStartSec(0);
      setTrimEndSec(Math.min(initialDur, 6));
      setPlayheadSec(0);
      setPadding(16);
      setCornerRadius(32);
      setStrokeWidth(12);
      setFitMode("contain");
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

  // Keep offscreen video driver muted and looped cleanly for silent animated preview
  useEffect(() => {
    const vid = videoElRef.current;
    if (!vid || sourceKind !== "video") return;
    vid.muted = true;
    if (exportingMode !== null) {
      vid.pause();
      return;
    }
    if (isPlaying) {
      if (vid.currentTime < trimStartSec || vid.currentTime >= trimEndSec - 0.03) {
        vid.currentTime = trimStartSec;
      }
      void vid.play().catch(() => {});
    } else {
      vid.pause();
    }
  }, [sourceKind, isPlaying, trimStartSec, trimEndSec, exportingMode]);

  // Live 512x512 Canvas animation loop for GIF & Video (supports both Kanvas & Chat preview modes)
  useEffect(() => {
    if (!media || sourceKind === "photo") return;
    let rafId = 0;
    let lastTs = performance.now();
    let gifElapsed = Math.max(0, playheadSec - trimStartSec);

    if (!silhouetteScratchRef.current) {
      silhouetteScratchRef.current = document.createElement("canvas");
    }

    const paintToMountedCanvases = (
      source: CanvasImageSource,
      srcW: number,
      srcH: number,
      hasAlpha: boolean
    ) => {
      const targetMain = mainCanvasRef.current;
      const targetChat = chatCanvasRef.current;
      if (targetMain) {
        const ctx = targetMain.getContext("2d");
        if (ctx) {
          drawStyledStickerFrame(ctx, source, srcW, srcH, animatedStyle, {
            hasSourceTransparency: hasAlpha,
            silhouetteScratch: silhouetteScratchRef.current ?? undefined,
          });
        }
      }
      if (targetChat) {
        const chatCtx = targetChat.getContext("2d");
        if (chatCtx) {
          if (targetMain) {
            chatCtx.clearRect(0, 0, 512, 512);
            chatCtx.drawImage(targetMain, 0, 0, 512, 512);
          } else {
            drawStyledStickerFrame(chatCtx, source, srcW, srcH, animatedStyle, {
              hasSourceTransparency: hasAlpha,
              silhouetteScratch: silhouetteScratchRef.current ?? undefined,
            });
          }
        }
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
        paintToMountedCanvases(chosen.canvas, decodedGif.width, decodedGif.height, decodedGif.hasTransparency);
        if (isPlaying) {
          setPlayheadSec(trimStartSec + gifElapsed);
        }
      } else if (sourceKind === "video" && videoElRef.current) {
        const vid = videoElRef.current;
        if (vid.readyState >= 2) {
          if (vid.currentTime >= trimEndSec - 0.02 || vid.currentTime < trimStartSec - 0.05) {
            vid.currentTime = trimStartSec;
          }
          paintToMountedCanvases(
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
    previewMode,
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

  const handleResetEdits = useCallback(() => {
    setCutoutSource(null);
    setTopText("");
    setBottomText("");
    setStrokeColor("#FFFFFF");
    setTextColor("#F2F0EB");
    setFitMode("contain");
    if (sourceKind === "photo") {
      setAutoCutout(true);
      setPadding(28);
      setStrokeWidth(14);
    } else if (sourceKind === "gif") {
      setPadding(16);
      setCornerRadius(decodedGif?.hasTransparency ? 0 : 24);
      setStrokeWidth(10);
      setTrimStartSec(0);
      setTrimEndSec(Math.min(sourceDuration, 8));
    } else {
      setPadding(16);
      setCornerRadius(32);
      setStrokeWidth(12);
      setTrimStartSec(0);
      setTrimEndSec(Math.min(sourceDuration, 6));
    }
    setHasUnsavedChanges(false);
    setError(null);
  }, [decodedGif?.hasTransparency, sourceDuration, sourceKind]);

  const handleExportSingleWebp = useCallback(async (): Promise<boolean> => {
    if (!media) return false;
    setError(null);
    setWaNotice(null);

    if (sourceKind === "photo") {
      if (!stickerPreviewUrl || !stickerBlob) return false;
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
      setWaNotice(`Stiker WebP berhasil disimpan (${formatBytes(stickerBytes)}).`);
      setHasUnsavedChanges(false);
      return true;
    }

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
  }, [media, sourceKind, stickerPreviewUrl, stickerBlob, stickerBytes, onExportComplete, ensureAnimatedWebpBuilt]);

  const handleExportPackZip = useCallback(async (): Promise<boolean> => {
    if (pack.length === 0) {
      setError("Belum ada stiker di dalam paket untuk diekspor.");
      return false;
    }
    setError(null);
    setWaNotice(null);
    setExportingMode("pack");
    try {
      const zip = new JSZip();
      for (const item of pack) {
        zip.file(item.name, item.blob);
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
        originalBytes: pack.reduce((s, p) => s + p.sizeBytes, 0),
        outputBytes: zipBlob.size,
        dataUrl: "",
        createdAt: Date.now(),
      });
      setWaNotice(`Arsip paket ${fileName} (${pack.length} stiker) berhasil disimpan.`);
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
        setJustAddedToPack(true);
        setTimeout(() => setJustAddedToPack(false), 1800);
        setWaNotice(`Stiker ditambahkan ke paket aplikasi (${formatBytes(stickerBytes)}). Total ${updated.length} stiker.`);
        return true;
      }

      setExportingMode("pack");
      setExportProgress(10);
      const webpBuilt = await ensureAnimatedWebpBuilt();
      if (!webpBuilt) return false;

      const idx = pack.length + 1;
      const newItem: StickerItem = {
        id: `stk-${Date.now()}`,
        name: `sticker_${String(idx).padStart(2, "0")}.webp`,
        previewDataUrl: webpBuilt.url,
        blob: webpBuilt.blob,
        sizeBytes: webpBuilt.bytes,
        isAnimated: true,
      };

      const updated = [...pack, newItem];
      setPack(updated);
      await savePersistedStickerPack({
        packName,
        stickers: updated,
      });
      setHasUnsavedChanges(false);
      setJustAddedToPack(true);
      setTimeout(() => setJustAddedToPack(false), 1800);
      setWaNotice(
        `Stiker animasi (${formatBytes(webpBuilt.bytes)}) tersimpan permanen di paket aplikasi. Total ${updated.length} stiker.`
      );
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menambahkan stiker ke paket aplikasi.");
      return false;
    } finally {
      setExportingMode(null);
      setExportProgress(0);
    }
  }, [media, sourceKind, stickerPreviewUrl, stickerBlob, stickerBytes, pack, packName, ensureAnimatedWebpBuilt]);

  const handleDeleteStickerFromPack = useCallback(async (id: string) => {
    setError(null);
    try {
      const updated = await removeStickerFromPersistedPack(id);
      setPack(updated);
    } catch {
      setPack((p) => p.filter((x) => x.id !== id));
    }
  }, []);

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
    setError(null);
    await clearPersistedStickerPack();
    setPack([]);
    setWaNotice("Daftar paket stiker telah dikosongkan.");
  }, []);

  const handleSaveBeforeExit = useCallback(async (): Promise<boolean> => {
    return await handleAddToPack();
  }, [handleAddToPack]);

  const handleDiscard = useCallback(() => {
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

  // Only trigger exit guard if the current active canvas has unsaved edits not yet added to the pack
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
    setErrorNeedsSettings(false);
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
      setErrorNeedsSettings(isAiSettingsError(err));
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

  // Zero-state when no active media is loaded
  if (!media) {
    return (
      <div className="flex-1 flex flex-col min-h-0 overflow-y-auto studio-dot-grid p-4 sm:p-6 space-y-6">
        <MediaDropPrompt
          mode="sticker"
          title="Studio Stiker WhatsApp (Foto & Animasi)"
          description="Buat stiker foto 512×512 transparan maupun stiker animasi tanpa suara dari GIF atau potongan video (otomatis ≤ 500 KB), lalu simpan langsung ke paket WhatsApp Anda."
          onMediaLoaded={onMediaChange}
        />

        {pack.length > 0 && (
          <section className="w-full max-w-2xl mx-auto rounded-xl border border-[#2A2E35] bg-[#181A1E] p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-[#2A2E35] pb-3">
              <div>
                <h3 className="text-sm font-semibold text-[#F2F0EB]">
                  Paket Stiker Tersimpan ({pack.length})
                </h3>
                <p className="text-xs text-[#8E939E]">
                  Otomatis tersimpan di aplikasi · Siap ditambah atau diekspor kapan saja
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleClearPack()}
                className="min-h-[36px] px-2.5 rounded-lg text-xs text-[#8E939E] hover:text-[#DC3E3E] flex items-center gap-1.5 shrink-0 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Kosongkan
              </button>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="zero-pack-name" className="block text-xs text-[#8E939E]">
                Nama Paket Stiker WhatsApp
              </label>
              <input
                id="zero-pack-name"
                type="text"
                value={packName}
                onChange={(e) => handlePackNameChange(e.target.value)}
                placeholder="Atelier Frame Stickers"
                className="w-full min-h-[40px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB] focus:outline-none focus:border-[#2E9E66]"
              />
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {pack.map((item, idx) => (
                <div
                  key={item.id}
                  className="relative group aspect-square rounded-lg bg-[#111214] border border-[#2A2E35] p-1.5 flex flex-col justify-between"
                  title={`${item.name} · ${formatBytes(item.sizeBytes)}`}
                >
                  <div className="flex-1 min-h-0 flex items-center justify-center">
                    <img
                      src={item.previewDataUrl}
                      alt={item.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div className="shrink-0 pt-0.5 text-[10px] font-mono-tabular text-[#8E939E] truncate text-center leading-none">
                    #{idx + 1} · {item.isAnimated ? "Anim" : "Foto"}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteStickerFromPack(item.id)}
                    aria-label="Hapus stiker dari paket"
                    className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-[#111214] border border-[#2A2E35] text-[#8E939E] hover:text-[#DC3E3E] flex items-center justify-center"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>

            {error && (
              <AiErrorBanner
                message={error}
                showSettingsAction={errorNeedsSettings}
                onOpenAiSettings={onOpenAiSettings}
              />
            )}
            {waNotice && (
              <div className="p-3 rounded-lg bg-[#2E9E66]/15 border border-[#2E9E66]/40 text-xs text-[#F2F0EB] flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#2E9E66] shrink-0 mt-0.5" />
                <span className="leading-relaxed">{waNotice}</span>
              </div>
            )}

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
                className="min-h-[44px] px-4 rounded-xl bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <Package className="w-4 h-4 text-[#E85D2A]" />
                Ekspor ZIP ({pack.length})
              </button>
            </div>
          </section>
        )}
      </div>
    );
  }

  const EDITOR_TABS: { id: StickerEditorTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: "media", label: "Edit Media", icon: Scissors },
    { id: "style", label: "Gaya & Teks", icon: Palette },
    { id: "pack", label: `Paket (${pack.length})`, icon: Package },
  ];

  const renderTabPanelContent = () => {
    switch (activeTab) {
      case "media":
        return (
          <div className="space-y-4">
            {sourceKind === "photo" ? (
              <>
                <button
                  type="button"
                  disabled={aiLoading}
                  onClick={() => void handleAiStickerCutout()}
                  className="w-full min-h-[44px] px-4 rounded-lg border border-[#E85D2A]/60 bg-[#E85D2A]/12 hover:bg-[#E85D2A]/20 text-xs font-semibold text-[#F2F0EB] flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
                >
                  {aiLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[#E85D2A]" />
                  ) : (
                    <Wand2 className="w-4 h-4 text-[#E85D2A]" />
                  )}
                  Potong Stiker Bersih (AI)
                </button>

                <label className="flex items-center justify-between gap-3 min-h-[44px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB] cursor-pointer">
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

                <p className="text-xs text-[#8E939E] leading-relaxed">
                  Mode stiker foto otomatis dirender ke kanvas transparan 512×512 WebP agar siap langsung dipasang di WhatsApp (batas ≤ 100 KB).
                </p>
              </>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#F2F0EB]">Potong Durasi Animasi</span>
                  <span className="font-mono-tabular text-xs text-[#8E939E]">
                    {formatSec(trimStartSec)} – {formatSec(trimEndSec)} ({formatSec(selectedSegDur)})
                  </span>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  {[
                    { label: "3d", max: 3 },
                    { label: "5d", max: 5 },
                    { label: "8d", max: 8 },
                    { label: "Utuh", max: Math.min(8, sourceDuration) },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => applyQuickTrim(preset.max)}
                      className="min-h-[38px] rounded-md bg-[#111214] hover:bg-[#202328] border border-[#2A2E35] text-xs font-medium text-[#F2F0EB] whitespace-nowrap"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="space-y-3">
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-[#8E939E]">Titik Mulai</span>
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
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-[#8E939E]">Titik Akhir</span>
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

                <p className="text-xs text-[#8E939E] leading-relaxed">
                  GIF dan video diproses menjadi stiker animasi Animated WebP tanpa suara (maks. 8 detik dan ukuran otomatis dikompres ≤ 500 KB sesuai standar WhatsApp).
                </p>
              </>
            )}
          </div>
        );

      case "style":
        return (
          <div className="space-y-3.5">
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
                      className={`min-h-[38px] rounded text-xs font-medium whitespace-nowrap ${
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
                      className={`min-h-[38px] rounded text-xs font-medium whitespace-nowrap ${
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
                    aria-label={`Pilih warna garis ${c}`}
                    className={`w-7 h-7 rounded-full border transition-transform ${
                      strokeColor === c ? "border-[#E85D2A] scale-110" : "border-[#2A2E35]"
                    }`}
                  />
                ))}
                <input
                  type="color"
                  value={strokeColor}
                  aria-label="Pilih warna garis kustom"
                  onChange={(e) => {
                    setStrokeColor(e.target.value);
                    setHasUnsavedChanges(true);
                  }}
                  className="w-8 h-7 rounded bg-transparent border border-[#2A2E35]"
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

            <div className="space-y-2 pt-1 border-t border-[#2A2E35]">
              <input
                type="text"
                value={topText}
                onChange={(e) => {
                  setTopText(e.target.value);
                  setHasUnsavedChanges(true);
                }}
                placeholder="Teks atas stiker..."
                className="w-full min-h-[40px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB] focus:outline-none focus:border-[#E85D2A]"
              />
              <input
                type="text"
                value={bottomText}
                onChange={(e) => {
                  setBottomText(e.target.value);
                  setHasUnsavedChanges(true);
                }}
                placeholder="Teks bawah stiker..."
                className="w-full min-h-[40px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB] focus:outline-none focus:border-[#E85D2A]"
              />
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#8E939E]">Warna Teks</span>
                <input
                  type="color"
                  value={textColor}
                  aria-label="Warna teks stiker"
                  onChange={(e) => {
                    setTextColor(e.target.value);
                    setHasUnsavedChanges(true);
                  }}
                  className="w-8 h-7 rounded bg-transparent border border-[#2A2E35]"
                />
              </div>
            </div>
          </div>
        );

      case "pack":
        return (
          <div className="space-y-3.5">
            <div className="space-y-1.5">
              <label htmlFor="wa-pack-name" className="block text-xs text-[#8E939E]">
                Nama Paket Stiker WhatsApp
              </label>
              <input
                id="wa-pack-name"
                type="text"
                value={packName}
                onChange={(e) => handlePackNameChange(e.target.value)}
                placeholder="Atelier Frame Stickers"
                className="w-full min-h-[40px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB] focus:outline-none focus:border-[#2E9E66]"
              />
            </div>

            <div className="flex items-center justify-between text-xs text-[#8E939E]">
              <span>
                {packValidation.valid
                  ? `Siap dipasang · ${pack.length} stiker`
                  : `Syarat WA: ${pack.length}/3 stiker minimal`}
              </span>
              {pack.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleClearPack()}
                  className="text-xs text-[#8E939E] hover:text-[#DC3E3E] whitespace-nowrap"
                >
                  Kosongkan
                </button>
              )}
            </div>

            {pack.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#2A2E35] bg-[#111214] p-4 text-center space-y-2">
                <p className="text-xs text-[#8E939E] leading-relaxed">
                  Paket masih kosong. Ketuk <strong className="text-[#F2F0EB]">+ Paket</strong> di bilah atas untuk menyimpan stiker ini ke aplikasi.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-4 gap-2">
                {pack.map((item, idx) => (
                  <div
                    key={item.id}
                    className="relative group aspect-square rounded-lg bg-[#111214] border border-[#2A2E35] p-1 flex flex-col justify-between"
                    title={`${item.name} · ${formatBytes(item.sizeBytes)}`}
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
                      #{idx + 1} · {item.isAnimated ? "Anim" : "Foto"}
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
            )}

            <div className="space-y-2 pt-1 border-t border-[#2A2E35]">
              <button
                type="button"
                disabled={busyExport}
                onClick={() => void handleAddToWhatsApp()}
                className={`w-full min-h-[44px] px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap transition-colors ${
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

              {pack.length > 0 && (
                <button
                  type="button"
                  disabled={busyExport}
                  onClick={() => void handleExportPackZip()}
                  className="w-full min-h-[42px] px-4 rounded-xl bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <Package className="w-4 h-4 text-[#E85D2A]" />
                  Ekspor ZIP ({pack.length})
                </button>
              )}
            </div>
          </div>
        );
    }
  };

  return (
    <div className="h-[100dvh] lg:h-[calc(100dvh-3.5rem)] flex flex-col bg-[#111214] overflow-hidden">
      {/* Offscreen muted video driver for silent animated sticker preview */}
      {sourceKind === "video" && (
        <video
          ref={videoElRef}
          src={media.dataUrl}
          playsInline
          muted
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

      {/* Top Studio Editor Bar (Matching PhotoStudio layout) */}
      <header
        className="shrink-0 border-b border-[#2A2E35] bg-[#181A1E] px-2.5 sm:px-4"
        style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
      >
        <div className="h-[54px] flex items-center justify-between gap-2">
          {/* Left: Back + Reset */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => (onBack ? onBack() : onMediaChange(null))}
              aria-label="Kembali"
              className="w-10 h-10 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] flex items-center justify-center text-[#F2F0EB] active:scale-95 transition-transform"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            {hasUnsavedChanges && (
              <button
                type="button"
                onClick={handleResetEdits}
                aria-label="Reset perubahan stiker"
                title="Reset"
                className="w-10 h-10 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] flex items-center justify-center text-[#8E939E] hover:text-[#F2F0EB] active:scale-95 transition-transform"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Center Desktop Metadata (Unboxed typographic separators) */}
          <div className="hidden md:flex items-center gap-2.5 min-w-0 text-xs text-[#8E939E]">
            <span className="truncate max-w-[200px] text-[#F2F0EB] font-medium">{media.name}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular shrink-0">
              {sourceKind === "photo"
                ? `512×512 · ${formatBytes(stickerBytes)}`
                : `Animasi ${formatSec(selectedSegDur)}`}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular shrink-0">Paket {pack.length}</span>
          </div>

          {/* Right: Ganti + Tambah ke Paket + Ekspor */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                confirmIfDirty ? confirmIfDirty(() => onMediaChange(null)) : onMediaChange(null)
              }
              aria-label="Ganti Media"
              className="h-10 px-2.5 sm:px-3 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-medium text-[#F2F0EB] flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#8E939E]" />
              <span className="hidden sm:inline">Ganti</span>
            </button>

            <button
              type="button"
              disabled={busyExport || decodingMedia || (sourceKind === "photo" && !stickerPreviewUrl)}
              onClick={() => void handleAddToPack()}
              className="h-10 px-3 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 active:scale-[0.98] transition-all"
            >
              {exportingMode === "pack" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E85D2A]" />
              ) : justAddedToPack ? (
                <Check className="w-3.5 h-3.5 text-[#2E9E66]" />
              ) : (
                <Plus className="w-3.5 h-3.5 text-[#E85D2A]" />
              )}
              <span>Paket ({pack.length})</span>
            </button>

            <button
              type="button"
              disabled={busyExport}
              onClick={() => setExportOpen(true)}
              className="h-10 px-3.5 sm:px-4 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] font-semibold text-xs sm:text-sm flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 active:scale-[0.98] transition-all"
            >
              <Download className="w-4 h-4" />
              Ekspor
            </button>
          </div>
        </div>
      </header>

      {/* Main Editor Body: Single Centered Canvas + Responsive Tool Deck */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Single Central Canvas Stage */}
        <div className="relative flex-1 min-h-0 flex flex-col items-center justify-center bg-[#111214] studio-dot-grid p-3 sm:p-6 overflow-y-auto">
          {/* Preview View Switcher */}
          <div className="mb-3 sm:mb-4 flex items-center justify-center gap-2 flex-wrap">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#181A1E] border border-[#2A2E35]">
              <button
                type="button"
                onClick={() => setPreviewMode("canvas")}
                className={`min-h-[34px] px-3 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  previewMode === "canvas" ? "bg-[#202328] text-[#F2F0EB]" : "text-[#8E939E] hover:text-[#F2F0EB]"
                }`}
              >
                Kanvas 512×512
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode("chat")}
                className={`min-h-[34px] px-3 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  previewMode === "chat" ? "bg-[#202328] text-[#F2F0EB]" : "text-[#8E939E] hover:text-[#F2F0EB]"
                }`}
              >
                Chat WA
              </button>
            </div>

            {previewMode === "chat" && (
              <div className="flex items-center gap-1 p-1 rounded-lg bg-[#181A1E] border border-[#2A2E35]">
                <button
                  type="button"
                  onClick={() => setChatTheme("dark")}
                  className={`min-h-[34px] px-2.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    chatTheme === "dark" ? "bg-[#202328] text-[#F2F0EB]" : "text-[#8E939E] hover:text-[#F2F0EB]"
                  }`}
                >
                  Gelap
                </button>
                <button
                  type="button"
                  onClick={() => setChatTheme("light")}
                  className={`min-h-[34px] px-2.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    chatTheme === "light" ? "bg-[#202328] text-[#F2F0EB]" : "text-[#8E939E] hover:text-[#F2F0EB]"
                  }`}
                >
                  Terang
                </button>
              </div>
            )}
          </div>

          {/* Active Single Preview Container */}
          {previewMode === "canvas" ? (
            <div className="w-full max-w-[300px] sm:max-w-[380px] space-y-3">
              <div className="relative aspect-square rounded-xl border border-[#2A2E35] alpha-checkerboard p-4 flex items-center justify-center overflow-hidden shadow-2xl">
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
                  <span className={stickerBytes > 100_000 ? "text-[#DC3E3E]" : "text-[#2E9E66]"}>
                    {stickerBytes > 100_000 ? "· Melebihi 100 KB" : "· Lolos ≤ 100 KB WA"}
                  </span>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2 px-1">
                  <button
                    type="button"
                    onClick={() => setIsPlaying((p) => !p)}
                    className="min-h-[38px] px-3 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-medium text-[#F2F0EB] flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {isPlaying ? <Pause className="w-3.5 h-3.5 text-[#E85D2A]" /> : <Play className="w-3.5 h-3.5 text-[#E85D2A]" />}
                    {isPlaying ? "Jeda" : "Putar"}
                  </button>
                  <span className="font-mono-tabular text-xs text-[#8E939E]">
                    {formatSec(playheadSec)} / {formatSec(selectedSegDur)}
                    {animatedWebpInfo ? ` · ${formatBytes(animatedWebpInfo.bytes)}` : ""}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="w-full max-w-[360px] space-y-3">
              <div
                className={`rounded-2xl border border-[#2A2E35] p-5 space-y-3 shadow-2xl ${
                  chatTheme === "dark" ? "bg-[#0B141A]" : "bg-[#EFEAE2]"
                }`}
              >
                <div
                  className={`max-w-[82%] rounded-xl px-3.5 py-2 text-xs ${
                    chatTheme === "dark" ? "bg-[#202328] text-[#E9EDEF]" : "bg-white text-[#111B21]"
                  }`}
                >
                  {sourceKind === "photo" ? "Kirim paket stiker barunya!" : "Kirim stiker animasinya!"}
                </div>

                <div className="flex justify-end">
                  <div className="relative w-44 h-44 flex items-center justify-center">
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
                  {sourceKind !== "photo" ? (
                    <button
                      type="button"
                      onClick={() => setIsPlaying((p) => !p)}
                      className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap ${
                        chatTheme === "dark"
                          ? "bg-[#202C33] border-[#2A3942] text-[#E9EDEF]"
                          : "bg-white border-[#D1D7DB] text-[#111B21]"
                      }`}
                    >
                      {isPlaying ? <Pause className="w-3.5 h-3.5 text-[#E85D2A]" /> : <Play className="w-3.5 h-3.5 text-[#E85D2A]" />}
                      {isPlaying ? "Jeda" : "Putar"}
                    </button>
                  ) : (
                    <span />
                  )}
                  <span
                    className={`text-[11px] font-mono-tabular ${
                      chatTheme === "dark" ? "text-[#8696A0]" : "text-[#667781]"
                    }`}
                  >
                    20:14 ✓✓
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Tool Controls Deck (Bottom Sheet on Mobile, Right Studio Panel on Desktop) */}
        <aside
          className="shrink-0 w-full lg:w-[368px] border-t lg:border-t-0 lg:border-l border-[#2A2E35] bg-[#14161A] lg:bg-[#181A1E] flex flex-col lg:min-h-0"
          style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
        >
          {/* Desktop Top Tab Selector */}
          <div className="hidden lg:grid grid-cols-3 gap-1 p-2.5 border-b border-[#2A2E35] bg-[#111214] shrink-0">
            {EDITOR_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`min-h-[38px] px-2 rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                    active
                      ? "bg-[#E85D2A]/15 border border-[#E85D2A]/60 text-[#F2F0EB]"
                      : "border border-transparent text-[#8E939E] hover:text-[#F2F0EB] hover:bg-[#181A1E]"
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 ${active ? "text-[#E85D2A]" : ""}`} />
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Inline Error / Success Feedback & Progress Bar */}
          {(error || waNotice || exportingMode) && (
            <div className="px-3.5 pt-2.5 lg:px-4 lg:pt-3 space-y-2 shrink-0">
              {exportingMode && (
                <div className="space-y-1.5 p-2.5 rounded-lg bg-[#111214] border border-[#2A2E35]">
                  <div className="flex justify-between text-xs text-[#F2F0EB]">
                    <span>
                      {exportingMode === "webp"
                        ? "Mengompres Animated WebP ≤ 500 KB..."
                        : "Menyimpan ke paket aplikasi..."}
                    </span>
                    <span className="font-mono-tabular text-[#E85D2A]">{exportProgress}%</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[#202328] overflow-hidden">
                    <div
                      className="h-full bg-[#E85D2A] transition-all duration-150"
                      style={{ width: `${Math.max(8, exportProgress)}%` }}
                    />
                  </div>
                </div>
              )}

              {error && (
                <AiErrorBanner
                  message={error}
                  showSettingsAction={errorNeedsSettings}
                  onOpenAiSettings={onOpenAiSettings}
                />
              )}

              {waNotice && (
                <div className="p-2.5 rounded-lg bg-[#2E9E66]/15 border border-[#2E9E66]/40 text-xs text-[#F2F0EB] flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#2E9E66] shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{waNotice}</span>
                </div>
              )}
            </div>
          )}

          {/* Active Tool Control Panel */}
          <div className="px-3.5 py-3 lg:p-4 max-h-[34dvh] lg:max-h-none overflow-y-auto lg:flex-1">
            {renderTabPanelContent()}
          </div>

          {/* Mobile Bottom Icon Tab Strip */}
          <nav
            aria-label="Alat pembuat stiker"
            className="lg:hidden flex items-center justify-between gap-1 px-2 py-1 border-t border-[#2A2E35] bg-[#111214]"
          >
            {EDITOR_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex-1 min-h-[52px] px-1.5 rounded-lg flex flex-col items-center justify-center gap-1 transition-colors ${
                    active ? "text-[#E85D2A]" : "text-[#8E939E] hover:text-[#F2F0EB]"
                  }`}
                >
                  <Icon className="w-[18px] h-[18px]" />
                  <span className="text-[11px] font-medium whitespace-nowrap">{tab.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>
      </div>

      {/* Unified Export Modal Sheet */}
      {exportOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#111214]/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 touch-none overscroll-none"
          onClick={() => !busyExport && setExportOpen(false)}
        >
          <div
            data-modal-scroll="true"
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto overscroll-contain touch-pan-y rounded-t-2xl sm:rounded-2xl border border-[#2A2E35] bg-[#181A1E] p-4 sm:p-5 space-y-4 shadow-2xl"
            style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))" }}
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-[#F2F0EB]">Ekspor Stiker & Paket</h3>
                <p className="text-xs text-[#8E939E] font-mono-tabular">
                  {sourceKind === "photo"
                    ? `Stiker Foto · ${formatBytes(stickerBytes)}`
                    : `Stiker Animasi · Durasi ${formatSec(selectedSegDur)}`}
                </p>
              </div>
              <button
                type="button"
                disabled={busyExport}
                onClick={() => setExportOpen(false)}
                aria-label="Tutup dialog ekspor"
                className="w-10 h-10 rounded-lg border border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {exportingMode && (
              <div className="space-y-1.5 p-3 rounded-lg bg-[#111214] border border-[#2A2E35]">
                <div className="flex justify-between text-xs text-[#F2F0EB]">
                  <span>
                    {exportingMode === "webp"
                      ? "Mengompres Animated WebP ≤ 500 KB..."
                      : "Menyiapkan berkas paket..."}
                  </span>
                  <span className="font-mono-tabular text-[#E85D2A]">{exportProgress}%</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-[#202328] overflow-hidden">
                  <div
                    className="h-full bg-[#E85D2A] transition-all duration-150"
                    style={{ width: `${Math.max(8, exportProgress)}%` }}
                  />
                </div>
              </div>
            )}

            {error && (
              <AiErrorBanner
                message={error}
                showSettingsAction={errorNeedsSettings}
                onOpenAiSettings={onOpenAiSettings}
              />
            )}

            {waNotice && (
              <div className="p-3 rounded-lg bg-[#2E9E66]/15 border border-[#2E9E66]/40 text-xs text-[#F2F0EB] flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#2E9E66] shrink-0 mt-0.5" />
                <span className="leading-relaxed">{waNotice}</span>
              </div>
            )}

            {/* Option 1: Export WhatsApp Pack */}
            <div className="space-y-2.5 rounded-xl bg-[#111214] border border-[#2A2E35] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#F2F0EB]">
                  Paket WhatsApp ({pack.length} stiker)
                </span>
                <span className="text-xs font-mono-tabular text-[#8E939E]">
                  {packValidation.valid ? "Siap ekspor" : `Min. 3 stiker`}
                </span>
              </div>

              <button
                type="button"
                disabled={busyExport}
                onClick={() => void handleAddToWhatsApp()}
                className={`w-full min-h-[44px] px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap transition-colors ${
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busyExport || decodingMedia || (sourceKind === "photo" && !stickerPreviewUrl)}
                  onClick={() => void handleAddToPack()}
                  className="min-h-[40px] px-3 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-medium text-[#F2F0EB] flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5 text-[#E85D2A]" />
                  Masukkan Stiker Ini
                </button>
                <button
                  type="button"
                  disabled={busyExport || pack.length === 0}
                  onClick={() => void handleExportPackZip()}
                  className="min-h-[40px] px-3 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-medium text-[#F2F0EB] flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-40"
                >
                  <Package className="w-3.5 h-3.5 text-[#E85D2A]" />
                  Unduh Paket (.zip)
                </button>
              </div>
            </div>

            {/* Option 2: Single WebP Export */}
            <button
              type="button"
              disabled={busyExport || decodingMedia || (sourceKind === "photo" && !stickerPreviewUrl)}
              onClick={() => void handleExportSingleWebp()}
              className="w-full min-h-[46px] px-4 rounded-xl bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              {sourceKind === "photo" ? "Simpan Stiker Ini (.webp)" : "Simpan Animated WebP (.webp)"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
