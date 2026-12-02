import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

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

  // Unhurried minimum reveal window for desktop & mobile launches
  useEffect(() => {
    const durationMs = prefersReducedMotion ? 160 : 1200;
    const timer = window.setTimeout(() => {
      setMinDelayDone(true);
    }, durationMs);
    return () => window.clearTimeout(timer);
  }, [prefersReducedMotion]);

  // Update target milestone from real readiness signals
  useEffect(() => {
    if (!visible) return;
    let target = 28;
    if (fontsReady) target = 56;
    if (runtimeReady) target = Math.max(target, 82);
    if (fontsReady && runtimeReady && minDelayDone) target = 100;
    if (target > targetProgressRef.current) {
      targetProgressRef.current = target;
    }
  }, [visible, fontsReady, runtimeReady, minDelayDone]);

  // 60/120Hz smooth rAF progress interpolation (never stepped)
  useEffect(() => {
    if (!visible) return;
    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      // Gently creep target toward 92% while waiting for reveal window
      if (!(fontsReady && runtimeReady && minDelayDone) && targetProgressRef.current < 92) {
        targetProgressRef.current = Math.min(92, targetProgressRef.current + dt * 22);
      }

      const diff = targetProgressRef.current - currentProgressRef.current;
      const step = prefersReducedMotion ? diff : diff * Math.min(1, dt * 8.5);
      currentProgressRef.current =
        Math.abs(diff) < 0.25 ? targetProgressRef.current : currentProgressRef.current + step;

      setDisplayProgress(Math.round(currentProgressRef.current));
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [visible, fontsReady, runtimeReady, minDelayDone, prefersReducedMotion]);

  // Auto-dismiss smoothly once progress reaches 100%
  useEffect(() => {
    if (!visible || completedRef.current) return;
    if (fontsReady && runtimeReady && minDelayDone && displayProgress >= 99) {
      completedRef.current = true;
      const timer = window.setTimeout(() => {
        onCompleteRef.current();
      }, prefersReducedMotion ? 40 : 200);
      return () => window.clearTimeout(timer);
    }
  }, [visible, fontsReady, runtimeReady, minDelayDone, displayProgress, prefersReducedMotion]);

  // Hard failsafe so splash can never hang offline
  useEffect(() => {
    if (!visible) return;
    const hardStop = window.setTimeout(() => {
      if (!completedRef.current) {
        completedRef.current = true;
        onCompleteRef.current();
      }
    }, 3200);
    return () => window.clearTimeout(hardStop);
  }, [visible]);

  const handleManualSkip = () => {
    if (completedRef.current) return;
    completedRef.current = true;
    targetProgressRef.current = 100;
    currentProgressRef.current = 100;
    setDisplayProgress(100);
    onCompleteRef.current();
  };

  const statusLabel =
    displayProgress >= 99
      ? "Workspace ready"
      : runtimeReady
        ? "Preparing studio tools"
        : "Setting up your workspace";

  const scaleValue = Math.max(0.08, Math.min(1, currentProgressRef.current / 100));

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Opening Atelier Frame Studio"
          initial={{ opacity: 1 }}
          exit={{
            opacity: 0,
            scale: prefersReducedMotion ? 1 : 1.02,
            transition: { duration: prefersReducedMotion ? 0.12 : 0.44, ease: EASE_TACTILE },
          }}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden bg-[#111214] px-6 py-8 text-[#F2F0EB] studio-dot-grid select-none"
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
            transition={{ duration: 0.9, ease: EASE_TACTILE }}
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "radial-gradient(circle at 50% 45%, rgba(232, 93, 42, 0.11) 0%, rgba(17, 18, 20, 0) 56%)",
            }}
          />

          {/* Framing aperture stage */}
          <div className="relative flex w-full max-w-[360px] flex-col items-center px-6 py-10">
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

            {/* Precision Studio Emblem */}
            <motion.div
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.86 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.6, ease: EASE_TACTILE }}
              className="relative mb-6 flex h-16 w-16 items-center justify-center rounded-2xl border border-[#2A2E35] bg-[#181A1E] shadow-[0_16px_40px_rgba(0,0,0,0.55)]"
            >
              <svg width="34" height="34" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
                <motion.rect
                  x="7"
                  y="7"
                  width="34"
                  height="34"
                  rx="8"
                  stroke="#2A2E35"
                  strokeWidth="1.5"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.4 }}
                />
                <motion.path
                  d="M16 20V16H20M28 16H32V20M32 28V32H28M20 32H16V28"
                  stroke="#F2F0EB"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  initial={prefersReducedMotion ? { pathLength: 1 } : { pathLength: 0, opacity: 0.3 }}
                  animate={{ pathLength: 1, opacity: 1 }}
                  transition={{ duration: 0.72, ease: EASE_TACTILE, delay: 0.08 }}
                />
                <motion.circle
                  cx="24"
                  cy="24"
                  r="3.2"
                  fill="#E85D2A"
                  initial={prefersReducedMotion ? { scale: 1 } : { scale: 0, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ duration: 0.42, ease: EASE_TACTILE, delay: 0.24 }}
                />
              </svg>
            </motion.div>

            {/* Wordmark */}
            <motion.h1
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.52, ease: EASE_TACTILE, delay: 0.12 }}
              className="font-display text-center text-[28px] font-semibold tracking-tight text-[#F2F0EB] sm:text-[32px]"
            >
              Atelier Frame
            </motion.h1>

            <motion.p
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: EASE_TACTILE, delay: 0.18 }}
              className="mt-1.5 text-center text-xs font-medium tracking-wide text-[#8E939E]"
            >
              Photo, Video &amp; Media Studio
            </motion.p>

            {/* Continuous GPU-accelerated progress bar */}
            <motion.div
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.48, ease: EASE_TACTILE, delay: 0.24 }}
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
              transition={{ duration: 0.45, delay: 0.3 }}
              className="mt-4 text-center text-[11px] text-[#666C77]"
            >
              {runtimeLabel}
            </motion.p>
          </div>

          {/* Quiet Enter control (>=44px touch target) */}
          <motion.button
            type="button"
            onClick={handleManualSkip}
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.4, delay: 0.42 }}
            className="mt-2 inline-flex min-h-[44px] items-center justify-center rounded-lg px-4 text-xs font-medium text-[#8E939E] transition-colors hover:bg-[#181A1E] hover:text-[#F2F0EB] active:scale-[0.98]"
          >
            Enter Studio
          </motion.button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
