import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Download,
  Loader2,
  RefreshCw,
  ArrowRight,
  Eraser,
  Paintbrush,
  Wand2,
  Undo2,
  Redo2,
  RotateCcw,
  Columns2,
  Grid,
  Cpu,
} from "lucide-react";
import { MediaDropPrompt } from "../MediaDropPrompt";
import { SplitCompareCanvas } from "../SplitCompareCanvas";
import {
  applyMagicWandFloodErase,
  compositeBackdropOverCutout,
  loadHtmlImage,
  matteWhiteBackdropToAlpha,
  removeBackgroundNeural,
  renderBgEraserLocal,
} from "../../services/imageEngine";
import {
  formatBytes,
  isAiSettingsError,
  requestAiImageEdit,
  triggerFileDownload,
} from "../../services/runtimeBridge";
import { AiErrorBanner } from "../AiErrorBanner";
import { ExportJob, EditorExitGuard, ToolId, WorkspaceMedia } from "../../types/studio";

interface BgEraserStudioProps {
  media: WorkspaceMedia | null;
  onMediaChange: (m: WorkspaceMedia | null) => void;
  onExportComplete: (job: ExportJob) => void;
  onSendToTool: (tool: ToolId, m: WorkspaceMedia) => void;
  onOpenAiSettings?: () => void;
  registerExitGuard?: (guard: EditorExitGuard | null) => void;
  confirmIfDirty?: (action: () => void) => void;
}

type StageMode = "compare" | "manual";
type ManualTool = "erase" | "restore" | "wand";

