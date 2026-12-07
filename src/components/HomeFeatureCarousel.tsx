import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Download,
  Eraser,
  Scaling,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { SAMPLE_IMAGES, loadSampleAsWorkspaceMedia } from "../data/samples";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { ToolId, WorkspaceMedia } from "../types/studio";

interface HomeFeatureCarouselProps {
  onLaunchTool: (tool: ToolId, media?: WorkspaceMedia) => void;
}

interface CompareSlide {
  id: string;
  kind: "compare";
  toolId: ToolId;
  toolLabel: string;
  title: string;
  description: string;
  ctaLabel: string;
  sampleIndex: number;
  imageUrl: string;
  beforeStyle: React.CSSProperties;
  afterStyle: React.CSSProperties;
  useCutoutAfter?: boolean;
  beforeLabel: string;
  afterLabel: string;
}

interface GuideSlide {
  id: string;
  kind: "guide";
  toolId: ToolId;
  toolLabel: string;
  title: string;
  description: string;
  ctaLabel: string;
  imageUrl: string;
}

type CarouselSlide = CompareSlide | GuideSlide;

const SLIDE_INTERVAL_MS = 5600;
const SWIPE_THRESHOLD_PX = 36;
const HEADPHONES_ISOLATED_SRC = "/src/assets/images/headphones_isolated_clean_1796281997243.jpg";
const VIDEO_GUIDE_IMAGE_SRC = "/src/assets/images/panduan_unduh_video_1796282000342.jpg";

/**
 * Flood-fills connected studio background pixels from image borders to create a real
 * transparent cutout preview for the Background Eraser showcase slide.
 */
