import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";

interface OpeningSplashProps {
  visible: boolean;
  runtimeReady: boolean;
  runtimeLabel: string;
  onComplete: () => void;
}

const EASE_TACTILE = [0.22, 1, 0.36, 1] as const;

export function OpeningSplash({
  visible,
  runtimeReady,
  runtimeLabel,
  onComplete,
}: OpeningSplashProps) {
  const prefersReducedMotion = useReducedMotion();
  const [fontsReady, setFontsReady] = useState(false);
  const [minDelayDone, setMinDelayDone] = useState(false);
  const [displayProgress, setDisplayProgress] = useState(12);

  const targetProgressRef = useRef(24);
  const currentProgressRef = useRef(12);
  const completedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const [dismissing, setDismissing] = useState(false);
  const [forceUnmounted, setForceUnmounted] = useState(false);

  // Typography readiness check with offline-safe timeout
  useEffect(() => {
    let active = true;
    const fallback = window.setTimeout(() => {
      if (active) setFontsReady(true);
    }, 850);

    if (typeof document !== "undefined" && "fonts" in document && document.fonts?.ready) {
      document.fonts.ready
        .then(() => {
          if (active) setFontsReady(true);
        })
        .catch(() => {
          if (active) setFontsReady(true);
        });
    } else {
      setFontsReady(true);
    }

    return () => {
      active = false;
      window.clearTimeout(fallback);
    };
  }, []);

  // Brief reveal window that never stalls mobile launches
  useEffect(() => {
    const durationMs = prefersReducedMotion ? 120 : 880;
    const timer = window.setTimeout(() => {
      setMinDelayDone(true);
    }, durationMs);
    return () => window.clearTimeout(timer);
  }, [prefersReducedMotion]);

  // Update target milestone smoothly (never block on background native engine init)
  useEffect(() => {
    if (!visible) return;
    let target = 36;
    if (fontsReady) target = 72;
    if (runtimeReady) target = Math.max(target, 86);
    if (fontsReady && minDelayDone) target = 100;
    if (target > targetProgressRef.current) {
      targetProgressRef.current = target;
    }
  }, [visible, fontsReady, runtimeReady, minDelayDone]);

  // 60/120Hz smooth rAF progress interpolation (never stepped)
  useEffect(() => {
    if (!visible || dismissing) return;
    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      // Gently creep target toward 95% while waiting for reveal window
      if (!(fontsReady && minDelayDone) && targetProgressRef.current < 95) {
        targetProgressRef.current = Math.min(95, targetProgressRef.current + dt * 32);
      }

      const diff = targetProgressRef.current - currentProgressRef.current;
      const step = prefersReducedMotion ? diff : diff * Math.min(1, dt * 10);
      currentProgressRef.current =
        Math.abs(diff) < 0.25 ? targetProgressRef.current : currentProgressRef.current + step;

      setDisplayProgress(Math.round(currentProgressRef.current));
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [visible, dismissing, fontsReady, minDelayDone, prefersReducedMotion]);

  // Auto-dismiss smoothly once progress reaches 100%
  useEffect(() => {
    if (!visible || completedRef.current) return;
    if (fontsReady && minDelayDone && displayProgress >= 99) {
      completedRef.current = true;
      const timer = window.setTimeout(() => {
        setDismissing(true);
        onCompleteRef.current();
      }, prefersReducedMotion ? 30 : 140);
      return () => window.clearTimeout(timer);
    }
  }, [visible, fontsReady, minDelayDone, displayProgress, prefersReducedMotion]);

  // Hard failsafe so splash can never hang even if WebView throttles rAF
  useEffect(() => {
    if (!visible) return;
    const hardStop = window.setTimeout(() => {
      if (!completedRef.current) {
        completedRef.current = true;
        setDismissing(true);
        onCompleteRef.current();
      }
    }, 2000);
    return () => window.clearTimeout(hardStop);
  }, [visible]);

  // Guarantee DOM unmount shortly after dismissal starts even if exit animation stalls
  useEffect(() => {
    if (visible && !dismissing) {
      setForceUnmounted(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setForceUnmounted(true);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [visible, dismissing]);

  const handleManualSkip = () => {
    completedRef.current = true;
    setDismissing(true);
    targetProgressRef.current = 100;
    currentProgressRef.current = 100;
    setDisplayProgress(100);
    onCompleteRef.current();
  };

  const isActive = visible && !dismissing;
  useBodyScrollLock(isActive);

  if (forceUnmounted) {
    return null;
  }

  const statusLabel =
    displayProgress >= 99
      ? "Ruang kerja siap"
      : runtimeReady
        ? "Menyiapkan alat studio"
        : "Menyiapkan ruang kerja";

  const scaleValue = Math.max(0.08, Math.min(1, currentProgressRef.current / 100));

  return (
    <AnimatePresence>
      {isActive && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Membuka Studio Atelier Frame"
          initial={{ opacity: 1 }}
          exit={{
            opacity: 0,
            transition: { duration: prefersReducedMotion ? 0.08 : 0.24, ease: EASE_TACTILE },
          }}
          className={`fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden touch-none overscroll-none bg-[#111214] px-6 py-8 text-[#F2F0EB] studio-dot-grid select-none ${
            isActive ? "pointer-events-auto" : "pointer-events-none"
          }`}
          style={{
            paddingTop: "max(2rem, env(safe-area-inset-top))",
            paddingBottom: "max(2rem, env(safe-area-inset-bottom))",
          }}
        >
          {/* Warm darkroom optical radial glow */}
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0.4, scale: 0.92 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.7, ease: EASE_TACTILE }}
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "radial-gradient(circle at 50% 45%, rgba(232, 93, 42, 0.1) 0%, rgba(17, 18, 20, 0) 56%)",
            }}
          />

          {/* Framing aperture stage */}
          <div className="relative z-10 flex w-full max-w-[360px] flex-col items-center px-6 py-10">
            {/* Corner camera viewfinder brackets */}
            <motion.span
              aria-hidden="true"
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, x: -16, y: -16 }}
              animate={{ opacity: 1, x: 0, y: 0 }}
              transition={{ duration: 0.56, ease: EASE_TACTILE }}
              className="pointer-events-none absolute top-0 left-0 h-5 w-5 border-t-[1.5px] border-l-[1.5px] border-[#3A404A]"
            />
            <motion.span
              aria-hidden="true"
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, x: 16, y: -16 }}
              animate={{ opacity: 1, x: 0, y: 0 }}
              transition={{ duration: 0.56, ease: EASE_TACTILE, delay: 0.04 }}
              className="pointer-events-none absolute top-0 right-0 h-5 w-5 border-t-[1.5px] border-r-[1.5px] border-[#3A404A]"
            />
            <motion.span
              aria-hidden="true"
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, x: -16, y: 16 }}
              animate={{ opacity: 1, x: 0, y: 0 }}
              transition={{ duration: 0.56, ease: EASE_TACTILE, delay: 0.08 }}
              className="pointer-events-none absolute bottom-0 left-0 h-5 w-5 border-b-[1.5px] border-l-[1.5px] border-[#3A404A]"
            />
            <motion.span
              aria-hidden="true"
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, x: 16, y: 16 }}
              animate={{ opacity: 1, x: 0, y: 0 }}
              transition={{ duration: 0.56, ease: EASE_TACTILE, delay: 0.12 }}
              className="pointer-events-none absolute right-0 bottom-0 h-5 w-5 border-r-[1.5px] border-b-[1.5px] border-[#3A404A]"
            />

            {/* APK-Matched Studio Emblem */}
            <motion.div
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.86 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.52, ease: EASE_TACTILE }}
              className="relative mb-6 flex h-18 w-18 items-center justify-center rounded-2xl border border-[#2A2E35] bg-[#14161A] shadow-[0_16px_40px_rgba(0,0,0,0.55)]"
            >
              <svg width="52" height="52" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
                <defs>
                  <linearGradient id="atelier-splash-grad" x1="12" y1="12" x2="52" y2="52" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#45C4B0" />
                    <stop offset="50%" stopColor="#85C17E" />
                    <stop offset="100%" stopColor="#D8B44A" />
                  </linearGradient>
                </defs>
                <motion.rect
                  x="12"
                  y="12"
                  width="40"
                  height="40"
                  rx="9.5"
                  stroke="url(#atelier-splash-grad)"
                  strokeWidth="4"
                  initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0.3, scale: 0.94 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.5, ease: EASE_TACTILE }}
                />
                <motion.circle
                  cx="32"
                  cy="32"
                  r="9.2"
                  stroke="url(#atelier-splash-grad)"
                  strokeWidth="3.6"
                  initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.75 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.5, ease: EASE_TACTILE, delay: 0.08 }}
                />
                <motion.circle
                  cx="32"
                  cy="32"
                  r="3.6"
                  fill="#FFFFFF"
                  initial={prefersReducedMotion ? { scale: 1 } : { scale: 0, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ duration: 0.4, ease: EASE_TACTILE, delay: 0.16 }}
                />
              </svg>
            </motion.div>

            {/* Wordmark */}
            <motion.h1
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.48, ease: EASE_TACTILE, delay: 0.1 }}
              className="font-display text-center text-[28px] font-semibold tracking-tight text-[#F2F0EB] sm:text-[32px]"
            >
              Atelier Frame
            </motion.h1>

            <motion.p
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: EASE_TACTILE, delay: 0.15 }}
              className="mt-1.5 text-center text-xs font-medium tracking-wide text-[#8E939E]"
            >
              Studio Foto, Video &amp; Media
            </motion.p>

            {/* Continuous GPU-accelerated progress bar */}
            <motion.div
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: EASE_TACTILE, delay: 0.2 }}
              className="mt-7 w-full max-w-[260px]"
            >
              <div className="h-[3px] w-full overflow-hidden rounded-full bg-[#202328]">
                <div
                  className="h-full w-full origin-left rounded-full bg-[#E85D2A] will-change-transform"
                  style={{ transform: `scaleX(${scaleValue})` }}
                />
              </div>

              <div className="mt-2.5 flex items-center justify-between gap-3 text-[11px] text-[#8E939E]">
                <span className="truncate">{statusLabel}</span>
                <span className="font-mono-tabular shrink-0 font-medium text-[#F2F0EB]">
                  {displayProgress}%
                </span>
              </div>
            </motion.div>

            {/* Clean App Mode Line */}
            <motion.p
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.4, delay: 0.24 }}
              className="mt-4 text-center text-[11px] text-[#666C77]"
            >
              {runtimeLabel}
            </motion.p>
          </div>

          {/* Immediately responsive Enter control (>=48px touch target) */}
          <button
            type="button"
            onClick={handleManualSkip}
            className="relative z-20 mt-2 inline-flex min-h-[48px] min-w-[148px] cursor-pointer touch-manipulation items-center justify-center rounded-xl border border-[#2A2E35] bg-[#181A1E] px-5 text-xs font-semibold text-[#F2F0EB] transition-all hover:border-[#E85D2A] hover:bg-[#202328] active:scale-[0.97] whitespace-nowrap"
          >
            Masuk Studio
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
