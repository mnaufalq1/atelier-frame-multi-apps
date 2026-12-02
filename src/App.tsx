import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { StudioShell } from "./components/StudioShell";
import { HomeDashboard } from "./components/HomeDashboard";
import { ExportQueueDrawer } from "./components/ExportQueueDrawer";
import { OpeningSplash } from "./components/OpeningSplash";
import { SettingsView } from "./components/SettingsView";
import { PhotoHdStudio } from "./components/studios/PhotoHdStudio";
import { BgEraserStudio } from "./components/studios/BgEraserStudio";
import { PhotoStudio } from "./components/studios/PhotoStudio";
import { PhotoConverterStudio } from "./components/studios/PhotoConverterStudio";
import { WaStickerStudio } from "./components/studios/WaStickerStudio";
import { VideoStudio } from "./components/studios/VideoStudio";
import { VideoConverterStudio } from "./components/studios/VideoConverterStudio";
import { VideoDownloaderStudio } from "./components/studios/VideoDownloaderStudio";
import { PdfMakerStudio } from "./components/studios/PdfMakerStudio";
import { FileOptimizerStudio } from "./components/studios/FileOptimizerStudio";
import {
  clearExportHistory,
  getRuntimeInfo,
  isTauriRuntime,
  loadExportHistory,
  saveExportJob,
} from "./services/runtimeBridge";
import { ExportJob, ToolId, WorkspaceMedia } from "./types/studio";

const INTRO_SEEN_KEY = "atelier_frame_intro_seen_v2";

function shouldShowInitialSplash(): boolean {
  try {
    return localStorage.getItem(INTRO_SEEN_KEY) !== "1";
  } catch {
    return true;
  }
}