async function buildStudioCutoutDataUrl(srcUrl: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const maxSide = 640;
        const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const imgData = ctx.getImageData(0, 0, w, h);
        const data = imgData.data;

        // Average RGB of the four corners to model the backdrop
        const corners = [
          0,
          (w - 1) * 4,
          ((h - 1) * w) * 4,
          ((h - 1) * w + (w - 1)) * 4,
        ];
        let bgR = 0;
        let bgG = 0;
        let bgB = 0;
        for (const idx of corners) {
          bgR += data[idx];
          bgG += data[idx + 1];
          bgB += data[idx + 2];
        }
        bgR /= corners.length;
        bgG /= corners.length;
        bgB /= corners.length;

        const visited = new Uint8Array(w * h);
        const queue = new Int32Array(w * h);
        let head = 0;
        let tail = 0;

        const colorDist = (p: number) => {
          const i = p * 4;
          const dr = data[i] - bgR;
          const dg = data[i + 1] - bgG;
          const db = data[i + 2] - bgB;
          return Math.sqrt(dr * dr + dg * dg + db * db);
        };

        const HARD_THRESHOLD = 48;
        const SOFT_THRESHOLD = 74;

        const tryEnqueue = (x: number, y: number) => {
          if (x < 0 || x >= w || y < 0 || y >= h) return;
          const p = y * w + x;
          if (visited[p]) return;
          visited[p] = 1;
          const d = colorDist(p);
          if (d <= HARD_THRESHOLD) {
            queue[tail++] = p;
          } else if (d <= SOFT_THRESHOLD) {
            const alphaFactor = (d - HARD_THRESHOLD) / (SOFT_THRESHOLD - HARD_THRESHOLD);
            data[p * 4 + 3] = Math.round(data[p * 4 + 3] * alphaFactor);
          }
        };

        for (let x = 0; x < w; x++) {
          tryEnqueue(x, 0);
          tryEnqueue(x, h - 1);
        }
        for (let y = 1; y < h - 1; y++) {
          tryEnqueue(0, y);
          tryEnqueue(w - 1, y);
        }

        while (head < tail) {
          const p = queue[head++];
          data[p * 4 + 3] = 0;
          const x = p % w;
          const y = (p - x) / w;
          tryEnqueue(x + 1, y);
          tryEnqueue(x - 1, y);
          tryEnqueue(x, y + 1);
          tryEnqueue(x, y - 1);
        }

        // Second pass: remove enclosed interior white islands (e.g. inside headphone arch & split strap)
        const INTERIOR_HARD_THRESHOLD = 40;
        const interiorVisited = new Uint8Array(w * h);
        const component: number[] = [];

        for (let start = 0; start < w * h; start++) {
          if (visited[start] || interiorVisited[start] || data[start * 4 + 3] === 0) continue;
          if (colorDist(start) > INTERIOR_HARD_THRESHOLD) continue;

          component.length = 0;
          let cHead = 0;
          interiorVisited[start] = 1;
          component.push(start);

          while (cHead < component.length) {
            const p = component[cHead++];
            const x = p % w;
            const y = (p - x) / w;
            const neighbors = [
              x + 1 < w ? p + 1 : -1,
              x - 1 >= 0 ? p - 1 : -1,
              y + 1 < h ? p + w : -1,
              y - 1 >= 0 ? p - w : -1,
            ];
            for (const n of neighbors) {
              if (n < 0 || visited[n] || interiorVisited[n] || data[n * 4 + 3] === 0) continue;
              if (colorDist(n) <= INTERIOR_HARD_THRESHOLD) {
                interiorVisited[n] = 1;
                component.push(n);
              }
            }
          }

          if (component.length >= 60) {
            for (const p of component) {
              data[p * 4 + 3] = 0;
              visited[p] = 1;
              const x = p % w;
              const y = (p - x) / w;
              const neighbors = [
                x + 1 < w ? p + 1 : -1,
                x - 1 >= 0 ? p - 1 : -1,
                y + 1 < h ? p + w : -1,
                y - 1 >= 0 ? p - w : -1,
              ];
              for (const n of neighbors) {
                if (n < 0 || visited[n] || data[n * 4 + 3] === 0) continue;
                const d = colorDist(n);
                if (d > INTERIOR_HARD_THRESHOLD && d <= SOFT_THRESHOLD) {
                  const alphaFactor = (d - INTERIOR_HARD_THRESHOLD) / (SOFT_THRESHOLD - INTERIOR_HARD_THRESHOLD);
                  data[n * 4 + 3] = Math.round(data[n * 4 + 3] * alphaFactor);
                }
              }
            }
          }
        }

        ctx.putImageData(imgData, 0, 0);
        resolve(canvas.toDataURL("image/png"));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = srcUrl;
  });
}

function getSlideIcon(toolId: ToolId) {
  switch (toolId) {
    case "photo-hd":
      return Scaling;
    case "bg-eraser":
      return Eraser;
    case "photo-studio":
      return SlidersHorizontal;
    case "video-downloader":
    default:
      return Download;
  }
}

