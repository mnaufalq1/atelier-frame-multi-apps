import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Aperture,
  ArrowLeft,
  Ban,
  BarChart2,
  Check,
  Columns2,
  Crop,
  Download,
  FlipHorizontal,
  FlipVertical,
  Frame,
  Loader2,
  Redo2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Trash2,
  Type,
  Undo2,
  Wand2,
  X,
} from "lucide-react";
import { MediaDropPrompt } from "../MediaDropPrompt";
import { PhotoCropOverlay } from "./PhotoCropOverlay";
import { useBodyScrollLock } from "../../hooks/useBodyScrollLock";
import {
  DEFAULT_PHOTO_GRADE,
  renderPhotoFilterThumbnails,
  renderPhotoStudioGrade,
} from "../../services/imageEngine";
import { AiErrorBanner } from "../AiErrorBanner";
import {
  formatBytes,
  isAiSettingsError,
  requestAiAnalysis,
  triggerFileDownload,
} from "../../services/runtimeBridge";
import {
  EditorExitGuard,
  ExportJob,
  PhotoCropRect,
  PhotoFrameStyle,
  PhotoGradeState,
  PhotoLutId,
  WorkspaceMedia,
} from "../../types/studio";

interface PhotoStudioProps {
  media: WorkspaceMedia | null;
  onMediaChange: (m: WorkspaceMedia | null) => void;
  onExportComplete: (job: ExportJob) => void;
  onBack?: () => void;
  onOpenAiSettings?: () => void;
  registerExitGuard?: (guard: EditorExitGuard | null) => void;
  confirmIfDirty?: (action: () => void) => void;
}

type EditorTabId = "filter" | "adjust" | "crop" | "ai" | "text" | "frame";
type FilterCategoryId = "all" | "film" | "mood" | "bright" | "mono";
type AdjustParamKey =
  | "exposure"
  | "contrast"
  | "highlights"
  | "shadows"
  | "saturation"
  | "warmth"
  | "vignette"
  | "sharpness";

const LUT_PRESETS: Array<{ id: PhotoLutId; label: string; category: Exclude<FilterCategoryId, "all"> }> = [
  { id: "portra", label: "Portra", category: "film" },
  { id: "kodak", label: "Kodak", category: "film" },
  { id: "fuji", label: "Fuji Matte", category: "film" },
  { id: "retro70", label: "Retro 70", category: "film" },
  { id: "cine", label: "Cine Teal", category: "mood" },
  { id: "editorial", label: "Editorial", category: "mood" },
  { id: "sunset", label: "Senja", category: "bright" },
  { id: "coastal", label: "Pesisir", category: "bright" },
  { id: "silver", label: "Monokrom", category: "mono" },
  { id: "noir", label: "Noir", category: "mono" },
];

const ALL_LUT_IDS: PhotoLutId[] = LUT_PRESETS.map((p) => p.id);

const FILTER_CATEGORIES: Array<{ id: FilterCategoryId; label: string }> = [
  { id: "all", label: "Semua" },
  { id: "film", label: "Film" },
  { id: "mood", label: "Mood" },
  { id: "bright", label: "Cerah" },
  { id: "mono", label: "Monokrom" },
];

const ADJUST_CONTROLS: Array<{ key: AdjustParamKey; label: string; min: number; max: number }> = [
  { key: "exposure", label: "Cahaya", min: -80, max: 80 },
  { key: "contrast", label: "Kontras", min: -80, max: 80 },
  { key: "highlights", label: "Sorotan", min: -80, max: 80 },
  { key: "shadows", label: "Bayangan", min: -80, max: 80 },
  { key: "saturation", label: "Saturasi", min: -100, max: 100 },
  { key: "warmth", label: "Hangat", min: -80, max: 80 },
  { key: "vignette", label: "Vinyet", min: 0, max: 100 },
  { key: "sharpness", label: "Tajam", min: 0, max: 100 },
];

const CROP_RATIOS: Array<{ id: PhotoGradeState["aspectCrop"]; label: string }> = [
  { id: "free", label: "Bebas" },
  { id: "1:1", label: "1:1" },
  { id: "4:3", label: "4:3" },
  { id: "16:9", label: "16:9" },
  { id: "3:4", label: "3:4" },
  { id: "9:16", label: "9:16" },
];

const TEXT_COLORS = ["#F2F0EB", "#111214", "#E85D2A", "#F2B705", "#2E9E66"];

const FRAME_STYLES: Array<{ id: PhotoFrameStyle; label: string; swatch: string }> = [
  { id: "none", label: "Tanpa", swatch: "#111214" },
  { id: "gallery-white", label: "Putih Galeri", swatch: "#F4F3EF" },
  { id: "darkroom-black", label: "Darkroom", swatch: "#0D0E10" },
  { id: "warm-cream", label: "Krem Editorial", swatch: "#EAE3D5" },
  { id: "polaroid", label: "Polaroid", swatch: "#F6F5F1" },
];

const EDITOR_TABS: Array<{ id: EditorTabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "filter", label: "Filter", icon: Aperture },
  { id: "adjust", label: "Sesuaikan", icon: SlidersHorizontal },
  { id: "crop", label: "Potong", icon: Crop },
  { id: "ai", label: "AI Warna", icon: Wand2 },
  { id: "text", label: "Teks", icon: Type },
  { id: "frame", label: "Bingkai", icon: Frame },
];

function cloneGrade(g: PhotoGradeState): PhotoGradeState {
  return {
    ...g,
    cropRect: g.cropRect ? { ...g.cropRect } : { x: 0, y: 0, width: 1, height: 1 },
    textOverlay: g.textOverlay ? { ...g.textOverlay } : { ...DEFAULT_PHOTO_GRADE.textOverlay! },
  };
}

function isGradeDefault(g: PhotoGradeState): boolean {
  return JSON.stringify(cloneGrade(g)) === JSON.stringify(cloneGrade(DEFAULT_PHOTO_GRADE));
}