export default function App() {
  const prefersReducedMotion = useReducedMotion();
  const [activeTool, setActiveTool] = useState<ToolId>("dashboard");
  const [activeImageMedia, setActiveImageMedia] = useState<WorkspaceMedia | null>(null);
  const [activeVideoMedia, setActiveVideoMedia] = useState<WorkspaceMedia | null>(null);
  const [activeDocMedia, setActiveDocMedia] = useState<WorkspaceMedia | null>(null);
  const [exportHistory, setExportHistory] = useState<ExportJob[]>(() => loadExportHistory());
  const [queueOpen, setQueueOpen] = useState(false);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [runtimeLabel, setRuntimeLabel] = useState("Desktop & Mobile Studio");
  const [runtimeReady, setRuntimeReady] = useState(false);
  const [splashVisible, setSplashVisible] = useState<boolean>(() => shouldShowInitialSplash());
  const [exitToastVisible, setExitToastVisible] = useState(false);

  const toolHistoryRef = useRef<ToolId[]>(["dashboard"]);
  const lastHomeBackAtRef = useRef<number>(0);
  const exitToastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    void getRuntimeInfo()
      .then((info) => setRuntimeLabel(info.platformLabel))
      .finally(() => setRuntimeReady(true));
  }, []);

  // Mark intro splash seen immediately once shown so repeat launches open straight into Home
  useEffect(() => {
    if (splashVisible) {
      try {
        localStorage.setItem(INTRO_SEEN_KEY, "1");
      } catch {
        // ignore storage restrictions
      }
    }
  }, [splashVisible]);

  useEffect(() => {
    return () => {
      if (exitToastTimerRef.current !== null) {
        window.clearTimeout(exitToastTimerRef.current);
      }
    };
  }, []);

  const dismissExitToast = useCallback(() => {
    setExitToastVisible(false);
    lastHomeBackAtRef.current = 0;
    if (exitToastTimerRef.current !== null) {
      window.clearTimeout(exitToastTimerRef.current);
      exitToastTimerRef.current = null;
    }
  }, []);

  const triggerExitPrompt = useCallback(() => {
    lastHomeBackAtRef.current = Date.now();
    setExitToastVisible(true);
    if (exitToastTimerRef.current !== null) {
      window.clearTimeout(exitToastTimerRef.current);
    }
    exitToastTimerRef.current = window.setTimeout(() => {
      setExitToastVisible(false);
      lastHomeBackAtRef.current = 0;
      exitToastTimerRef.current = null;
    }, 2200);
  }, []);

  const exitNativeApp = useCallback(async () => {
    dismissExitToast();
    try {
      const { exit } = await import("@tauri-apps/api/app");
      await exit(0);
    } catch {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        await getCurrentWindow().close();
      } catch {
        // ignore
      }
    }
  }, [dismissExitToast]);

  const navigateToTool = useCallback(
    (tool: ToolId) => {
      dismissExitToast();
      setMobileToolsOpen(false);

      if (tool === activeTool) return;

      if (tool === "dashboard") {
        toolHistoryRef.current = ["dashboard"];
      } else {
        const stack = toolHistoryRef.current;
        if (stack[stack.length - 1] !== tool) {
          toolHistoryRef.current = [...stack, tool];
        }
      }

      if (!isTauriRuntime() && typeof window !== "undefined") {
        try {
          window.history.pushState({ atelierTool: tool }, "");
        } catch {
          // ignore
        }
      }

      setActiveTool(tool);
    },
    [activeTool, dismissExitToast]
  );

  // Step-by-step back navigation: Queue Drawer -> Mobile Studios Sheet -> Visited Studios -> Double-Back Exit at Home
  const handleBackNavigation = useCallback(
    (allowExitAtHome: boolean) => {
      if (queueOpen) {
        setQueueOpen(false);
        return;
      }
      if (mobileToolsOpen) {
        setMobileToolsOpen(false);
        return;
      }

      const stack = toolHistoryRef.current;
      if (stack.length > 1) {
        stack.pop();
        const prevTool = stack[stack.length - 1] || "dashboard";
        dismissExitToast();
        setActiveTool(prevTool);
        return;
      }

      if (activeTool !== "dashboard") {
        toolHistoryRef.current = ["dashboard"];
        dismissExitToast();
        setActiveTool("dashboard");
        return;
      }

      if (!allowExitAtHome) return;

      const now = Date.now();
      if (exitToastVisible && now - lastHomeBackAtRef.current < 2200) {
        if (isTauriRuntime()) {
          void exitNativeApp();
        } else {
          dismissExitToast();
        }
      } else {
        triggerExitPrompt();
      }
    },
    [activeTool, dismissExitToast, exitNativeApp, exitToastVisible, mobileToolsOpen, queueOpen, triggerExitPrompt]
  );

  const handleBackRef = useRef(handleBackNavigation);
  handleBackRef.current = handleBackNavigation;

  // Native Android back button & swipe-back gesture interception (Tauri v2)
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlistenHandle: { unregister: () => Promise<void> } | null = null;

    void import("@tauri-apps/api/app")
      .then(async ({ onBackButtonPress }) => {
        if (disposed) return;
        const listener = await onBackButtonPress(() => {
          handleBackRef.current(true);
        });
        if (disposed) {
          await listener.unregister();
        } else {
          unlistenHandle = listener;
        }
      })
      .catch(() => {
        // Fallback handled below if running on desktop/web
      });

    return () => {
      disposed = true;
      if (unlistenHandle) {
        void unlistenHandle.unregister().catch(() => {});
      }
    };
  }, []);

  // Browser / PWA history back support when outside Tauri native runtime
  useEffect(() => {
    if (isTauriRuntime() || typeof window === "undefined") return;
    try {
      if (!window.history.state || !window.history.state.atelierRoot) {
        window.history.replaceState({ atelierRoot: true, atelierTool: "dashboard" }, "");
      }
    } catch {
      // ignore
    }

    const onPopState = () => {
      const atHomeWithNoModals =
        !queueOpen && !mobileToolsOpen && toolHistoryRef.current.length <= 1 && activeTool === "dashboard";
      if (atHomeWithNoModals) {
        // Keep user inside Home on first browser back press and show prompt
        try {
          window.history.pushState({ atelierTool: "dashboard" }, "");
        } catch {
          // ignore
        }
      }
      handleBackRef.current(true);
    };

    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [activeTool, mobileToolsOpen, queueOpen]);

  const handleLaunchTool = (tool: ToolId, media?: WorkspaceMedia) => {
    if (media) {
      if (media.kind === "image") {
        setActiveImageMedia(media);
        if (tool === "pdf-maker" || tool === "file-optimizer") {
          setActiveDocMedia(media);
        }
      } else if (media.kind === "video") {
        setActiveVideoMedia(media);
      } else {
        setActiveDocMedia(media);
      }
    }
    navigateToTool(tool);
  };

  const handleExportComplete = (job: ExportJob) => {
    const next = saveExportJob(job);
    setExportHistory(next);
  };

  const renderWorkspace = () => {
    switch (activeTool) {
      case "dashboard":
        return (
          <HomeDashboard
            onLaunchTool={handleLaunchTool}
            exportHistory={exportHistory}
            runtimeLabel={runtimeLabel}
          />
        );
      case "photo-hd":
        return (
          <PhotoHdStudio
            media={activeImageMedia}
            onMediaChange={setActiveImageMedia}
            onExportComplete={handleExportComplete}
            onSendToTool={handleLaunchTool}
          />
        );
      case "bg-eraser":
        return (
          <BgEraserStudio
            media={activeImageMedia}
            onMediaChange={setActiveImageMedia}
            onExportComplete={handleExportComplete}
            onSendToTool={handleLaunchTool}
          />
        );
      case "photo-studio":
        return (
          <PhotoStudio
            media={activeImageMedia}
            onMediaChange={setActiveImageMedia}
            onExportComplete={handleExportComplete}
          />
        );
      case "photo-convert":
        return (
          <PhotoConverterStudio
            media={activeImageMedia}
            onMediaChange={setActiveImageMedia}
            onExportComplete={handleExportComplete}
          />
        );
      case "wa-sticker":
        return (
          <WaStickerStudio
            media={activeImageMedia}
            onMediaChange={setActiveImageMedia}
            onExportComplete={handleExportComplete}
          />
        );
      case "video-studio":
        return (
          <VideoStudio
            media={activeVideoMedia}
            onMediaChange={setActiveVideoMedia}
            onExportComplete={handleExportComplete}
          />
        );
      case "video-convert":
        return (
          <VideoConverterStudio
            media={activeVideoMedia}
            onMediaChange={setActiveVideoMedia}
            onExportComplete={handleExportComplete}
          />
        );
      case "video-downloader":
        return (
          <VideoDownloaderStudio
            onExportComplete={handleExportComplete}
            onSendToVideoStudio={(media) => handleLaunchTool("video-studio", media)}
            onOpenSettings={() => navigateToTool("settings")}
          />
        );
      case "pdf-maker":
        return <PdfMakerStudio initialMedia={activeDocMedia} onExportComplete={handleExportComplete} />;
      case "file-optimizer":
        return <FileOptimizerStudio initialMedia={activeDocMedia} onExportComplete={handleExportComplete} />;
      case "settings":
        return <SettingsView />;
    }
  };

  return (
    <>
      <StudioShell
        activeTool={activeTool}
        onSelectTool={navigateToTool}
        onBack={() => handleBackNavigation(false)}
        mobileToolsOpen={mobileToolsOpen}
        onMobileToolsOpenChange={setMobileToolsOpen}
        queueCount={exportHistory.length}
        onOpenQueue={() => setQueueOpen(true)}
        runtimeLabel={runtimeLabel}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={activeTool}
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{
              duration: prefersReducedMotion ? 0.08 : 0.2,
              ease: [0.22, 1, 0.36, 1],
            }}
            className="flex-1 flex flex-col min-h-0"
          >
            {renderWorkspace()}
          </motion.div>
        </AnimatePresence>
      </StudioShell>

      <ExportQueueDrawer
        open={queueOpen}
        onClose={() => setQueueOpen(false)}
        jobs={exportHistory}
        onClear={() => {
          clearExportHistory();
          setExportHistory([]);
        }}
      />

      {/* Double-back exit confirmation popup toast on Home */}
      <AnimatePresence>
        {exitToastVisible && (
          <motion.div
            role="status"
            aria-live="polite"
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
            transition={{ duration: prefersReducedMotion ? 0.08 : 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="pointer-events-none fixed left-1/2 -translate-x-1/2 z-50 w-max max-w-[calc(100vw-2rem)] rounded-xl border border-[#E85D2A]/50 bg-[#202328]/95 backdrop-blur-md px-4 py-2.5 shadow-2xl flex items-center gap-2.5 bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] lg:bottom-6"
          >
            <span className="h-2 w-2 rounded-full bg-[#E85D2A] shrink-0" />
            <span className="text-xs font-medium text-[#F2F0EB]">
              Tekan kembali sekali lagi untuk keluar
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      <OpeningSplash
        visible={splashVisible}
        runtimeReady={runtimeReady}
        runtimeLabel={runtimeLabel}
        onComplete={() => {
          try {
            localStorage.setItem(INTRO_SEEN_KEY, "1");
          } catch {
            // ignore
          }
          setSplashVisible(false);
        }}
      />
    </>
  );
}