export const HomeFeatureCarousel: React.FC<HomeFeatureCarouselProps> = ({ onLaunchTool }) => {
  const prefersReducedMotion = useReducedMotion();
  const [activeIndex, setActiveIndex] = useState(0);
  const [slideDirection, setSlideDirection] = useState<1 | -1>(1);
  const [autoWipePct, setAutoWipePct] = useState(52);
  const [expandedOpen, setExpandedOpen] = useState(false);
  useBodyScrollLock(expandedOpen);
  const [manualWipePct, setManualWipePct] = useState(50);
  const [cutoutUrl, setCutoutUrl] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);

  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const modalDragRef = useRef<HTMLDivElement | null>(null);
  const isModalDraggingRef = useRef(false);

  useEffect(() => {
    let active = true;
    void buildStudioCutoutDataUrl(HEADPHONES_ISOLATED_SRC).then((url) => {
      if (active && url) setCutoutUrl(url);
    });
    return () => {
      active = false;
    };
  }, []);

  const slides: CarouselSlide[] = useMemo(
    () => [
      {
        id: "photo-hd",
        kind: "compare",
        toolId: "photo-hd",
        toolLabel: "Foto HD",
        title: "Pertajam & Perbesar Detail Foto",
        description:
          "Ubah foto agak buram menjadi tajam hingga skala 4x tanpa merusak detail wajah dan tekstur alami.",
        ctaLabel: "Coba Foto HD",
        sampleIndex: 0,
        imageUrl: SAMPLE_IMAGES[0].url,
        beforeStyle: { filter: "blur(2.4px) contrast(0.9) saturate(0.86) brightness(0.95)" },
        afterStyle: { filter: "contrast(1.1) saturate(1.08) brightness(1.02)" },
        beforeLabel: "Sebelum",
        afterLabel: "Sesudah HD",
      },
      {
        id: "bg-eraser",
        kind: "compare",
        toolId: "bg-eraser",
        toolLabel: "Penghapus Latar",
        title: "Hapus Latar Belakang Secara Instan",
        description:
          "Pisahkan subjek produk atau potret dari latar belakang menjadi berkas PNG transparan siap pakai.",
        ctaLabel: "Coba Penghapus Latar",
        sampleIndex: 1,
        imageUrl: SAMPLE_IMAGES[1].url,
        beforeStyle: { backgroundColor: "#000000" },
        afterStyle: {},
        useCutoutAfter: true,
        beforeLabel: "Sebelum",
        afterLabel: "Tanpa Latar",
      },
      {
        id: "photo-studio",
        kind: "compare",
        toolId: "photo-studio",
        toolLabel: "Filter Studio Foto",
        title: "Koreksi Warna & Preset Film LUT",
        description:
          "Berikan sentuhan warna sinematik, sesuaikan pencahayaan, dan bandingkan hasilnya sebelum ekspor.",
        ctaLabel: "Coba Studio Foto",
        sampleIndex: 2,
        imageUrl: SAMPLE_IMAGES[2].url,
        beforeStyle: { filter: "saturate(0.82) contrast(0.94) brightness(0.96)" },
        afterStyle: { filter: "contrast(1.16) saturate(1.24) sepia(0.16) brightness(1.01)" },
        beforeLabel: "Asli",
        afterLabel: "Filter LUT",
      },
      {
        id: "video-downloader",
        kind: "guide",
        toolId: "video-downloader",
        toolLabel: "Panduan Unduh Video",
        title: "Cara Mudah Unduh Video Sosial",
        description:
          "Cukup tempel tautan YouTube, TikTok, Instagram, Facebook, atau Pinterest—platform terdeteksi otomatis dan video siap disimpan.",
        ctaLabel: "Buka Pengunduh Video",
        imageUrl: VIDEO_GUIDE_IMAGE_SRC,
      },
    ],
    []
  );

  const currentSlide = slides[activeIndex] ?? slides[0];

  const goToSlide = useCallback(
    (nextIdx: number, direction?: 1 | -1) => {
      const normalized = ((nextIdx % slides.length) + slides.length) % slides.length;
      if (normalized === activeIndex) return;
      setSlideDirection(direction ?? (normalized > activeIndex ? 1 : -1));
      setActiveIndex(normalized);
      setManualWipePct(50);
    },
    [activeIndex, slides.length]
  );

  // Automatic slide advancement (resets cleanly whenever activeIndex changes, pauses only while expanded modal is open)
  useEffect(() => {
    if (expandedOpen) return;
    const timer = window.setTimeout(() => {
      setSlideDirection(1);
      setActiveIndex((prev) => (prev + 1) % slides.length);
    }, SLIDE_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [activeIndex, expandedOpen, slides.length]);

  // Smooth Before-After wipe animation on compare slides (respecting reduced motion)
  useEffect(() => {
    if (expandedOpen || currentSlide.kind !== "compare") return;
    if (prefersReducedMotion) {
      setAutoWipePct(52);
      return;
    }
    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const elapsedSec = (now - start) / 1000;
      const pct = 50 + Math.sin(elapsedSec * 1.45) * 28;
      setAutoWipePct(pct);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [activeIndex, currentSlide.kind, expandedOpen, prefersReducedMotion]);

  // Keyboard navigation & Escape close while expanded modal is open
  useEffect(() => {
    if (!expandedOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setExpandedOpen(false);
      } else if (e.key === "ArrowRight") {
        goToSlide(activeIndex + 1, 1);
      } else if (e.key === "ArrowLeft") {
        goToSlide(activeIndex - 1, -1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeIndex, expandedOpen, goToSlide]);

  const handleOpenExpanded = () => {
    setManualWipePct(50);
    setExpandedOpen(true);
  };

  const handleVisualPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    swipeStartRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleVisualPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) >= SWIPE_THRESHOLD_PX && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) {
        goToSlide(activeIndex + 1, 1);
      } else {
        goToSlide(activeIndex - 1, -1);
      }
      return;
    }
    if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
      handleOpenExpanded();
    }
  };

  const updateModalWipeFromClientX = (clientX: number) => {
    const rect = modalDragRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setManualWipePct(Math.max(5, Math.min(95, pct)));
  };

  const handleLaunchSlideTool = async () => {
    if (launching) return;
    if (currentSlide.kind === "compare") {
      setLaunching(true);
      try {
        const sample = SAMPLE_IMAGES[currentSlide.sampleIndex] ?? SAMPLE_IMAGES[0];
        const media = await loadSampleAsWorkspaceMedia(sample);
        setExpandedOpen(false);
        onLaunchTool(currentSlide.toolId, media);
      } finally {
        setLaunching(false);
      }
    } else {
      setExpandedOpen(false);
      onLaunchTool(currentSlide.toolId);
    }
  };

  const SlideIcon = getSlideIcon(currentSlide.toolId);

  const renderCompareVisual = (
    slide: CompareSlide,
    wipePct: number,
    interactive: boolean
  ) => {
    const afterSrc = slide.useCutoutAfter && cutoutUrl ? cutoutUrl : slide.imageUrl;
    return (
      <div className="relative w-full h-full select-none overflow-hidden bg-[#111214]">
        {/* Checkerboard base for background-removal slide */}
        {slide.useCutoutAfter && (
          <div
            aria-hidden="true"
            className="absolute inset-0"
            style={{
              backgroundImage:
                "repeating-conic-gradient(#1F2329 0% 25%, #131519 0% 50%)",
              backgroundSize: "20px 20px",
            }}
          />
        )}

        {/* After Layer (Right / Full background revealed on right side) */}
        <img
          src={afterSrc}
          alt={`${slide.title} — ${slide.afterLabel}`}
          draggable={false}
          style={slide.afterStyle}
          className="absolute inset-0 w-full h-full object-cover"
        />

        {/* Before Layer (Left clipped region) */}
        <div
          className="absolute inset-0 overflow-hidden"
          style={{ clipPath: `inset(0 ${100 - wipePct}% 0 0)` }}
        >
          <img
            src={slide.imageUrl}
            alt={`${slide.title} — ${slide.beforeLabel}`}
            draggable={false}
            style={slide.beforeStyle}
            className="w-full h-full object-cover"
          />
        </div>

        {/* Corner Before / After labels */}
        <div className="pointer-events-none absolute top-3 left-3 px-2.5 py-1 rounded-md bg-[#111214]/85 border border-[#2A2E35] text-[11px] font-medium text-[#F2F0EB]">
          {slide.beforeLabel}
        </div>
        <div className="pointer-events-none absolute top-3 right-3 px-2.5 py-1 rounded-md bg-[#111214]/85 border border-[#E85D2A]/60 text-[11px] font-medium text-[#F2F0EB]">
          {slide.afterLabel}
        </div>

        {/* Vertical Wipe Divider Line + Handle */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0"
          style={{ left: `${wipePct}%` }}
        >
          <div className="h-full w-[2px] -translate-x-1/2 bg-[#E85D2A]" />
          <div
            className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#E85D2A] text-[#111214] border-2 border-[#111214] shadow-lg flex items-center justify-center ${
              interactive ? "w-8 h-8" : "w-6 h-6"
            }`}
          >
            <ChevronLeft className="w-3 h-3 -mr-0.5" />
            <ChevronRight className="w-3 h-3 -ml-0.5" />
          </div>
        </div>
      </div>
    );
  };

  const renderGuidePhoto = (slide: GuideSlide) => (
    <div className="relative w-full h-full bg-[#14161A] flex items-center justify-center overflow-hidden select-none">
      <img
        src={slide.imageUrl}
        alt="3 Langkah Mudah Unduh Video di Atelier Frame"
        draggable={false}
        className="w-full h-full object-contain bg-[#14161A]"
      />
    </div>
  );

  return (
    <>
      <section
        aria-label="Etalase fitur Atelier Frame"
        className="rounded-xl border border-[#2A2E35] bg-[#181A1E] overflow-hidden"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
          {/* Interactive Visual Frame (Swipeable + Tap to Expand) */}
          <div
            role="button"
            tabIndex={0}
            aria-label={`Pratinjau ${currentSlide.toolLabel}. Geser untuk ganti slide atau ketuk untuk memperbesar.`}
            onPointerDown={handleVisualPointerDown}
            onPointerUp={handleVisualPointerUp}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleOpenExpanded();
              } else if (e.key === "ArrowRight") {
                e.preventDefault();
                goToSlide(activeIndex + 1, 1);
              } else if (e.key === "ArrowLeft") {
                e.preventDefault();
                goToSlide(activeIndex - 1, -1);
              }
            }}
            style={{ touchAction: "pan-y" }}
            className="lg:col-span-7 relative aspect-[16/10] sm:aspect-[16/9] lg:aspect-auto lg:min-h-[300px] bg-[#111214] border-b lg:border-b-0 lg:border-r border-[#2A2E35] cursor-pointer overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E85D2A]"
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={currentSlide.id}
                initial={
                  prefersReducedMotion
                    ? { opacity: 0 }
                    : { opacity: 0, x: slideDirection * 24 }
                }
                animate={{ opacity: 1, x: 0 }}
                exit={
                  prefersReducedMotion
                    ? { opacity: 0 }
                    : { opacity: 0, x: slideDirection * -24 }
                }
                transition={{
                  duration: prefersReducedMotion ? 0.08 : 0.24,
                  ease: [0.22, 1, 0.36, 1],
                }}
                className="w-full h-full"
              >
                {currentSlide.kind === "compare"
                  ? renderCompareVisual(currentSlide, autoWipePct, false)
                  : renderGuidePhoto(currentSlide)}
              </motion.div>
            </AnimatePresence>
          </div>

          {/* Slide Info & Controls (No Pause/Play button per user preference) */}
          <div className="lg:col-span-5 p-4 sm:p-6 flex flex-col justify-between gap-5">
            <div className="space-y-2.5">
              <div className="flex items-center gap-2 text-xs text-[#8E939E]">
                <SlideIcon className="w-4 h-4 text-[#E85D2A] shrink-0" />
                <span className="font-mono-tabular font-semibold text-[#F2F0EB]">
                  {String(activeIndex + 1).padStart(2, "0")} / {String(slides.length).padStart(2, "0")}
                </span>
                <span aria-hidden="true">·</span>
                <span className="truncate">{currentSlide.toolLabel}</span>
              </div>

              <h2 className="font-display text-lg sm:text-xl font-bold text-[#F2F0EB] leading-snug">
                {currentSlide.title}
              </h2>

              <p className="text-xs sm:text-sm text-[#8E939E] leading-relaxed">
                {currentSlide.description}
              </p>
            </div>

            <div className="pt-2 border-t border-[#2A2E35]">
              {/* Interactive Slide Indicators */}
              <div className="flex items-center gap-2">
                {slides.map((slide, idx) => {
                  const isCurrent = idx === activeIndex;
                  return (
                    <button
                      key={slide.id}
                      type="button"
                      onClick={() => goToSlide(idx)}
                      aria-label={`Buka slide ${idx + 1}: ${slide.toolLabel}`}
                      className="min-h-[36px] flex-1 flex items-center"
                    >
                      <span
                        className={`block h-1 w-full rounded-full transition-colors ${
                          isCurrent ? "bg-[#E85D2A]" : "bg-[#2A2E35] hover:bg-[#3A404A]"
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Expanded Lightbox Modal (Interactive Before-After Slider & Guide Inspector) */}
      <AnimatePresence>
        {expandedOpen && (
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={`Pratinjau diperbesar: ${currentSlide.title}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0.08 : 0.18 }}
            onClick={() => setExpandedOpen(false)}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm p-3 sm:p-6 flex items-center justify-center touch-none overscroll-none"
          >
            <motion.div
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
              transition={{ duration: prefersReducedMotion ? 0.08 : 0.2, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-4xl rounded-2xl border border-[#2A2E35] bg-[#181A1E] overflow-hidden shadow-2xl flex flex-col max-h-[92dvh]"
            >
              {/* Modal Header */}
              <div className="px-4 sm:px-5 py-3 border-b border-[#2A2E35] flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[11px] font-mono-tabular text-[#8E939E]">
                    {String(activeIndex + 1).padStart(2, "0")} / {String(slides.length).padStart(2, "0")} ·{" "}
                    {currentSlide.toolLabel}
                  </div>
                  <h3 className="text-sm sm:text-base font-semibold text-[#F2F0EB] truncate">
                    {currentSlide.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setExpandedOpen(false)}
                  aria-label="Tutup pratinjau"
                  className="min-w-[44px] min-h-[44px] rounded-lg hover:bg-[#202328] text-[#8E939E] hover:text-[#F2F0EB] flex items-center justify-center shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Modal Body Visual */}
              <div data-modal-scroll="true" className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y">
                {currentSlide.kind === "compare" ? (
                  <div
                    ref={modalDragRef}
                    onPointerDown={(e) => {
                      isModalDraggingRef.current = true;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      updateModalWipeFromClientX(e.clientX);
                    }}
                    onPointerMove={(e) => {
                      if (!isModalDraggingRef.current) return;
                      updateModalWipeFromClientX(e.clientX);
                    }}
                    onPointerUp={(e) => {
                      isModalDraggingRef.current = false;
                      try {
                        e.currentTarget.releasePointerCapture(e.pointerId);
                      } catch {
                        // ignore
                      }
                    }}
                    style={{ touchAction: "none" }}
                    className="relative w-full aspect-[4/3] sm:aspect-[16/10] bg-[#111214] cursor-ew-resize"
                  >
                    {renderCompareVisual(currentSlide, manualWipePct, true)}
                  </div>
                ) : (
                  <div className="aspect-[16/9] w-full bg-[#14161A]">
                    {renderGuidePhoto(currentSlide)}
                  </div>
                )}
              </div>

              {/* Modal Footer Controls */}
              <div className="px-4 sm:px-5 py-3 border-t border-[#2A2E35] bg-[#14161A] flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs text-[#8E939E]">
                  {currentSlide.kind === "compare"
                    ? "Geser garis pemisah untuk membandingkan"
                    : "Panduan 3 langkah mudah unduh video di Atelier Frame"}
                </span>

                <button
                  type="button"
                  disabled={launching}
                  onClick={() => void handleLaunchSlideTool()}
                  className="min-h-[44px] px-4 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap"
                >
                  <span>{currentSlide.ctaLabel}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
