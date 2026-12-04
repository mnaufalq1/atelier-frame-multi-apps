import React, { useRef, useState } from "react";
import { PhotoCropRect, PhotoGradeState } from "../../types/studio";

type CropAspectPreset = PhotoGradeState["aspectCrop"] | "4:5";

interface PhotoCropOverlayProps {
  cropRect: PhotoCropRect;
  aspectCrop: CropAspectPreset;
  onChange: (nextRect: PhotoCropRect) => void;
  onCommit: (nextRect: PhotoCropRect) => void;
}

type DragHandle = "move" | "nw" | "ne" | "sw" | "se" | "n" | "s" | "w" | "e";

const MIN_SIZE = 0.08;

function getTargetRatio(aspect: CropAspectPreset): number | null {
  if (aspect === "free") return null;
  const [w, h] = aspect.split(":").map(Number);
  if (!w || !h) return null;
  return w / h;
}

function clampRect(r: PhotoCropRect): PhotoCropRect {
  const width = Math.max(MIN_SIZE, Math.min(1, r.width));
  const height = Math.max(MIN_SIZE, Math.min(1, r.height));
  const x = Math.max(0, Math.min(1 - width, r.x));
  const y = Math.max(0, Math.min(1 - height, r.y));
  return { x, y, width, height };
}