function computeCenteredAspectCrop(
  aspect: PhotoGradeState["aspectCrop"],
  rotatedW: number,
  rotatedH: number
): PhotoCropRect {
  if (aspect === "free" || rotatedW <= 0 || rotatedH <= 0) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }
  const [arW, arH] = aspect.split(":").map(Number);
  if (!arW || !arH) return { x: 0, y: 0, width: 1, height: 1 };
  const targetRatio = arW / arH;
  const imgRatio = rotatedW / rotatedH;

  if (imgRatio > targetRatio) {
    const w = Math.max(0.08, Math.min(1, targetRatio / imgRatio));
    return { x: (1 - w) / 2, y: 0, width: w, height: 1 };
  }
  const h = Math.max(0.08, Math.min(1, imgRatio / targetRatio));
  return { x: 0, y: (1 - h) / 2, width: 1, height: h };
}

export const PhotoStudio: React.FC<PhotoStudioProps> = ({
  media,
  onMediaChange,
  onExportComplete,
  onBack,
  onOpenAiSettings,
  registerExitGuard,
  confirmIfDirty,
}) => {
  const [history, setHistory] = useState<{
    past: PhotoGradeState[];
    present: PhotoGradeState;
    future: PhotoGradeState[];
  }>(() => ({
    past: [],
    present: cloneGrade(DEFAULT_PHOTO_GRADE),
    future: [],
  }));
  const [draftGrade, setDraftGrade] = useState<PhotoGradeState | null>(null);
  const activeGrade = draftGrade ?? history.present;

  const [activeTab, setActiveTab] = useState<EditorTabId>("filter");
  const [filterCategory, setFilterCategory] = useState<FilterCategoryId>("all");
  const [selectedAdjustKey, setSelectedAdjustKey] = useState<AdjustParamKey>("exposure");
  const [showMobileHistogram, setShowMobileHistogram] = useState(false);

  const [format, setFormat] = useState<"png" | "jpeg" | "webp">("jpeg");
  const [quality, setQuality] = useState(92);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  useBodyScrollLock(exportOpen);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [neutralBeforeUrl, setNeutralBeforeUrl] = useState<string | null>(null);
  const [filterThumbs, setFilterThumbs] = useState<Record<string, string>>({});
  const [dims, setDims] = useState({ w: 0, h: 0, bytes: 0 });
  const [histogram, setHistogram] = useState<{ r: number[]; g: number[]; b: number[] }>({
    r: [],
    g: [],
    b: [],
  });

  const [compareMode, setCompareMode] = useState<"result" | "split" | "original">("result");
  const [splitPct, setSplitPct] = useState(50);
  const [splitDragging, setSplitDragging] = useState(false);

  const [aiLoading, setAiLoading] = useState(false);
  const [aiNote, setAiNote] = useState<string | null>(null);
  const [aiNoteIsError, setAiNoteIsError] = useState(false);
  const [aiNeedsSettings, setAiNeedsSettings] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
  const dragBaseGradeRef = useRef<PhotoGradeState | null>(null);
  const latestDraftRef = useRef<PhotoGradeState | null>(null);
  const idleCommitTimerRef = useRef<number | null>(null);
  const [savedGradeSignature, setSavedGradeSignature] = useState<string>(() =>
    JSON.stringify(cloneGrade(DEFAULT_PHOTO_GRADE))
  );

  // Reset editor state cleanly when a new image is loaded
  const mediaId = media?.id ?? null;
  useEffect(() => {
    setHistory({
      past: [],
      present: cloneGrade(DEFAULT_PHOTO_GRADE),
      future: [],
    });
    setDraftGrade(null);
    dragBaseGradeRef.current = null;
    latestDraftRef.current = null;
    setSavedGradeSignature(JSON.stringify(cloneGrade(DEFAULT_PHOTO_GRADE)));
    setPreviewUrl(null);
    setNeutralBeforeUrl(null);
    setFilterThumbs({});
    setAiNote(null);
    setCompareMode("result");
    setExportOpen(false);
  }, [mediaId]);

  // Measure canvas stage container for exact image fit dimensions
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !mediaId) return;
    const measure = () => {
      const style = window.getComputedStyle(el);
      const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      setStageSize({
        w: Math.max(0, el.clientWidth - padX),
        h: Math.max(0, el.clientHeight - padY),
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mediaId, activeTab, showMobileHistogram]);

  // Generate visual LUT preview thumbnails from loaded photo
  useEffect(() => {
    if (!media || media.kind !== "image") return;
    let cancelled = false;
    void renderPhotoFilterThumbnails(media.dataUrl, ALL_LUT_IDS).then((thumbs) => {
      if (!cancelled) setFilterThumbs(thumbs);
    });
    return () => {
      cancelled = true;
    };
  }, [media]);

  // Render live graded canvas preview
  const isCropTab = activeTab === "crop";
  useEffect(() => {
    if (!media || media.kind !== "image") return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void renderPhotoStudioGrade(media.dataUrl, activeGrade, format, quality, {
        maxDim: 1500,
        skipCrop: isCropTab,
      }).then((res) => {
        if (cancelled) return;
        setPreviewUrl(res.dataUrl);
        setDims({ w: res.width, h: res.height, bytes: res.estimatedBytes });
        setHistogram(res.histogram);
      });
    }, 45);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [media, activeGrade, format, quality, isCropTab]);

  // Render matching ungraded baseline when compare mode is active so crop/rotation aligns 1:1
  const transformSignature = JSON.stringify({
    r: activeGrade.rotation,
    fh: activeGrade.flipH,
    fv: activeGrade.flipV,
    ac: activeGrade.aspectCrop,
    cr: activeGrade.cropRect,
    fs: activeGrade.frameStyle,
    ft: activeGrade.frameThickness,
    fr: activeGrade.frameRounded,
  });

  useEffect(() => {
    if (!media || media.kind !== "image" || compareMode === "result" || isCropTab) return;
    let cancelled = false;
    const baseGrade: PhotoGradeState = {
      ...cloneGrade(DEFAULT_PHOTO_GRADE),
      rotation: activeGrade.rotation,
      flipH: activeGrade.flipH,
      flipV: activeGrade.flipV,
      aspectCrop: activeGrade.aspectCrop,
      cropRect: activeGrade.cropRect ? { ...activeGrade.cropRect } : { x: 0, y: 0, width: 1, height: 1 },
      frameStyle: activeGrade.frameStyle,
      frameThickness: activeGrade.frameThickness,
      frameRounded: activeGrade.frameRounded,
    };
    void renderPhotoStudioGrade(media.dataUrl, baseGrade, "jpeg", 90, {
      maxDim: 1500,
      skipCrop: false,
    }).then((res) => {
      if (!cancelled) setNeutralBeforeUrl(res.dataUrl);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media, compareMode, isCropTab, transformSignature]);

  // History helpers
  const commitGrade = useCallback((updater: PhotoGradeState | ((prev: PhotoGradeState) => PhotoGradeState)) => {
    if (idleCommitTimerRef.current) {
      window.clearTimeout(idleCommitTimerRef.current);
      idleCommitTimerRef.current = null;
    }
    dragBaseGradeRef.current = null;
    latestDraftRef.current = null;
    setDraftGrade(null);

    setHistory((h) => {
      const next =
        typeof updater === "function" ? updater(cloneGrade(h.present)) : cloneGrade(updater);
      if (JSON.stringify(next) === JSON.stringify(h.present)) return h;
      return {
        past: [...h.past.slice(-29), cloneGrade(h.present)],
        present: next,
        future: [],
      };
    });
  }, []);

  const updateDraftGrade = useCallback(
    (updater: (prev: PhotoGradeState) => PhotoGradeState) => {
      setHistory((h) => {
        if (!dragBaseGradeRef.current) {
          dragBaseGradeRef.current = cloneGrade(h.present);
        }
        const base = latestDraftRef.current ?? dragBaseGradeRef.current;
        const next = updater(cloneGrade(base));
        latestDraftRef.current = next;
        setDraftGrade(next);
        return h;
      });
    },
    []
  );

  const finalizeDraftGrade = useCallback(() => {
    if (idleCommitTimerRef.current) {
      window.clearTimeout(idleCommitTimerRef.current);
      idleCommitTimerRef.current = null;
    }
    const base = dragBaseGradeRef.current;
    const finalDraft = latestDraftRef.current;
    dragBaseGradeRef.current = null;
    latestDraftRef.current = null;
    setDraftGrade(null);

    if (!base || !finalDraft) return;
    if (JSON.stringify(base) === JSON.stringify(finalDraft)) return;

    setHistory((h) => ({
      past: [...h.past.slice(-29), base],
      present: cloneGrade(finalDraft),
      future: [],
    }));
  }, []);

  const scheduleIdleCommit = useCallback(() => {
    if (idleCommitTimerRef.current) {
      window.clearTimeout(idleCommitTimerRef.current);
    }
    idleCommitTimerRef.current = window.setTimeout(() => {
      finalizeDraftGrade();
    }, 360);
  }, [finalizeDraftGrade]);

  const handleUndo = useCallback(() => {
    setDraftGrade(null);
    dragBaseGradeRef.current = null;
    latestDraftRef.current = null;
    setHistory((h) => {
      if (h.past.length === 0) return h;
      const previous = h.past[h.past.length - 1];
      return {
        past: h.past.slice(0, -1),
        present: previous,
        future: [cloneGrade(h.present), ...h.future],
      };
    });
  }, []);

  const handleRedo = useCallback(() => {
    setDraftGrade(null);
    dragBaseGradeRef.current = null;
    latestDraftRef.current = null;
    setHistory((h) => {
      if (h.future.length === 0) return h;
      const next = h.future[0];
      return {
        past: [...h.past, cloneGrade(h.present)],
        present: next,
        future: h.future.slice(1),
      };
    });
  }, []);

  const visibleLuts = useMemo(() => {
    if (filterCategory === "all") return LUT_PRESETS;
    return LUT_PRESETS.filter((l) => l.category === filterCategory);
  }, [filterCategory]);

  const handleFinalExport = useCallback(async (): Promise<boolean> => {
    if (!media) return false;
    setExporting(true);
    try {
      const finalRes = await renderPhotoStudioGrade(media.dataUrl, activeGrade, format, quality, {
        maxDim: 3600,
        skipCrop: false,
      });
      const base = media.name.replace(/\.[^/.]+$/, "");
      const ext = format === "jpeg" ? "jpg" : format;
      const fileName = `${base}_studio.${ext}`;
      await triggerFileDownload(finalRes.dataUrl, fileName);
      onExportComplete({
        id: `job-${Date.now()}`,
        toolId: "photo-studio",
        toolName: "Studio Foto",
        fileName,
        mimeType: `image/${format}`,
        originalBytes: media.sizeBytes,
        outputBytes: finalRes.estimatedBytes,
        dataUrl: finalRes.dataUrl,
        createdAt: Date.now(),
      });
      setSavedGradeSignature(JSON.stringify(cloneGrade(activeGrade)));
      setExportOpen(false);
      return true;
    } catch {
      return false;
    } finally {
      setExporting(false);
    }
  }, [media, activeGrade, format, quality, onExportComplete]);

  const handleDiscardEdits = useCallback(() => {
    setHistory({
      past: [],
      present: cloneGrade(DEFAULT_PHOTO_GRADE),
      future: [],
    });
    setDraftGrade(null);
    dragBaseGradeRef.current = null;
    latestDraftRef.current = null;
    setSavedGradeSignature(JSON.stringify(cloneGrade(DEFAULT_PHOTO_GRADE)));
    onMediaChange(null);
  }, [onMediaChange]);

  const activeGradeSignature = useMemo(() => JSON.stringify(cloneGrade(activeGrade)), [activeGrade]);
  const hasEdits = !isGradeDefault(activeGrade);
  const isDirty = Boolean(
    media && media.kind === "image" && hasEdits && activeGradeSignature !== savedGradeSignature
  );

  useEffect(() => {
    if (!registerExitGuard) return;
    registerExitGuard(
      isDirty
        ? {
            isDirty: true,
            editorName: "Studio Foto",
            title: "Simpan atau Buang Editan Foto?",
            description: `Foto "${media?.name || "tanpa nama"}" memiliki perubahan warna atau potongan yang belum disimpan.`,
            saveLabel: "Simpan Foto",
            discardLabel: "Buang Perubahan",
            onSave: handleFinalExport,
            onDiscard: handleDiscardEdits,
          }
        : null
    );
    return () => registerExitGuard(null);
  }, [registerExitGuard, isDirty, media?.name, handleFinalExport, handleDiscardEdits]);

  if (!media || media.kind !== "image") {
    return (
      <MediaDropPrompt
        mode="image"
        title="Studio Foto & Koreksi Warna"
        description="Edit foto profesional dengan filter film, penyesuaian cahaya, potong bebas, penyeimbang warna AI, teks, dan bingkai galeri."
        onMediaLoaded={onMediaChange}
      />
    );
  }

  const rotatedNaturalW =
    activeGrade.rotation === 90 || activeGrade.rotation === 270
      ? media.height || dims.w || 1000
      : media.width || dims.w || 1000;
  const rotatedNaturalH =
    activeGrade.rotation === 90 || activeGrade.rotation === 270
      ? media.width || dims.h || 1000
      : media.height || dims.h || 1000;

  const displayImgW = dims.w > 0 ? dims.w : rotatedNaturalW;
  const displayImgH = dims.h > 0 ? dims.h : rotatedNaturalH;
  const displayAspect = displayImgW / Math.max(1, displayImgH);

  let fittedBoxStyle: React.CSSProperties | undefined;
  if (stageSize.w > 20 && stageSize.h > 20 && displayAspect > 0) {
    const fitW = Math.min(stageSize.w, stageSize.h * displayAspect);
    const fitH = fitW / displayAspect;
    fittedBoxStyle = {
      width: `${Math.floor(fitW)}px`,
      height: `${Math.floor(fitH)}px`,
    };
  }

  const currentCropRect = activeGrade.cropRect ?? { x: 0, y: 0, width: 1, height: 1 };
  const cropPixelW = Math.max(1, Math.round(rotatedNaturalW * currentCropRect.width));
  const cropPixelH = Math.max(1, Math.round(rotatedNaturalH * currentCropRect.height));

  const handleSelectAspectCrop = (ratio: PhotoGradeState["aspectCrop"]) => {
    const nextRect = computeCenteredAspectCrop(ratio, rotatedNaturalW, rotatedNaturalH);
    commitGrade((prev) => ({
      ...prev,
      aspectCrop: ratio,
      cropRect: nextRect,
    }));
  };

  const handleRotate90 = () => {
    commitGrade((prev) => {
      const r = prev.cropRect ?? { x: 0, y: 0, width: 1, height: 1 };
      const rotatedRect: PhotoCropRect = {
        x: Math.max(0, Math.min(1 - r.height, 1 - (r.y + r.height))),
        y: Math.max(0, Math.min(1 - r.width, r.x)),
        width: r.height,
        height: r.width,
      };
      return {
        ...prev,
        rotation: ((prev.rotation + 90) % 360) as 0 | 90 | 180 | 270,
        cropRect: rotatedRect,
      };
    });
  };

  const handleAiAutoGrade = async () => {
    setAiLoading(true);
    setAiNote(null);
    setAiNoteIsError(false);
    setAiNeedsSettings(false);
    try {
      const res = await requestAiAnalysis({
        prompt:
          "Analyze lighting and color balance of this photo and suggest optimal exposure, contrast, saturation, warmth, and sharpness values between -35 and +35.",
        contextTool: "photo-studio",
        imageBase64: media.dataUrl,
        mimeType: media.mimeType,
      });
      if (res.suggestedAdjustments) {
        commitGrade((g) => ({
          ...g,
          exposure: Math.max(-50, Math.min(50, res.suggestedAdjustments?.exposure ?? g.exposure)),
          contrast: Math.max(-50, Math.min(50, res.suggestedAdjustments?.contrast ?? g.contrast)),
          saturation: Math.max(-50, Math.min(50, res.suggestedAdjustments?.saturation ?? g.saturation)),
          warmth: Math.max(-50, Math.min(50, res.suggestedAdjustments?.warmth ?? g.warmth)),
          sharpness: Math.max(0, Math.min(80, res.suggestedAdjustments?.sharpness ?? g.sharpness)),
        }));
      }
      setAiNote(res.summary || res.headline || "Keseimbangan warna AI diterapkan.");
    } catch (err) {
      setAiNoteIsError(true);
      setAiNeedsSettings(isAiSettingsError(err));
      setAiNote(err instanceof Error ? err.message : "Saran warna AI gagal.");
    } finally {
      setAiLoading(false);
    }
  };

  const cycleCompareMode = () => {
    setCompareMode((prev) => (prev === "result" ? "split" : prev === "split" ? "original" : "result"));
  };

  const activeAdjustCtrl =
    ADJUST_CONTROLS.find((c) => c.key === selectedAdjustKey) ?? ADJUST_CONTROLS[0];
  const maxHist = Math.max(1, ...histogram.r, ...histogram.g, ...histogram.b);
  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;

  const displayedAfterSrc = previewUrl || media.dataUrl;
  const displayedBeforeSrc = neutralBeforeUrl || media.dataUrl;
  const mainImageSrc = compareMode === "original" && !isCropTab ? displayedBeforeSrc : displayedAfterSrc;

  const textState = activeGrade.textOverlay ?? DEFAULT_PHOTO_GRADE.textOverlay!;
  const frameStyle = activeGrade.frameStyle ?? "none";
  const frameThickness = activeGrade.frameThickness ?? 24;

  const renderHistogramSvg = (heightClass = "h-10") => (
    <svg viewBox="0 0 128 36" className={`w-full ${heightClass} overflow-visible`} aria-label="Histogram warna RGB">
      {histogram.r.map((_, idx) => {
        const x = idx * 4;
        const rh = (histogram.r[idx] / maxHist) * 34;
        const gh = (histogram.g[idx] / maxHist) * 34;
        const bh = (histogram.b[idx] / maxHist) * 34;
        return (
          <g key={idx}>
            <rect x={x} y={36 - rh} width={3} height={rh} fill="rgba(232,93,42,0.65)" />
            <rect x={x} y={36 - gh} width={3} height={gh} fill="rgba(46,158,102,0.5)" />
            <rect x={x} y={36 - bh} width={3} height={bh} fill="rgba(110,168,254,0.5)" />
          </g>
        );
      })}
    </svg>
  );

  const renderTabPanelContent = () => {
    switch (activeTab) {
      case "filter":
        return (
          <div className="space-y-2.5">
            {/* Category strip with Natural reset circle */}
            <div className="flex items-center gap-3 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => commitGrade((g) => ({ ...g, lut: "none" }))}
                title="Tanpa Filter (Asli)"
                aria-label="Tanpa Filter"
                className={`w-8 h-8 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                  activeGrade.lut === "none"
                    ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#E85D2A]"
                    : "border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
                }`}
              >
                <Ban className="w-3.5 h-3.5" />
              </button>

              {FILTER_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setFilterCategory(cat.id)}
                  className={`py-1.5 text-xs font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                    filterCategory === cat.id
                      ? "border-[#E85D2A] text-[#F2F0EB]"
                      : "border-transparent text-[#8E939E] hover:text-[#F2F0EB]"
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {/* Horizontal live photo thumbnail cards */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1 lg:grid lg:grid-cols-3 lg:overflow-visible">
              {visibleLuts.map((lut) => {
                const isActive = activeGrade.lut === lut.id;
                const thumbSrc = filterThumbs[lut.id] || media.dataUrl;
                return (
                  <button
                    key={lut.id}
                    type="button"
                    onClick={() => commitGrade((g) => ({ ...g, lut: lut.id }))}
                    className={`relative w-[74px] h-[74px] lg:w-full lg:h-[82px] rounded-lg overflow-hidden shrink-0 border-2 transition-all bg-[#111214] ${
                      isActive ? "border-[#E85D2A]" : "border-[#2A2E35] hover:border-[#3E444F]"
                    }`}
                  >
                    <img
                      src={thumbSrc}
                      alt={lut.label}
                      draggable={false}
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#111214]/90 via-[#111214]/55 to-transparent px-1.5 py-1 text-center">
                      <span
                        className={`block text-[11px] font-medium truncate ${
                          isActive ? "text-[#E85D2A]" : "text-[#F2F0EB]"
                        }`}
                      >
                        {lut.label}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        );

      case "adjust":
        return (
          <div className="space-y-3">
            {/* Mobile: Toggleable compact RGB histogram + parameter selector + single precision slider */}
            <div className="lg:hidden space-y-2.5">
              {showMobileHistogram && (
                <div className="px-2 py-1.5 rounded-lg bg-[#111214] border border-[#2A2E35]">
                  {renderHistogramSvg("h-8")}
                </div>
              )}

              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => setShowMobileHistogram((v) => !v)}
                  title="Tampilkan histogram RGB"
                  aria-label="Histogram RGB"
                  className={`min-h-[34px] px-2.5 rounded-md border text-[11px] flex items-center gap-1 shrink-0 ${
                    showMobileHistogram
                      ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                      : "border-[#2A2E35] bg-[#111214] text-[#8E939E]"
                  }`}
                >
                  <BarChart2 className="w-3.5 h-3.5" />
                  RGB
                </button>
                {ADJUST_CONTROLS.map((ctrl) => {
                  const active = ctrl.key === selectedAdjustKey;
                  const modified = activeGrade[ctrl.key] !== 0;
                  return (
                    <button
                      key={ctrl.key}
                      type="button"
                      onClick={() => setSelectedAdjustKey(ctrl.key)}
                      className={`min-h-[34px] px-2.5 rounded-md border text-[11px] font-medium whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-colors ${
                        active
                          ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                          : "border-[#2A2E35] bg-[#111214] text-[#8E939E]"
                      }`}
                    >
                      {ctrl.label}
                      {modified && <span className="w-1.5 h-1.5 rounded-full bg-[#E85D2A]" />}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#F2F0EB] font-medium">{activeAdjustCtrl.label}</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-tabular text-[#E85D2A] font-semibold">
                      {activeGrade[activeAdjustCtrl.key]}
                    </span>
                    {activeGrade[activeAdjustCtrl.key] !== 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          commitGrade((g) => ({ ...g, [activeAdjustCtrl.key]: 0 }))
                        }
                        className="text-[11px] text-[#8E939E] hover:text-[#F2F0EB]"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="range"
                  min={activeAdjustCtrl.min}
                  max={activeAdjustCtrl.max}
                  value={activeGrade[activeAdjustCtrl.key]}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    updateDraftGrade((g) => ({ ...g, [activeAdjustCtrl.key]: val }));
                    scheduleIdleCommit();
                  }}
                  onPointerUp={finalizeDraftGrade}
                  onTouchEnd={finalizeDraftGrade}
                  onBlur={finalizeDraftGrade}
                  className="w-full accent-[#E85D2A] h-7"
                />
              </div>
            </div>

            {/* Desktop: Live RGB Histogram + all 8 sliders stacked cleanly */}
            <div className="hidden lg:block space-y-3">
              <div className="border border-[#2A2E35] bg-[#111214] rounded-lg p-2.5">
                <div className="flex justify-between text-[11px] text-[#8E939E] mb-1">
                  <span>Histogram RGB</span>
                  <span className="font-mono-tabular">Langsung</span>
                </div>
                {renderHistogramSvg("h-10")}
              </div>

              <div className="space-y-2">
                {ADJUST_CONTROLS.map((ctrl) => (
                  <div key={ctrl.key}>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#8E939E]">{ctrl.label}</span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tabular text-[#F2F0EB]">{activeGrade[ctrl.key]}</span>
                        {activeGrade[ctrl.key] !== 0 && (
                          <button
                            type="button"
                            onClick={() => commitGrade((g) => ({ ...g, [ctrl.key]: 0 }))}
                            className="text-[10px] text-[#8E939E] hover:text-[#E85D2A]"
                          >
                            0
                          </button>
                        )}
                      </div>
                    </div>
                    <input
                      type="range"
                      min={ctrl.min}
                      max={ctrl.max}
                      value={activeGrade[ctrl.key]}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        updateDraftGrade((g) => ({ ...g, [ctrl.key]: val }));
                        scheduleIdleCommit();
                      }}
                      onPointerUp={finalizeDraftGrade}
                      onBlur={finalizeDraftGrade}
                      className="w-full accent-[#E85D2A] h-6"
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        );

      case "crop":
        return (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[#8E939E]">
                Geser kotak atau sudut langsung pada foto
              </span>
              <span className="font-mono-tabular text-[#F2F0EB] shrink-0">
                {cropPixelW}×{cropPixelH} px
              </span>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 lg:grid lg:grid-cols-6">
              {CROP_RATIOS.map((ratio) => {
                const selected = activeGrade.aspectCrop === ratio.id;
                return (
                  <button
                    key={ratio.id}
                    type="button"
                    onClick={() => handleSelectAspectCrop(ratio.id)}
                    className={`min-h-[36px] px-3 lg:px-1 rounded-md border text-[11px] font-mono-tabular whitespace-nowrap shrink-0 transition-colors ${
                      selected
                        ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                        : "border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
                    }`}
                  >
                    {ratio.label}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              <button
                type="button"
                onClick={handleRotate90}
                className="min-h-[38px] px-2 rounded-md border border-[#2A2E35] bg-[#111214] text-[11px] text-[#F2F0EB] hover:border-[#3E444F] flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <RotateCw className="w-3.5 h-3.5 text-[#E85D2A]" />
                Putar
              </button>
              <button
                type="button"
                onClick={() => commitGrade((g) => ({ ...g, flipH: !g.flipH }))}
                className={`min-h-[38px] px-2 rounded-md border text-[11px] flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  activeGrade.flipH
                    ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                    : "border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
                }`}
              >
                <FlipHorizontal className="w-3.5 h-3.5" />
                Flip
              </button>
              <button
                type="button"
                onClick={() => commitGrade((g) => ({ ...g, flipV: !g.flipV }))}
                className={`min-h-[38px] px-2 rounded-md border text-[11px] flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  activeGrade.flipV
                    ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                    : "border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
                }`}
              >
                <FlipVertical className="w-3.5 h-3.5" />
                Flip V.
              </button>
              <button
                type="button"
                onClick={() =>
                  commitGrade((g) => ({
                    ...g,
                    aspectCrop: "free",
                    cropRect: { x: 0, y: 0, width: 1, height: 1 },
                    rotation: 0,
                    flipH: false,
                    flipV: false,
                  }))
                }
                className="min-h-[38px] px-2 rounded-md border border-[#2A2E35] bg-[#111214] text-[11px] text-[#8E939E] hover:text-[#F2F0EB] flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            </div>
          </div>
        );

      case "ai":
        return (
          <div className="space-y-2.5">
            <button
              type="button"
              disabled={aiLoading}
              onClick={() => void handleAiAutoGrade()}
              className="w-full min-h-[44px] rounded-lg border border-[#E85D2A]/60 bg-[#E85D2A]/15 hover:bg-[#E85D2A]/25 text-xs font-semibold text-[#F2F0EB] flex items-center justify-center gap-2 transition-colors"
            >
              {aiLoading ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#E85D2A]" />
              ) : (
                <Wand2 className="w-4 h-4 text-[#E85D2A]" />
              )}
              {aiLoading ? "Menganalisis pencahayaan & warna..." : "Penyeimbang Warna AI Otomatis"}
            </button>
            {aiNote ? (
              aiNoteIsError ? (
                <AiErrorBanner
                  message={aiNote}
                  showSettingsAction={aiNeedsSettings}
                  onOpenAiSettings={onOpenAiSettings}
                />
              ) : (
                <p className="text-xs text-[#F2F0EB] bg-[#111214] border border-[#2A2E35] rounded-lg p-2.5 leading-relaxed">
                  {aiNote}
                </p>
              )
            ) : (
              <p className="text-[11px] text-[#8E939E] leading-relaxed">
                AI menganalisis eksposur, kontras, saturasi, dan kehangatan foto lalu menerapkannya secara non-destruktif (bisa Undo).
              </p>
            )}
          </div>
        );

      case "text":
        return (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={textState.text}
                placeholder="Ketik teks di atas foto..."
                onChange={(e) => {
                  const val = e.target.value;
                  updateDraftGrade((g) => ({
                    ...g,
                    textOverlay: { ...(g.textOverlay ?? DEFAULT_PHOTO_GRADE.textOverlay!), text: val },
                  }));
                  scheduleIdleCommit();
                }}
                onBlur={finalizeDraftGrade}
                className="flex-1 min-h-[40px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB] placeholder:text-[#8E939E] focus:outline-none focus:border-[#E85D2A]"
              />
              {textState.text && (
                <button
                  type="button"
                  aria-label="Hapus teks"
                  onClick={() =>
                    commitGrade((g) => ({
                      ...g,
                      textOverlay: { ...(g.textOverlay ?? DEFAULT_PHOTO_GRADE.textOverlay!), text: "" },
                    }))
                  }
                  className="min-w-[40px] min-h-[40px] rounded-lg border border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#DC3E3E] flex items-center justify-center shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* Colors */}
              <div className="flex items-center gap-1.5">
                {TEXT_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    aria-label={`Warna teks ${hex}`}
                    onClick={() =>
                      commitGrade((g) => ({
                        ...g,
                        textOverlay: { ...(g.textOverlay ?? DEFAULT_PHOTO_GRADE.textOverlay!), color: hex },
                      }))
                    }
                    style={{ backgroundColor: hex }}
                    className={`w-7 h-7 rounded-full border-2 flex items-center justify-center ${
                      textState.color === hex ? "border-[#E85D2A] scale-105" : "border-[#2A2E35]"
                    }`}
                  >
                    {textState.color === hex && (
                      <Check
                        className={`w-3.5 h-3.5 ${
                          hex === "#111214" ? "text-[#F2F0EB]" : "text-[#111214]"
                        }`}
                      />
                    )}
                  </button>
                ))}
              </div>

              {/* Position + Backdrop */}
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: "top", label: "Atas" },
                    { id: "center", label: "Tengah" },
                    { id: "bottom", label: "Bawah" },
                  ] as const
                ).map((pos) => (
                  <button
                    key={pos.id}
                    type="button"
                    onClick={() =>
                      commitGrade((g) => ({
                        ...g,
                        textOverlay: {
                          ...(g.textOverlay ?? DEFAULT_PHOTO_GRADE.textOverlay!),
                          position: pos.id,
                        },
                      }))
                    }
                    className={`min-h-[32px] px-2 rounded border text-[11px] ${
                      textState.position === pos.id
                        ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                        : "border-[#2A2E35] bg-[#111214] text-[#8E939E]"
                    }`}
                  >
                    {pos.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    commitGrade((g) => ({
                      ...g,
                      textOverlay: {
                        ...(g.textOverlay ?? DEFAULT_PHOTO_GRADE.textOverlay!),
                        hasBackdrop: !textState.hasBackdrop,
                      },
                    }))
                  }
                  className={`min-h-[32px] px-2 rounded border text-[11px] ${
                    textState.hasBackdrop
                      ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                      : "border-[#2A2E35] bg-[#111214] text-[#8E939E]"
                  }`}
                >
                  Latar
                </button>
              </div>
            </div>

            <div>
              <div className="flex justify-between text-[11px] text-[#8E939E]">
                <span>Ukuran Teks</span>
                <span className="font-mono-tabular text-[#F2F0EB]">{textState.size} pt</span>
              </div>
              <input
                type="range"
                min={18}
                max={64}
                value={textState.size}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  updateDraftGrade((g) => ({
                    ...g,
                    textOverlay: { ...(g.textOverlay ?? DEFAULT_PHOTO_GRADE.textOverlay!), size: val },
                  }));
                  scheduleIdleCommit();
                }}
                onPointerUp={finalizeDraftGrade}
                onTouchEnd={finalizeDraftGrade}
                onBlur={finalizeDraftGrade}
                className="w-full accent-[#E85D2A] h-6"
              />
            </div>
          </div>
        );

      case "frame":
        return (
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 lg:grid lg:grid-cols-3">
              {FRAME_STYLES.map((fs) => {
                const selected = frameStyle === fs.id;
                return (
                  <button
                    key={fs.id}
                    type="button"
                    onClick={() => commitGrade((g) => ({ ...g, frameStyle: fs.id }))}
                    className={`min-h-[38px] px-2.5 rounded-md border text-[11px] font-medium flex items-center gap-2 whitespace-nowrap shrink-0 ${
                      selected
                        ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                        : "border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
                    }`}
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-sm border border-[#2A2E35] shrink-0"
                      style={{ backgroundColor: fs.swatch }}
                    />
                    {fs.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="flex-1">
                <div className="flex justify-between text-[11px] text-[#8E939E]">
                  <span>Ketebalan Bingkai</span>
                  <span className="font-mono-tabular text-[#F2F0EB]">{frameThickness}</span>
                </div>
                <input
                  type="range"
                  min={8}
                  max={60}
                  disabled={frameStyle === "none"}
                  value={frameThickness}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    updateDraftGrade((g) => ({ ...g, frameThickness: val }));
                    scheduleIdleCommit();
                  }}
                  onPointerUp={finalizeDraftGrade}
                  onTouchEnd={finalizeDraftGrade}
                  onBlur={finalizeDraftGrade}
                  className="w-full accent-[#E85D2A] h-6 disabled:opacity-40"
                />
              </div>

              <button
                type="button"
                onClick={() => commitGrade((g) => ({ ...g, frameRounded: !g.frameRounded }))}
                className={`min-h-[38px] px-3 rounded-md border text-[11px] whitespace-nowrap shrink-0 ${
                  activeGrade.frameRounded
                    ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                    : "border-[#2A2E35] bg-[#111214] text-[#8E939E]"
                }`}
              >
                Sudut Membulat
              </button>
            </div>
          </div>
        );
    }
  };

  return (
    <div className="h-[100dvh] lg:h-[calc(100dvh-3.5rem)] flex flex-col bg-[#111214] overflow-hidden">
      {/* Top Studio Editor Bar */}
      <header
        className="shrink-0 border-b border-[#2A2E35] bg-[#181A1E] px-2.5 sm:px-4"
        style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
      >
        <div className="h-[54px] flex items-center justify-between gap-2">
          {/* Left: Back + Undo / Redo / Reset */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => (onBack ? onBack() : onMediaChange(null))}
              aria-label="Kembali"
              className="w-10 h-10 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] flex items-center justify-center text-[#F2F0EB] active:scale-95 transition-transform"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={!canUndo}
              onClick={handleUndo}
              aria-label="Urungkan (Undo)"
              title="Undo"
              className="w-10 h-10 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] flex items-center justify-center text-[#F2F0EB] disabled:opacity-35 disabled:pointer-events-none active:scale-95 transition-transform"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={handleRedo}
              aria-label="Ulangi (Redo)"
              title="Redo"
              className="w-10 h-10 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] flex items-center justify-center text-[#F2F0EB] disabled:opacity-35 disabled:pointer-events-none active:scale-95 transition-transform"
            >
              <Redo2 className="w-4 h-4" />
            </button>
            {hasEdits && (
              <button
                type="button"
                onClick={() => commitGrade(DEFAULT_PHOTO_GRADE)}
                aria-label="Reset semua edit"
                title="Reset semua"
                className="w-10 h-10 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] flex items-center justify-center text-[#8E939E] hover:text-[#F2F0EB] active:scale-95 transition-transform"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Center Desktop Metadata */}
          <div className="hidden md:flex items-center gap-3 min-w-0 text-xs text-[#8E939E]">
            <span className="truncate max-w-[220px] text-[#F2F0EB] font-medium">{media.name}</span>
            <span className="font-mono-tabular shrink-0">
              {dims.w}×{dims.h} px · ~{formatBytes(dims.bytes)}
            </span>
          </div>

          {/* Right: Change Photo + Warm Orange Export CTA */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                confirmIfDirty ? confirmIfDirty(() => onMediaChange(null)) : onMediaChange(null)
              }
              aria-label="Ganti Foto"
              className="h-10 px-2.5 sm:px-3 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-medium text-[#F2F0EB] flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#8E939E]" />
              <span className="hidden sm:inline">Ganti</span>
            </button>
            <button
              type="button"
              disabled={!previewUrl}
              onClick={() => setExportOpen(true)}
              className="h-10 px-3.5 sm:px-4 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] font-semibold text-xs sm:text-sm flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 active:scale-[0.98] transition-all"
            >
              <Download className="w-4 h-4" />
              Ekspor
            </button>
          </div>
        </div>
      </header>

      {/* Main Editor Body: Canvas + Responsive Tool Deck */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Central Photo Canvas Stage */}
        <div
          ref={stageRef}
          onPointerMove={(e) => {
            if (!splitDragging || !stageRef.current) return;
            const imgWrap = stageRef.current.querySelector("[data-photo-frame]") as HTMLElement | null;
            if (!imgWrap) return;
            const rect = imgWrap.getBoundingClientRect();
            if (rect.width <= 0) return;
            const pct = Math.max(4, Math.min(96, ((e.clientX - rect.left) / rect.width) * 100));
            setSplitPct(pct);
          }}
          onPointerUp={() => setSplitDragging(false)}
          onPointerLeave={() => setSplitDragging(false)}
          className="relative flex-1 min-h-0 flex items-center justify-center bg-[#111214] studio-dot-grid p-3 sm:p-5 overflow-hidden select-none"
        >
          <div
            data-photo-frame="true"
            style={fittedBoxStyle}
            className="relative inline-flex items-center justify-center max-w-full max-h-full rounded-lg overflow-visible shadow-2xl"
          >
            <img
              src={mainImageSrc}
              alt="Pratinjau Studio Foto"
              draggable={false}
              className="w-full h-full max-w-full max-h-full object-contain rounded-lg border border-[#2A2E35]"
            />

            {/* Split Compare Overlay when compareMode === "split" */}
            {!isCropTab && compareMode === "split" && (
              <>
                <div
                  className="absolute inset-0 overflow-hidden rounded-lg pointer-events-none"
                  style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
                >
                  <img
                    src={displayedBeforeSrc}
                    alt="Foto Asli"
                    draggable={false}
                    className="w-full h-full object-contain"
                  />
                </div>

                <div
                  role="slider"
                  aria-label="Garis pembanding asli dan hasil"
                  aria-valuemin={4}
                  aria-valuemax={96}
                  aria-valuenow={Math.round(splitPct)}
                  tabIndex={0}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                    setSplitDragging(true);
                  }}
                  style={{ left: `${splitPct}%` }}
                  className="absolute top-0 bottom-0 -translate-x-1/2 w-8 flex items-center justify-center cursor-ew-resize touch-none z-10"
                >
                  <div className="w-[2px] h-full bg-[#E85D2A] shadow-[0_0_0_1px_rgba(17,18,20,0.75)]" />
                  <div className="absolute w-7 h-7 rounded-full bg-[#E85D2A] text-[#111214] text-xs font-bold flex items-center justify-center border-2 border-[#111214] shadow-lg">
                    ↔
                  </div>
                </div>
              </>
            )}

            {/* Interactive 3x3 Crop Overlay when in Potong tab */}
            {isCropTab && (
              <PhotoCropOverlay
                cropRect={currentCropRect}
                aspectCrop={activeGrade.aspectCrop}
                onChange={(nextRect) => {
                  updateDraftGrade((g) => ({
                    ...g,
                    cropRect: nextRect,
                  }));
                }}
                onCommit={(nextRect) => {
                  latestDraftRef.current = {
                    ...(dragBaseGradeRef.current ?? activeGrade),
                    cropRect: nextRect,
                  };
                  finalizeDraftGrade();
                }}
              />
            )}

            {/* Subtle Compare Mode Indicator when viewing Original or Split */}
            {!isCropTab && compareMode !== "result" && (
              <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-[#111214]/85 border border-[#2A2E35] text-[11px] font-medium text-[#F2F0EB] pointer-events-none z-10">
                {compareMode === "original" ? "Asli" : "Asli | Hasil"}
              </span>
            )}

            {/* Bottom-Right Compare Toggle Button matching reference studio */}
            {!isCropTab && (
              <button
                type="button"
                onClick={cycleCompareMode}
                title="Bandingkan Asli vs Hasil"
                aria-label="Bandingkan Asli vs Hasil"
                className={`absolute bottom-2.5 right-2.5 w-10 h-10 rounded-lg border backdrop-blur-md flex items-center justify-center shadow-lg transition-colors z-10 ${
                  compareMode !== "result"
                    ? "bg-[#E85D2A] border-[#E85D2A] text-[#111214]"
                    : "bg-[#111214]/80 hover:bg-[#202328] border-[#2A2E35] text-[#F2F0EB]"
                }`}
              >
                <Columns2 className="w-4 h-4" />
              </button>
            )}
          </div>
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

          {/* Active Tool Control Strip / Scrollable Desktop Panel */}
          <div className="px-3.5 py-2.5 lg:p-4 lg:flex-1 lg:overflow-y-auto">
            {renderTabPanelContent()}
          </div>

          {/* Mobile Bottom Icon Tab Strip */}
          <nav
            aria-label="Alat edit foto"
            className="lg:hidden flex items-center justify-between gap-1 px-2 py-1 border-t border-[#2A2E35] bg-[#111214] overflow-x-auto"
          >
            {EDITOR_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex-1 min-w-[60px] min-h-[52px] px-1.5 rounded-lg flex flex-col items-center justify-center gap-1 transition-colors shrink-0 ${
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

      {/* Export Options Modal / Sheet */}
      {exportOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#111214]/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 touch-none overscroll-none"
          onClick={() => !exporting && setExportOpen(false)}
        >
          <div
            data-modal-scroll="true"
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto overscroll-contain touch-pan-y rounded-t-2xl sm:rounded-2xl border border-[#2A2E35] bg-[#181A1E] p-4 sm:p-5 space-y-4 shadow-2xl"
            style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))" }}
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-[#F2F0EB]">Ekspor Foto</h3>
                <p className="text-xs text-[#8E939E] font-mono-tabular">
                  {dims.w}×{dims.h} px · Estimasi ~{formatBytes(dims.bytes)}
                </p>
              </div>
              <button
                type="button"
                disabled={exporting}
                onClick={() => setExportOpen(false)}
                aria-label="Tutup dialog ekspor"
                className="w-10 h-10 rounded-lg border border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium text-[#8E939E]">Format Berkas</div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: "jpeg", label: "JPG" },
                    { id: "png", label: "PNG" },
                    { id: "webp", label: "WebP" },
                  ] as const
                ).map((fmt) => (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() => setFormat(fmt.id)}
                    className={`min-h-[42px] rounded-lg border text-xs font-semibold transition-colors ${
                      format === fmt.id
                        ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                        : "border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
                    }`}
                  >
                    {fmt.label}
                  </button>
                ))}
              </div>
            </div>

            {format !== "png" && (
              <div className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-[#8E939E]">Kualitas Ekspor</span>
                  <span className="font-mono-tabular text-[#F2F0EB]">{quality}%</span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={100}
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  className="w-full accent-[#E85D2A] h-7"
                />
              </div>
            )}

            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleFinalExport()}
              className="w-full min-h-[46px] rounded-xl bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {exporting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Menyimpan resolusi tinggi...
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  Simpan ke Perangkat
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