export const BgEraserStudio: React.FC<BgEraserStudioProps> = ({
  media,
  onMediaChange,
  onExportComplete,
  onSendToTool,
  onOpenAiSettings,
  registerExitGuard,
  confirmIfDirty,
}) => {
  const [stageMode, setStageMode] = useState<StageMode>("compare");
  const [manualTool, setManualTool] = useState<ManualTool>("erase");
  const [brushSize, setBrushSize] = useState(28);
  const [brushSoftness, setBrushSoftness] = useState(25);
  const [wandTolerance, setWandTolerance] = useState(26);

  // Local perimeter matte sliders
  const [tolerance, setTolerance] = useState(22);
  const [feather, setFeather] = useState(2);
  const [edgeContrast, setEdgeContrast] = useState(45);
  const [backdrop, setBackdrop] = useState<"transparent" | "white" | "darkroom" | "sage" | "custom">("transparent");
  const [customColor, setCustomColor] = useState("#E85D2A");

  // Output states
  const [cutoutUrl, setCutoutUrl] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [outBytes, setOutBytes] = useState(0);
  const [cutoutSourceLabel, setCutoutSourceLabel] = useState<"neural" | "gemini" | "matte" | "manual">("matte");
  const [showAlphaGrid, setShowAlphaGrid] = useState(true);

  // Processing states
  const [neuralLoading, setNeuralLoading] = useState(false);
  const [neuralProgress, setNeuralProgress] = useState<{ pct: number; label: string } | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorNeedsSettings, setErrorNeedsSettings] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  // Canvas & History refs for manual brush/restore/wand
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const workCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sourceCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const historyRef = useRef<ImageData[]>([]);
  const historyIdxRef = useRef<number>(-1);
  const [historyMeta, setHistoryMeta] = useState({ idx: -1, len: 0 });
  const isPaintingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);
  const [cursorInfo, setCursorInfo] = useState<{ x: number; y: number; visible: boolean }>({
    x: 0,
    y: 0,
    visible: false,
  });

  const syncHistoryMeta = useCallback(() => {
    setHistoryMeta({ idx: historyIdxRef.current, len: historyRef.current.length });
  }, []);

  const pushSnapshot = useCallback(
    (imgData: ImageData) => {
      const next = historyRef.current.slice(0, historyIdxRef.current + 1);
      next.push(new ImageData(new Uint8ClampedArray(imgData.data), imgData.width, imgData.height));
      if (next.length > 25) next.shift();
      historyRef.current = next;
      historyIdxRef.current = next.length - 1;
      syncHistoryMeta();
    },
    [syncHistoryMeta]
  );

  const renderDisplayCanvas = useCallback(() => {
    const disp = displayCanvasRef.current;
    const work = workCanvasRef.current;
    if (!disp || !work) return;
    if (disp.width !== work.width || disp.height !== work.height) {
      disp.width = work.width;
      disp.height = work.height;
    }
    const dctx = disp.getContext("2d")!;
    dctx.clearRect(0, 0, disp.width, disp.height);
    if (backdrop !== "transparent") {
      if (backdrop === "white") dctx.fillStyle = "#FFFFFF";
      else if (backdrop === "darkroom") dctx.fillStyle = "#181A1E";
      else if (backdrop === "sage") dctx.fillStyle = "#2E9E66";
      else dctx.fillStyle = customColor;
      dctx.fillRect(0, 0, disp.width, disp.height);
    }
    dctx.drawImage(work, 0, 0);
  }, [backdrop, customColor]);

  const commitWorkCanvasToUrls = useCallback(async () => {
    const work = workCanvasRef.current;
    if (!work) return;
    const pngUrl = work.toDataURL("image/png");
    setCutoutUrl(pngUrl);
    const comp = await compositeBackdropOverCutout(pngUrl, backdrop, customColor);
    setPreviewUrl(comp.dataUrl);
    setOutBytes(comp.estimatedBytes);
  }, [backdrop, customColor]);

  const loadCutoutIntoBuffers = useCallback(
    async (origSrc: string, cutoutSrc: string, resetHistory = true) => {
      const [origImg, cutImg] = await Promise.all([loadHtmlImage(origSrc), loadHtmlImage(cutoutSrc)]);
      const maxDim = 1400;
      const scale = Math.min(1, maxDim / Math.max(origImg.naturalWidth, origImg.naturalHeight));
      const w = Math.max(1, Math.round(origImg.naturalWidth * scale));
      const h = Math.max(1, Math.round(origImg.naturalHeight * scale));

      const srcCanvas = document.createElement("canvas");
      srcCanvas.width = w;
      srcCanvas.height = h;
      srcCanvas.getContext("2d")!.drawImage(origImg, 0, 0, w, h);
      sourceCanvasRef.current = srcCanvas;

      const workCanvas = document.createElement("canvas");
      workCanvas.width = w;
      workCanvas.height = h;
      const wctx = workCanvas.getContext("2d")!;
      wctx.drawImage(cutImg, 0, 0, w, h);
      workCanvasRef.current = workCanvas;

      if (resetHistory) {
        const snap = wctx.getImageData(0, 0, w, h);
        historyRef.current = [new ImageData(new Uint8ClampedArray(snap.data), w, h)];
        historyIdxRef.current = 0;
        syncHistoryMeta();
      }

      renderDisplayCanvas();
    },
    [renderDisplayCanvas, syncHistoryMeta]
  );

  // Initialize buffers & run fast safe perimeter matte when a new image arrives
  useEffect(() => {
    if (!media || media.kind !== "image") return;
    let cancelled = false;
    setError(null);
    setNeuralProgress(null);
    setCutoutSourceLabel("matte");
    setStageMode("compare");
    setHasUnsavedChanges(false);

    void (async () => {
      try {
        const res = await renderBgEraserLocal({
          src: media.dataUrl,
          tolerance,
          feather,
          edgeContrast,
          backdrop,
          customBackdropColor: customColor,
        });
        if (cancelled) return;
        setCutoutUrl(res.cutoutPngDataUrl);
        setPreviewUrl(res.dataUrl);
        setOutBytes(res.estimatedBytes);
        await loadCutoutIntoBuffers(media.dataUrl, res.cutoutPngDataUrl, true);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to initialize eraser.");
      }
    })();

    return () => {
      cancelled = true;
    };
    // Only re-initialize full buffers when media changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media?.id]);

  // Update preview backdrop whenever backdrop changes without destroying neural/manual cutouts
  useEffect(() => {
    if (!cutoutUrl) return;
    let cancelled = false;
    void compositeBackdropOverCutout(cutoutUrl, backdrop, customColor).then((comp) => {
      if (cancelled) return;
      setPreviewUrl(comp.dataUrl);
      setOutBytes(comp.estimatedBytes);
      renderDisplayCanvas();
    });
    return () => {
      cancelled = true;
    };
  }, [backdrop, customColor, cutoutUrl, renderDisplayCanvas]);

  // Re-render display canvas when switching to manual mode
  useEffect(() => {
    if (stageMode === "manual") {
      renderDisplayCanvas();
    }
  }, [stageMode, renderDisplayCanvas]);

  const handleUndo = useCallback(() => {
    const work = workCanvasRef.current;
    if (!work || historyIdxRef.current <= 0) return;
    historyIdxRef.current -= 1;
    const snap = historyRef.current[historyIdxRef.current];
    work.getContext("2d")!.putImageData(snap, 0, 0);
    syncHistoryMeta();
    renderDisplayCanvas();
    void commitWorkCanvasToUrls();
  }, [commitWorkCanvasToUrls, renderDisplayCanvas, syncHistoryMeta]);

  const handleRedo = useCallback(() => {
    const work = workCanvasRef.current;
    if (!work || historyIdxRef.current >= historyRef.current.length - 1) return;
    historyIdxRef.current += 1;
    const snap = historyRef.current[historyIdxRef.current];
    work.getContext("2d")!.putImageData(snap, 0, 0);
    syncHistoryMeta();
    renderDisplayCanvas();
    void commitWorkCanvasToUrls();
  }, [commitWorkCanvasToUrls, renderDisplayCanvas, syncHistoryMeta]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (stageMode !== "manual") return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stageMode, handleUndo, handleRedo]);

  const handleExport = useCallback(async (): Promise<boolean> => {
    if (!media || media.kind !== "image") return false;
    const out = backdrop === "transparent" ? cutoutUrl || previewUrl : previewUrl || cutoutUrl;
    if (!out) return false;
    const base = media.name.replace(/\.[^/.]+$/, "");
    const fileName = `${base}_cutout.png`;
    await triggerFileDownload(out, fileName);
    onExportComplete({
      id: `job-${Date.now()}`,
      toolId: "bg-eraser",
      toolName: "Background Eraser",
      fileName,
      mimeType: "image/png",
      originalBytes: media.sizeBytes,
      outputBytes: outBytes || media.sizeBytes,
      dataUrl: out,
      createdAt: Date.now(),
    });
    setHasUnsavedChanges(false);
    return true;
  }, [backdrop, cutoutUrl, media, onExportComplete, outBytes, previewUrl]);

  const handleDiscard = useCallback(() => {
    setTolerance(22);
    setFeather(2);
    setEdgeContrast(45);
    setBackdrop("transparent");
    setCutoutSourceLabel("matte");
    setHasUnsavedChanges(false);
    onMediaChange(null);
  }, [onMediaChange]);

  const isDirty = Boolean(
    media &&
      media.kind === "image" &&
      (hasUnsavedChanges || historyMeta.len > 1) &&
      (previewUrl || cutoutUrl)
  );

  useEffect(() => {
    if (!registerExitGuard) return;
    registerExitGuard(
      isDirty
        ? {
            isDirty: true,
            editorName: "Penghapus Latar",
            title: "Simpan atau Buang Potongan Latar?",
            description: `Hasil hapus latar untuk "${media?.name || "foto"}" belum disimpan.`,
            saveLabel: "Simpan PNG",
            discardLabel: "Buang Perubahan",
            onSave: handleExport,
            onDiscard: handleDiscard,
          }
        : null
    );
    return () => registerExitGuard(null);
  }, [registerExitGuard, isDirty, media?.name, handleExport, handleDiscard]);

  if (!media || media.kind !== "image") {
    return (
      <MediaDropPrompt
        mode="image"
        title="Penghapus Latar & Potong Subjek"
        description="Pisahkan subjek secara rapi dengan Neural AI lokal, AI Gemini, atau rapikan detail tepi dengan kuas hapus, pulihkan, dan tongkat seleksi."
        onMediaLoaded={onMediaChange}
      />
    );
  }

  const handleNeuralCutout = async () => {
    setNeuralLoading(true);
    setError(null);
    setNeuralProgress({ pct: 5, label: "Memulai pemisahan subjek..." });
    try {
      const res = await removeBackgroundNeural(media.dataUrl, (pct, label) => {
        setNeuralProgress({ pct, label });
      });
      setCutoutSourceLabel("neural");
      setCutoutUrl(res.cutoutPngDataUrl);
      const comp = await compositeBackdropOverCutout(res.cutoutPngDataUrl, backdrop, customColor);
      setPreviewUrl(comp.dataUrl);
      setOutBytes(comp.estimatedBytes);
      setHasUnsavedChanges(true);
      await loadCutoutIntoBuffers(media.dataUrl, res.cutoutPngDataUrl, true);
    } catch (err) {
      setError(
        err instanceof Error
          ? `Pemisahan otomatis gagal (${err.message}). Coba Mode Tepian Lokal + Kuas Manual atau AI Gemini.`
          : "Pemisahan latar gagal."
      );
    } finally {
      setNeuralLoading(false);
    }
  };

  const handleAiCutout = async () => {
    setAiLoading(true);
    setError(null);
    setErrorNeedsSettings(false);
    try {
      const res = await requestAiImageEdit({
        mode: "bg-eraser",
        imageBase64: media.dataUrl,
        mimeType: media.mimeType,
      });
      const alphaPng = await matteWhiteBackdropToAlpha(res.imageDataUrl);
      setCutoutSourceLabel("gemini");
      setCutoutUrl(alphaPng);
      const comp = await compositeBackdropOverCutout(alphaPng, backdrop, customColor);
      setPreviewUrl(comp.dataUrl);
      setOutBytes(comp.estimatedBytes);
      setHasUnsavedChanges(true);
      await loadCutoutIntoBuffers(media.dataUrl, alphaPng, true);
    } catch (err) {
      setErrorNeedsSettings(isAiSettingsError(err));
      setError(err instanceof Error ? err.message : "Pemotongan AI gagal.");
    } finally {
      setAiLoading(false);
    }
  };

  const handleApplyLocalMatte = async (nextTol = tolerance, nextFeather = feather, nextContrast = edgeContrast) => {
    try {
      const res = await renderBgEraserLocal({
        src: media.dataUrl,
        tolerance: nextTol,
        feather: nextFeather,
        edgeContrast: nextContrast,
        backdrop,
        customBackdropColor: customColor,
      });
      setCutoutSourceLabel("matte");
      setCutoutUrl(res.cutoutPngDataUrl);
      setPreviewUrl(res.dataUrl);
      setOutBytes(res.estimatedBytes);
      setHasUnsavedChanges(true);
      await loadCutoutIntoBuffers(media.dataUrl, res.cutoutPngDataUrl, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pemotongan tepi lokal gagal.");
    }
  };

  const handleResetToOriginal = async () => {
    setError(null);
    setCutoutSourceLabel("manual");
    await loadCutoutIntoBuffers(media.dataUrl, media.dataUrl, true);
    await commitWorkCanvasToUrls();
  };

  // Manual Brush / Restore / Magic Wand pointer helpers
  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const disp = displayCanvasRef.current;
    if (!disp) return null;
    const rect = disp.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = ((e.clientX - rect.left) / rect.width) * disp.width;
    const y = ((e.clientY - rect.top) / rect.height) * disp.height;
    return {
      x,
      y,
      displayX: e.clientX - rect.left,
      displayY: e.clientY - rect.top,
      displayScale: rect.width / disp.width,
    };
  };

  const paintBrushStamp = (x0: number, y0: number, x1: number, y1: number) => {
    const work = workCanvasRef.current;
    const src = sourceCanvasRef.current;
    if (!work || !src) return;
    const wctx = work.getContext("2d")!;
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const step = Math.max(2, brushSize * 0.22);
    const steps = Math.max(1, Math.ceil(dist / step));
    const radius = brushSize / 2;
    const innerR = radius * Math.max(0, 1 - brushSoftness / 100);

    if (manualTool === "erase") {
      wctx.save();
      wctx.globalCompositeOperation = "destination-out";
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const px = x0 + (x1 - x0) * t;
        const py = y0 + (y1 - y0) * t;
        if (brushSoftness <= 5) {
          wctx.fillStyle = "rgba(0,0,0,1)";
          wctx.beginPath();
          wctx.arc(px, py, radius, 0, Math.PI * 2);
          wctx.fill();
        } else {
          const grad = wctx.createRadialGradient(px, py, innerR, px, py, radius);
          grad.addColorStop(0, "rgba(0,0,0,1)");
          grad.addColorStop(1, "rgba(0,0,0,0)");
          wctx.fillStyle = grad;
          wctx.beginPath();
          wctx.arc(px, py, radius, 0, Math.PI * 2);
          wctx.fill();
        }
      }
      wctx.restore();
    } else if (manualTool === "restore") {
      // Stamp original image pixels safely into circular clip/brush mask
      const stamp = document.createElement("canvas");
      stamp.width = Math.ceil(brushSize + 4);
      stamp.height = Math.ceil(brushSize + 4);
      const sctx = stamp.getContext("2d")!;
      const half = stamp.width / 2;

      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const px = x0 + (x1 - x0) * t;
        const py = y0 + (y1 - y0) * t;

        sctx.clearRect(0, 0, stamp.width, stamp.height);
        sctx.globalCompositeOperation = "source-over";
        if (brushSoftness <= 5) {
          sctx.fillStyle = "#000";
          sctx.beginPath();
          sctx.arc(half, half, radius, 0, Math.PI * 2);
          sctx.fill();
        } else {
          const grad = sctx.createRadialGradient(half, half, innerR, half, half, radius);
          grad.addColorStop(0, "rgba(0,0,0,1)");
          grad.addColorStop(1, "rgba(0,0,0,0)");
          sctx.fillStyle = grad;
          sctx.beginPath();
          sctx.arc(half, half, radius, 0, Math.PI * 2);
          sctx.fill();
        }
        sctx.globalCompositeOperation = "source-in";
        sctx.drawImage(
          src,
          px - half,
          py - half,
          stamp.width,
          stamp.height,
          0,
          0,
          stamp.width,
          stamp.height
        );
        wctx.drawImage(stamp, px - half, py - half);
      }
    }
    renderDisplayCanvas();
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = getCanvasPoint(e);
    const work = workCanvasRef.current;
    if (!pt || !work) return;

    if (manualTool === "wand") {
      const wctx = work.getContext("2d")!;
      const current = wctx.getImageData(0, 0, work.width, work.height);
      const { imageData, erasedCount } = applyMagicWandFloodErase(
        current,
        pt.x,
        pt.y,
        wandTolerance,
        feather
      );
      if (erasedCount > 0) {
        wctx.putImageData(imageData, 0, 0);
        setCutoutSourceLabel("manual");
        pushSnapshot(imageData);
        renderDisplayCanvas();
        void commitWorkCanvasToUrls();
      }
      return;
    }

    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    isPaintingRef.current = true;
    lastPtRef.current = { x: pt.x, y: pt.y };
    paintBrushStamp(pt.x, pt.y, pt.x, pt.y);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = getCanvasPoint(e);
    if (!pt) return;
    setCursorInfo({ x: pt.displayX, y: pt.displayY, visible: true });

    if (!isPaintingRef.current || !lastPtRef.current || manualTool === "wand") return;
    paintBrushStamp(lastPtRef.current.x, lastPtRef.current.y, pt.x, pt.y);
    lastPtRef.current = { x: pt.x, y: pt.y };
  };

  const handleCanvasPointerUp = () => {
    if (!isPaintingRef.current) return;
    isPaintingRef.current = false;
    lastPtRef.current = null;
    const work = workCanvasRef.current;
    if (work) {
      const snap = work.getContext("2d")!.getImageData(0, 0, work.width, work.height);
      setCutoutSourceLabel("manual");
      setHasUnsavedChanges(true);
      pushSnapshot(snap);
      void commitWorkCanvasToUrls();
    }
  };

  const sourceTagText =
    cutoutSourceLabel === "neural"
      ? "Potongan Neural"
      : cutoutSourceLabel === "gemini"
        ? "Potongan AI Gemini"
        : cutoutSourceLabel === "manual"
          ? "Edit Manual"
          : "Pratinjau Transparan";

  const brushRingPx = Math.max(
    8,
    brushSize *
      (displayCanvasRef.current
        ? displayCanvasRef.current.getBoundingClientRect().width / Math.max(1, displayCanvasRef.current.width)
        : 0.6)
  );

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0">
      {/* Main Canvas / Compare Viewport */}
      <div className="flex-1 flex flex-col min-w-0 min-h-[400px]">
        {/* Stage Top Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[#2A2E35] bg-[#181A1E]">
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#111214] border border-[#2A2E35]">
            <button
              type="button"
              onClick={() => setStageMode("compare")}
              className={`min-h-[38px] px-3 rounded-md text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                stageMode === "compare" ? "bg-[#202328] text-[#F2F0EB]" : "text-[#8E939E] hover:text-[#F2F0EB]"
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              Bandingkan
            </button>
            <button
              type="button"
              onClick={() => setStageMode("manual")}
              className={`min-h-[38px] px-3 rounded-md text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                stageMode === "manual"
                  ? "bg-[#E85D2A] text-[#111214] font-semibold"
                  : "text-[#8E939E] hover:text-[#F2F0EB]"
              }`}
            >
              <Eraser className="w-3.5 h-3.5" />
              Kuas Manual
            </button>
          </div>

          {stageMode === "manual" && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setManualTool("erase")}
                className={`min-h-[38px] px-2.5 rounded-md border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap ${
                  manualTool === "erase"
                    ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                    : "border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
                }`}
              >
                <Eraser className="w-3.5 h-3.5 text-[#E85D2A]" />
                Hapus
              </button>
              <button
                type="button"
                onClick={() => setManualTool("restore")}
                className={`min-h-[38px] px-2.5 rounded-md border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap ${
                  manualTool === "restore"
                    ? "border-[#2E9E66] bg-[#2E9E66]/15 text-[#F2F0EB]"
                    : "border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
                }`}
              >
                <Paintbrush className="w-3.5 h-3.5 text-[#2E9E66]" />
                Pulihkan
              </button>
              <button
                type="button"
                onClick={() => setManualTool("wand")}
                className={`min-h-[38px] px-2.5 rounded-md border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap ${
                  manualTool === "wand"
                    ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                    : "border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
                }`}
              >
                <Wand2 className="w-3.5 h-3.5 text-[#E85D2A]" />
                Seleksi
              </button>

              <span className="w-px h-5 bg-[#2A2E35] mx-0.5 hidden sm:inline-block" aria-hidden="true" />

              <button
                type="button"
                disabled={historyMeta.idx <= 0}
                onClick={handleUndo}
                aria-label="Urungkan"
                className="min-h-[38px] min-w-[38px] px-2 rounded-md border border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB] disabled:opacity-40 flex items-center justify-center"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={historyMeta.idx >= historyMeta.len - 1}
                onClick={handleRedo}
                aria-label="Ulangi"
                className="min-h-[38px] min-w-[38px] px-2 rounded-md border border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB] disabled:opacity-40 flex items-center justify-center"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowAlphaGrid((v) => !v)}
                aria-label="Tampilkan kotak transparan"
                className={`min-h-[38px] min-w-[38px] px-2 rounded-md border flex items-center justify-center ${
                  showAlphaGrid
                    ? "border-[#E85D2A] text-[#F2F0EB] bg-[#E85D2A]/15"
                    : "border-[#2A2E35] text-[#8E939E] bg-[#111214]"
                }`}
              >
                <Grid className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Viewport Body */}
        {stageMode === "compare" ? (
          <div className="flex-1 flex flex-col min-h-0">
            <SplitCompareCanvas
              beforeSrc={media.dataUrl}
              afterSrc={previewUrl}
              beforeLabel="Asli"
              afterLabel={sourceTagText}
              checkerboard={true}
              clickHint="Jalankan Hapus Latar Otomatis atau masuk ke Kuas Manual untuk merapikan tepi."
              footerMeta={`PNG Alpha · ~${formatBytes(outBytes)}`}
            />
          </div>
        ) : (
          <div className="flex-1 flex flex-col min-h-0">
            <div
              className={`relative flex-1 min-h-[300px] sm:min-h-[420px] overflow-auto flex items-center justify-center p-4 sm:p-6 ${
                showAlphaGrid ? "alpha-checkerboard" : "studio-dot-grid"
              }`}
            >
              <div className="relative inline-block">
                <canvas
                  ref={displayCanvasRef}
                  onPointerDown={handleCanvasPointerDown}
                  onPointerMove={handleCanvasPointerMove}
                  onPointerUp={handleCanvasPointerUp}
                  onPointerCancel={handleCanvasPointerUp}
                  onPointerLeave={() => {
                    setCursorInfo((c) => ({ ...c, visible: false }));
                    handleCanvasPointerUp();
                  }}
                  style={{ touchAction: "none" }}
                  className={`max-w-full max-h-[58vh] w-auto h-auto rounded border border-[#2A2E35] shadow-2xl block ${
                    manualTool === "wand" ? "cursor-crosshair" : "cursor-none"
                  }`}
                />
                {cursorInfo.visible && manualTool !== "wand" && (
                  <div
                    aria-hidden="true"
                    style={{
                      left: cursorInfo.x,
                      top: cursorInfo.y,
                      width: brushRingPx,
                      height: brushRingPx,
                    }}
                    className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 ${
                      manualTool === "restore" ? "border-[#2E9E66]" : "border-[#E85D2A]"
                    } shadow-[0_0_0_1px_rgba(17,18,20,0.85)]`}
                  />
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-t border-[#2A2E35] bg-[#181A1E] text-xs text-[#8E939E]">
              <span>
                {manualTool === "erase"
                  ? "Usap bagian latar yang ingin dihapus menjadi transparan."
                  : manualTool === "restore"
                    ? "Usap bagian subjek yang terhapus untuk memulihkannya."
                    : "Ketuk area latar yang tersisa untuk menghapus warna serupa sekaligus."}
              </span>
              <span className="font-mono-tabular text-[#F2F0EB]">PNG Alpha · ~{formatBytes(outBytes)}</span>
            </div>
          </div>
        )}
      </div>

      {/* Right Control Sidebar */}
      <aside className="w-full lg:w-[330px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#2A2E35] bg-[#181A1E] p-4 space-y-4 overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-[#F2F0EB]">Penghapus Latar</h2>
            <p className="text-xs text-[#8E939E] truncate">{media.name}</p>
          </div>
          <button
            type="button"
            onClick={() =>
              confirmIfDirty ? confirmIfDirty(() => onMediaChange(null)) : onMediaChange(null)
            }
            className="min-h-[40px] px-3 rounded-md border border-[#2A2E35] text-xs text-[#8E939E] hover:text-[#F2F0EB] flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Ganti
          </button>
        </div>

        {/* Auto Subject Segmentation Actions */}
        <div className="space-y-2">
          <button
            type="button"
            disabled={neuralLoading || aiLoading}
            onClick={() => void handleNeuralCutout()}
            className="w-full min-h-[46px] rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] disabled:opacity-60 text-xs font-semibold text-[#111214] flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
          >
            {neuralLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Menghapus Latar...
              </>
            ) : (
              <>
                <Cpu className="w-4 h-4" />
                Hapus Latar Otomatis (Lokal)
              </>
            )}
          </button>

          {neuralLoading && neuralProgress && (
            <div className="pt-1 space-y-1.5">
              <div className="flex justify-between text-[11px] text-[#8E939E]">
                <span className="truncate">{neuralProgress.label}</span>
                <span className="font-mono-tabular text-[#F2F0EB]">{neuralProgress.pct}%</span>
              </div>
              <div className="w-full h-1.5 bg-[#111214] rounded-sm overflow-hidden">
                <div className="h-full bg-[#E85D2A] transition-all" style={{ width: `${neuralProgress.pct}%` }} />
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={aiLoading || neuralLoading}
            onClick={() => void handleAiCutout()}
            className="w-full min-h-[44px] rounded-lg border border-[#2A2E35] bg-[#202328] hover:bg-[#2A2E35] disabled:opacity-50 text-xs font-semibold text-[#F2F0EB] flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
          >
            {aiLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-[#E85D2A]" />
                Memotong dengan Gemini...
              </>
            ) : (
              <>
                <Wand2 className="w-3.5 h-3.5 text-[#E85D2A]" />
                Potong Latar AI Gemini
              </>
            )}
          </button>
        </div>

        {/* Manual Touch-Up Tool Settings */}
        <div className="space-y-3 border-t border-[#2A2E35] pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#F2F0EB]">Kuas Sentuh Manual</span>
            <button
              type="button"
              onClick={() => void handleResetToOriginal()}
              className="text-[11px] text-[#8E939E] hover:text-[#F2F0EB] flex items-center gap-1 whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              Pulihkan Foto Asli
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { id: "erase", label: "Hapus", icon: Eraser },
                { id: "restore", label: "Pulihkan", icon: Paintbrush },
                { id: "wand", label: "Seleksi", icon: Wand2 },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = stageMode === "manual" && manualTool === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setStageMode("manual");
                    setManualTool(t.id);
                  }}
                  className={`min-h-[44px] rounded-md border text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                    active
                      ? "border-[#E85D2A] bg-[#E85D2A]/18 text-[#F2F0EB]"
                      : "border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 text-[#E85D2A]" />
                  {t.label}
                </button>
              );
            })}
          </div>

          {manualTool === "wand" ? (
            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-[#8E939E]">Toleransi Seleksi</span>
                <span className="font-mono-tabular text-[#F2F0EB]">{wandTolerance}%</span>
              </div>
              <input
                type="range"
                min={5}
                max={80}
                value={wandTolerance}
                onChange={(e) => setWandTolerance(Number(e.target.value))}
                className="w-full accent-[#E85D2A] h-9"
              />
            </div>
          ) : (
            <>
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-[#8E939E]">Ukuran Kuas</span>
                  <span className="font-mono-tabular text-[#F2F0EB]">{brushSize} px</span>
                </div>
                <input
                  type="range"
                  min={6}
                  max={120}
                  value={brushSize}
                  onChange={(e) => setBrushSize(Number(e.target.value))}
                  className="w-full accent-[#E85D2A] h-9"
                />
              </div>
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-[#8E939E]">Kelembutan Kuas</span>
                  <span className="font-mono-tabular text-[#F2F0EB]">{brushSoftness}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={brushSoftness}
                  onChange={(e) => setBrushSoftness(Number(e.target.value))}
                  className="w-full accent-[#E85D2A] h-9"
                />
              </div>
            </>
          )}
        </div>

        {/* Edge-Safe Color Flood Matte (Secondary / Studio Solid Backdrops) */}
        <div className="space-y-2.5 border-t border-[#2A2E35] pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#F2F0EB]">Hapus Latar Polos Tepi</span>
            <button
              type="button"
              onClick={() => void handleApplyLocalMatte()}
              className="text-[11px] font-semibold text-[#E85D2A] hover:underline whitespace-nowrap"
            >
              Ulangi Sudut
            </button>
          </div>
          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-[#8E939E]">Toleransi</span>
              <span className="font-mono-tabular text-[#F2F0EB]">{tolerance}%</span>
            </div>
            <input
              type="range"
              min={5}
              max={75}
              value={tolerance}
              onChange={(e) => {
                const v = Number(e.target.value);
                setTolerance(v);
                void handleApplyLocalMatte(v, feather, edgeContrast);
              }}
              className="w-full accent-[#E85D2A] h-8"
            />
          </div>
          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-[#8E939E]">Haluskan Tepi</span>
              <span className="font-mono-tabular text-[#F2F0EB]">{feather} px</span>
            </div>
            <input
              type="range"
              min={0}
              max={8}
              value={feather}
              onChange={(e) => {
                const v = Number(e.target.value);
                setFeather(v);
                void handleApplyLocalMatte(tolerance, v, edgeContrast);
              }}
              className="w-full accent-[#E85D2A] h-8"
            />
          </div>
        </div>

        {/* Backdrop Replacement */}
        <div className="space-y-2 border-t border-[#2A2E35] pt-3">
          <div className="text-xs font-medium text-[#F2F0EB]">Latar Pengganti</div>
          <div className="grid grid-cols-5 gap-1.5">
            {(
              [
                { id: "transparent", label: "Alpha" },
                { id: "white", label: "Putih" },
                { id: "darkroom", label: "Gelap" },
                { id: "sage", label: "Sage" },
                { id: "custom", label: "Kustom" },
              ] as const
            ).map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => {
                  setBackdrop(b.id);
                  setHasUnsavedChanges(true);
                }}
                className={`min-h-[40px] rounded-md border text-[11px] font-medium whitespace-nowrap ${
                  backdrop === b.id
                    ? "border-[#E85D2A] bg-[#E85D2A]/20 text-[#F2F0EB]"
                    : "border-[#2A2E35] bg-[#111214] text-[#8E939E]"
                }`}
              >
                {b.label}
              </button>
            ))}
          </div>
          {backdrop === "custom" && (
            <input
              type="color"
              value={customColor}
              onChange={(e) => {
                setCustomColor(e.target.value);
                setHasUnsavedChanges(true);
              }}
              className="w-full h-9 rounded bg-[#111214] border border-[#2A2E35] cursor-pointer"
            />
          )}
        </div>

        {error && (
          <AiErrorBanner
            message={error}
            showSettingsAction={errorNeedsSettings}
            onOpenAiSettings={onOpenAiSettings}
          />
        )}

        <button
          type="button"
          onClick={() => {
            const url = cutoutUrl || previewUrl;
            if (!url) return;
            onSendToTool("wa-sticker", {
              ...media,
              id: `cutout-${Date.now()}`,
              mimeType: "image/png",
              dataUrl: url,
            });
          }}
          className="w-full min-h-[44px] rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] flex items-center justify-center gap-2 whitespace-nowrap"
        >
          Jadikan Stiker WhatsApp
          <ArrowRight className="w-3.5 h-3.5 text-[#E85D2A]" />
        </button>

        <button
          type="button"
          disabled={!previewUrl && !cutoutUrl}
          onClick={() => void handleExport()}
          className="w-full min-h-[46px] rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] disabled:opacity-50 text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 whitespace-nowrap"
        >
          <Download className="w-4 h-4" />
          Ekspor PNG Transparan
        </button>
      </aside>
    </div>
  );
};