export const PhotoCropOverlay: React.FC<PhotoCropOverlayProps> = ({
  cropRect,
  aspectCrop,
  onChange,
  onCommit,
}) => {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    handle: DragHandle;
    startX: number;
    startY: number;
    startRect: PhotoCropRect;
    boxW: number;
    boxH: number;
  } | null>(null);
  const latestRectRef = useRef<PhotoCropRect>(cropRect);
  latestRectRef.current = cropRect;
  const [activeDrag, setActiveDrag] = useState(false);

  const startDrag = (handle: DragHandle, e: React.PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    e.preventDefault();
    const el = overlayRef.current;
    if (!el) return;
    const bounds = el.getBoundingClientRect();
    if (bounds.width <= 10 || bounds.height <= 10) return;

    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startRect: { ...cropRect },
      boxW: bounds.width,
      boxH: bounds.height,
    };
    setActiveDrag(true);
  };

  const computeNextRect = (clientX: number, clientY: number): PhotoCropRect | null => {
    const drag = dragRef.current;
    if (!drag) return null;

    const dx = (clientX - drag.startX) / drag.boxW;
    const dy = (clientY - drag.startY) / drag.boxH;
    const s = drag.startRect;

    if (drag.handle === "move") {
      return clampRect({
        x: s.x + dx,
        y: s.y + dy,
        width: s.width,
        height: s.height,
      });
    }

    const targetRatio = getTargetRatio(aspectCrop);
    const imgAspect = drag.boxW / drag.boxH;

    if (targetRatio === null) {
      let left = s.x;
      let right = s.x + s.width;
      let top = s.y;
      let bottom = s.y + s.height;

      if (drag.handle.includes("w")) {
        left = Math.max(0, Math.min(right - MIN_SIZE, s.x + dx));
      }
      if (drag.handle.includes("e")) {
        right = Math.min(1, Math.max(left + MIN_SIZE, s.x + s.width + dx));
      }
      if (drag.handle.includes("n")) {
        top = Math.max(0, Math.min(bottom - MIN_SIZE, s.y + dy));
      }
      if (drag.handle.includes("s")) {
        bottom = Math.min(1, Math.max(top + MIN_SIZE, s.y + s.height + dy));
      }

      return clampRect({
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
      });
    }

    // Locked aspect ratio in normalized image space
    const normRatio = targetRatio / imgAspect;
    const minW = Math.max(MIN_SIZE, MIN_SIZE * normRatio);

    if (drag.handle === "nw" || drag.handle === "ne" || drag.handle === "sw" || drag.handle === "se") {
      const isLeft = drag.handle.includes("w");
      const isTop = drag.handle.includes("n");
      const anchorX = isLeft ? s.x + s.width : s.x;
      const anchorY = isTop ? s.y + s.height : s.y;

      const maxAvailW = isLeft ? anchorX : 1 - anchorX;
      const maxAvailH = isTop ? anchorY : 1 - anchorY;
      const maxW = Math.min(maxAvailW, maxAvailH * normRatio);

      const candWFromX = isLeft ? s.width - dx : s.width + dx;
      const candHFromY = isTop ? s.height - dy : s.height + dy;
      const candWFromY = candHFromY * normRatio;

      const desiredW = Math.abs(dx) * drag.boxW >= Math.abs(dy) * drag.boxH ? candWFromX : candWFromY;
      const nextW = Math.max(minW, Math.min(maxW, desiredW));
      const nextH = nextW / normRatio;

      return clampRect({
        x: isLeft ? anchorX - nextW : anchorX,
        y: isTop ? anchorY - nextH : anchorY,
        width: nextW,
        height: nextH,
      });
    }

    // Edge drag with locked aspect ratio
    if (drag.handle === "w" || drag.handle === "e") {
      const isLeft = drag.handle === "w";
      const anchorX = isLeft ? s.x + s.width : s.x;
      const centerY = s.y + s.height / 2;
      const maxAvailW = isLeft ? anchorX : 1 - anchorX;
      const maxW = Math.min(maxAvailW, 1 * normRatio);
      const desiredW = isLeft ? s.width - dx : s.width + dx;
      const nextW = Math.max(minW, Math.min(maxW, desiredW));
      const nextH = nextW / normRatio;
      const nextY = Math.max(0, Math.min(1 - nextH, centerY - nextH / 2));
      return clampRect({
        x: isLeft ? anchorX - nextW : anchorX,
        y: nextY,
        width: nextW,
        height: nextH,
      });
    }

    const isTop = drag.handle === "n";
    const anchorY = isTop ? s.y + s.height : s.y;
    const centerX = s.x + s.width / 2;
    const maxAvailH = isTop ? anchorY : 1 - anchorY;
    const maxH = Math.min(maxAvailH, 1 / normRatio);
    const minH = minW / normRatio;
    const desiredH = isTop ? s.height - dy : s.height + dy;
    const nextH = Math.max(minH, Math.min(maxH, desiredH));
    const nextW = nextH * normRatio;
    const nextX = Math.max(0, Math.min(1 - nextW, centerX - nextW / 2));
    return clampRect({
      x: nextX,
      y: isTop ? anchorY - nextH : anchorY,
      width: nextW,
      height: nextH,
    });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragRef.current) return;
    const next = computeNextRect(e.clientX, e.clientY);
    if (next) {
      latestRectRef.current = next;
      onChange(next);
    }
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragRef.current) return;
    const next = computeNextRect(e.clientX, e.clientY) ?? latestRectRef.current;
    dragRef.current = null;
    setActiveDrag(false);
    onCommit(next);
  };

  const leftPct = cropRect.x * 100;
  const topPct = cropRect.y * 100;
  const widthPct = cropRect.width * 100;
  const heightPct = cropRect.height * 100;
  const rightPct = Math.max(0, 100 - leftPct - widthPct);
  const bottomPct = Math.max(0, 100 - topPct - heightPct);

  return (
    <div
      ref={overlayRef}
      className="absolute inset-0 select-none touch-none z-10"
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
    >
      {/* Dimmed outside mask */}
      <div
        className="absolute left-0 right-0 top-0 bg-[#111214]/70 pointer-events-none"
        style={{ height: `${topPct}%` }}
      />
      <div
        className="absolute left-0 right-0 bottom-0 bg-[#111214]/70 pointer-events-none"
        style={{ height: `${bottomPct}%` }}
      />
      <div
        className="absolute left-0 bg-[#111214]/70 pointer-events-none"
        style={{ top: `${topPct}%`, height: `${heightPct}%`, width: `${leftPct}%` }}
      />
      <div
        className="absolute right-0 bg-[#111214]/70 pointer-events-none"
        style={{ top: `${topPct}%`, height: `${heightPct}%`, width: `${rightPct}%` }}
      />

      {/* Interactive Crop Frame */}
      <div
        role="region"
        aria-label="Area potong foto"
        onPointerDown={(e) => startDrag("move", e)}
        style={{
          left: `${leftPct}%`,
          top: `${topPct}%`,
          width: `${widthPct}%`,
          height: `${heightPct}%`,
        }}
        className={`absolute border-[1.5px] border-[#E85D2A] cursor-move ${
          activeDrag ? "shadow-[0_0_0_1px_rgba(242,240,235,0.45)]" : ""
        }`}
      >
        {/* 3x3 Rule-of-Thirds Grid */}
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute left-1/3 top-0 bottom-0 w-px bg-[#F2F0EB]/25" />
          <div className="absolute left-2/3 top-0 bottom-0 w-px bg-[#F2F0EB]/25" />
          <div className="absolute top-1/3 left-0 right-0 h-px bg-[#F2F0EB]/25" />
          <div className="absolute top-2/3 left-0 right-0 h-px bg-[#F2F0EB]/25" />
        </div>

        {/* 4 Corner Handles (44px invisible touch hitboxes with crisp visual brackets) */}
        <button
          type="button"
          aria-label="Geser sudut kiri atas"
          onPointerDown={(e) => startDrag("nw", e)}
          className="absolute -left-5 -top-5 w-11 h-11 flex items-center justify-center cursor-nwse-resize touch-none"
        >
          <span className="w-4 h-4 border-t-[3px] border-l-[3px] border-[#F2F0EB] rounded-tl-[2px] shadow-sm" />
        </button>

        <button
          type="button"
          aria-label="Geser sudut kanan atas"
          onPointerDown={(e) => startDrag("ne", e)}
          className="absolute -right-5 -top-5 w-11 h-11 flex items-center justify-center cursor-nesw-resize touch-none"
        >
          <span className="w-4 h-4 border-t-[3px] border-r-[3px] border-[#F2F0EB] rounded-tr-[2px] shadow-sm" />
        </button>

        <button
          type="button"
          aria-label="Geser sudut kiri bawah"
          onPointerDown={(e) => startDrag("sw", e)}
          className="absolute -left-5 -bottom-5 w-11 h-11 flex items-center justify-center cursor-nesw-resize touch-none"
        >
          <span className="w-4 h-4 border-b-[3px] border-l-[3px] border-[#F2F0EB] rounded-bl-[2px] shadow-sm" />
        </button>

        <button
          type="button"
          aria-label="Geser sudut kanan bawah"
          onPointerDown={(e) => startDrag("se", e)}
          className="absolute -right-5 -bottom-5 w-11 h-11 flex items-center justify-center cursor-nwse-resize touch-none"
        >
          <span className="w-4 h-4 border-b-[3px] border-r-[3px] border-[#F2F0EB] rounded-br-[2px] shadow-sm" />
        </button>

        {/* 4 Edge Midpoint Grips */}
        <button
          type="button"
          aria-label="Geser sisi atas"
          onPointerDown={(e) => startDrag("n", e)}
          className="absolute left-1/2 -top-4 -translate-x-1/2 w-12 h-8 flex items-center justify-center cursor-ns-resize touch-none"
        >
          <span className="w-6 h-1 rounded-full bg-[#E85D2A]" />
        </button>
        <button
          type="button"
          aria-label="Geser sisi bawah"
          onPointerDown={(e) => startDrag("s", e)}
          className="absolute left-1/2 -bottom-4 -translate-x-1/2 w-12 h-8 flex items-center justify-center cursor-ns-resize touch-none"
        >
          <span className="w-6 h-1 rounded-full bg-[#E85D2A]" />
        </button>
        <button
          type="button"
          aria-label="Geser sisi kiri"
          onPointerDown={(e) => startDrag("w", e)}
          className="absolute -left-4 top-1/2 -translate-y-1/2 w-8 h-12 flex items-center justify-center cursor-ew-resize touch-none"
        >
          <span className="w-1 h-6 rounded-full bg-[#E85D2A]" />
        </button>
        <button
          type="button"
          aria-label="Geser sisi kanan"
          onPointerDown={(e) => startDrag("e", e)}
          className="absolute -right-4 top-1/2 -translate-y-1/2 w-8 h-12 flex items-center justify-center cursor-ew-resize touch-none"
        >
          <span className="w-1 h-6 rounded-full bg-[#E85D2A]" />
        </button>
      </div>
    </div>
  );
};
