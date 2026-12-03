import React, { useRef, useState } from "react";
import { ZoomIn, ZoomOut, RotateCcw, Grid, Columns2, Eye } from "lucide-react";

interface SplitCompareCanvasProps {
  beforeSrc: string;
  afterSrc: string | null;
  beforeLabel?: string;
  afterLabel?: string;
  checkerboard?: boolean;
  onImageClickNorm?: (norm: { xNorm: number; yNorm: number }) => void;
  clickHint?: string;
  footerMeta?: string;
  aspectOverlay?: string | null;
}

export const SplitCompareCanvas: React.FC<SplitCompareCanvasProps> = ({
  beforeSrc,
  afterSrc,
  beforeLabel = "Asli",
  afterLabel = "Hasil",
  checkerboard = false,
  onImageClickNorm,
  clickHint,
  footerMeta,
  aspectOverlay,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [splitPct, setSplitPct] = useState(52);
  const [compareMode, setCompareMode] = useState<"split" | "after" | "before">("split");
  const [zoom, setZoom] = useState(1);
  const [showGrid, setShowGrid] = useState(checkerboard);
  const [dragging, setDragging] = useState(false);

  const updateSplitFromClientX = (clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = Math.max(2, Math.min(98, ((clientX - rect.left) / rect.width) * 100));
    setSplitPct(pct);
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!onImageClickNorm || dragging) return;
    const imgEl = imgRef.current;
    if (!imgEl) return;
    const rect = imgEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const xNorm = (e.clientX - rect.left) / rect.width;
    const yNorm = (e.clientY - rect.top) / rect.height;
    if (xNorm >= 0 && xNorm <= 1 && yNorm >= 0 && yNorm <= 1) {
      onImageClickNorm({ xNorm, yNorm });
    }
  };

  const activeAfter = afterSrc || beforeSrc;

  return (
    <div className="flex flex-col h-full w-full">
      {/* Stage Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[#2A2E35] bg-[#181A1E]">
        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#111214] border border-[#2A2E35]">
          <button
            type="button"
            onClick={() => setCompareMode("split")}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 min-h-[38px] ${
              compareMode === "split"
                ? "bg-[#202328] text-[#F2F0EB]"
                : "text-[#8E939E] hover:text-[#F2F0EB]"
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
            Bagi Layar
          </button>
          <button
            type="button"
            onClick={() => setCompareMode("after")}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 min-h-[38px] ${
              compareMode === "after"
                ? "bg-[#202328] text-[#F2F0EB]"
                : "text-[#8E939E] hover:text-[#F2F0EB]"
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            Hasil
          </button>
          <button
            type="button"
            onClick={() => setCompareMode("before")}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[38px] ${
              compareMode === "before"
                ? "bg-[#202328] text-[#F2F0EB]"
                : "text-[#8E939E] hover:text-[#F2F0EB]"
            }`}
          >
            Asli
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            title="Tampilkan kotak transparan"
            className={`min-h-[38px] min-w-[38px] px-2.5 rounded-md border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              showGrid
                ? "border-[#E85D2A] text-[#F2F0EB] bg-[#E85D2A]/15"
                : "border-[#2A2E35] text-[#8E939E] hover:text-[#F2F0EB] bg-[#111214]"
            }`}
          >
            <Grid className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Kotak Alpha</span>
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
            aria-label="Perkecil"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-md border border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono-tabular text-xs text-[#8E939E] min-w-[44px] text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
            aria-label="Perbesar"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-md border border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          {zoom !== 1 && (
            <button
              type="button"
              onClick={() => setZoom(1)}
              aria-label="Reset zoom"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-md border border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Interactive Preview Frame */}
      <div
        className={`relative flex-1 min-h-[280px] sm:min-h-[380px] overflow-auto flex items-center justify-center p-4 sm:p-6 ${
          showGrid ? "alpha-checkerboard" : "studio-dot-grid"
        }`}
      >
        <div
          ref={containerRef}
          onClick={handleStageClick}
          onPointerMove={(e) => {
            if (dragging) updateSplitFromClientX(e.clientX);
          }}
          onPointerUp={() => setDragging(false)}
          onPointerLeave={() => setDragging(false)}
          style={{ transform: `scale(${zoom})`, transformOrigin: "center center" }}
          className={`relative inline-flex items-center justify-center max-w-full max-h-full select-none transition-transform duration-150 ${
            onImageClickNorm ? "cursor-crosshair" : ""
          }`}
        >
          {/* Base Before Image */}
          <img
            ref={imgRef}
            src={compareMode === "after" ? activeAfter : beforeSrc}
            alt="Studio comparison canvas"
            referrerPolicy="no-referrer"
            draggable={false}
            className="max-w-full max-h-[56vh] object-contain rounded border border-[#2A2E35] shadow-2xl"
          />

          {/* Clipped After Overlay for Split Mode */}
          {compareMode === "split" && (
            <div
              className="absolute inset-0 overflow-hidden pointer-events-none"
              style={{ clipPath: `inset(0 0 0 ${splitPct}%)` }}
            >
              <img
                src={activeAfter}
                alt="Processed studio preview"
                referrerPolicy="no-referrer"
                draggable={false}
                className="w-full h-full object-contain rounded"
              />
            </div>
          )}

          {/* Split Handle */}
          {compareMode === "split" && (
            <div
              role="slider"
              aria-label="Before and after split comparison"
              aria-valuemin={2}
              aria-valuemax={98}
              aria-valuenow={Math.round(splitPct)}
              tabIndex={0}
              onPointerDown={(e) => {
                e.stopPropagation();
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                setDragging(true);
                updateSplitFromClientX(e.clientX);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") setSplitPct((p) => Math.max(2, p - 4));
                if (e.key === "ArrowRight") setSplitPct((p) => Math.min(98, p + 4));
              }}
              style={{ left: `${splitPct}%` }}
              className="absolute top-0 bottom-0 -translate-x-1/2 w-8 flex items-center justify-center cursor-ew-resize touch-none z-10"
            >
              <div className="w-[2px] h-full bg-[#E85D2A] shadow-[0_0_0_1px_rgba(17,18,20,0.8)]" />
              <div className="absolute w-7 h-7 rounded-full bg-[#E85D2A] text-[#111214] font-bold text-xs flex items-center justify-center shadow-lg border-2 border-[#111214]">
                ↔
              </div>
            </div>
          )}

          {/* Labels */}
          {compareMode === "split" && (
            <>
              <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-[#111214]/85 border border-[#2A2E35] text-[11px] font-medium text-[#F2F0EB] pointer-events-none">
                {beforeLabel}
              </span>
              <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-[#111214]/85 border border-[#E85D2A]/60 text-[11px] font-medium text-[#F2F0EB] pointer-events-none">
                {afterLabel}
              </span>
            </>
          )}

          {aspectOverlay && (
            <span className="absolute bottom-2.5 left-2.5 px-2 py-0.5 rounded bg-[#111214]/85 border border-[#2A2E35] font-mono-tabular text-[11px] text-[#8E939E] pointer-events-none">
              {aspectOverlay}
            </span>
          )}
        </div>
      </div>

      {/* Bottom Readout Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-t border-[#2A2E35] bg-[#181A1E] text-xs text-[#8E939E]">
        <span>{clickHint || "Geser pembatas tengah untuk melihat detail sebelum ekspor."}</span>
        {footerMeta && <span className="font-mono-tabular text-[#F2F0EB]">{footerMeta}</span>}
      </div>
    </div>
  );
};
