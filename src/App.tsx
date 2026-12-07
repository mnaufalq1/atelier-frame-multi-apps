import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { AlertTriangle, ArrowLeft, CheckCircle2, Loader2, X } from "lucide-react";
import { StudioShell } from "./components/StudioShell";
import { HomeDashboard } from "./components/HomeDashboard";
import { QueueView } from "./components/QueueView";
import { HistoryView } from "./components/HistoryView";
import { OpeningSplash } from "./components/OpeningSplash";
import { SettingsView } from "./components/SettingsView";
import { EditorExitConfirmModal } from "./components/EditorExitConfirmModal";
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
  hydrateSettingsFromNative,
  isTauriRuntime,
  loadExportHistory,
  saveExportJob,
  subscribeQueueTasks,
  subscribeSaveToast,
} from "./services/runtimeBridge";
import {
  EditorExitGuard,
  ExportJob,
  QueueTaskItem,
  SaveToastState,
  SettingsSectionId,
  ToolId,
  WorkspaceMedia,
} from "./types/studio";

const SETTINGS_SECTION_TITLES: Record<SettingsSectionId, string> = {
  system: "Sistem & Perangkat",
  ai: "AI & Server Pendamping",
  export: "Preferensi Ekspor",
  about: "Tentang Aplikasi",
};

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
  const [activeStickerMedia, setActiveStickerMedia] = useState<WorkspaceMedia | null>(null);
  const [activeVideoMedia, setActiveVideoMedia] = useState<WorkspaceMedia | null>(null);
  const [activeDocMedia, setActiveDocMedia] = useState<WorkspaceMedia | null>(null);
  const [exportHistory, setExportHistory] = useState<ExportJob[]>(() => loadExportHistory());
  const [queueTasks, setQueueTasks] = useState<QueueTaskItem[]>([]);
  const [saveToast, setSaveToast] = useState<SaveToastState | null>(null);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [runtimeLabel, setRuntimeLabel] = useState("Studio Desktop & Mobile");
  const [runtimeReady, setRuntimeReady] = useState(false);
  const [splashVisible, setSplashVisible] = useState<boolean>(() => shouldShowInitialSplash());
  const [exitToastVisible, setExitToastVisible] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId | null>(null);
  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [leaveSaving, setLeaveSaving] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);

  const toolHistoryRef = useRef<ToolId[]>(["dashboard"]);
  const lastHomeBackAtRef = useRef<number>(0);
  const exitToastTimerRef = useRef<number | null>(null);
  const saveToastTimerRef = useRef<number | null>(null);
  const editorGuardRef = useRef<EditorExitGuard | null>(null);
  const pendingLeaveActionRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    void hydrateSettingsFromNative();
    void getRuntimeInfo()
      .then((info) => setRuntimeLabel(info.platformLabel))
      .finally(() => setRuntimeReady(true));
  }, []);

  useEffect(() => {
    const unsubQueue = subscribeQueueTasks(setQueueTasks);
    const unsubSave = subscribeSaveToast((nextToast) => {
      setSaveToast(nextToast);
      if (saveToastTimerRef.current !== null) {
        window.clearTimeout(saveToastTimerRef.current);
        saveToastTimerRef.current = null;
      }
      if (nextToast && nextToast.status !== "saving") {
        saveToastTimerRef.current = window.setTimeout(() => {
          setSaveToast(null);
          saveToastTimerRef.current = null;
        }, 4000);
      }
    });
    return () => {
      unsubQueue();
      unsubSave();
    };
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
      if (saveToastTimerRef.current !== null) {
        window.clearTimeout(saveToastTimerRef.current);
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

  const registerExitGuard = useCallback((guard: EditorExitGuard | null) => {
    editorGuardRef.current = guard;
  }, []);

  const requestProtectedAction = useCallback((action: () => void, bypassGuard = false) => {
    const guard = editorGuardRef.current;
    if (!bypassGuard && guard?.isDirty) {
      pendingLeaveActionRef.current = action;
      setLeaveError(null);
      setLeaveModalOpen(true);
      return;
    }
    action();
  }, []);

  const handleConfirmLeaveSave = useCallback(async () => {
    const guard = editorGuardRef.current;
    const action = pendingLeaveActionRef.current;
    if (!guard) {
      pendingLeaveActionRef.current = null;
      setLeaveModalOpen(false);
      action?.();
      return;
    }

    setLeaveSaving(true);
    setLeaveError(null);
    try {
      const ok = await guard.onSave();
      if (!ok) {
        setLeaveError(`Gagal menyimpan hasil di ${guard.editorName}.`);
        return;
      }
      pendingLeaveActionRef.current = null;
      setLeaveModalOpen(false);
      editorGuardRef.current = null;
      action?.();
    } catch (err) {
      setLeaveError(err instanceof Error ? err.message : "Gagal menyimpan perubahan.");
    } finally {
      setLeaveSaving(false);
    }
  }, []);

  const handleConfirmLeaveDiscard = useCallback(() => {
    const guard = editorGuardRef.current;
    const action = pendingLeaveActionRef.current;
    pendingLeaveActionRef.current = null;
    setLeaveError(null);
    setLeaveModalOpen(false);
    editorGuardRef.current = null;
    guard?.onDiscard();
    action?.();
  }, []);

  const handleCancelLeave = useCallback(() => {
    if (leaveSaving) return;
    pendingLeaveActionRef.current = null;
    setLeaveError(null);
    setLeaveModalOpen(false);
  }, [leaveSaving]);

  const performNavigateToTool = useCallback(
    (tool: ToolId) => {
      dismissExitToast();
      setMobileToolsOpen(false);

      if (tool === "settings" && activeTool === "settings") {
        setSettingsSection(null);
        return;
      }

      if (tool === activeTool) return;

      setSettingsSection(null);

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

  const navigateToTool = useCallback(
    (tool: ToolId, bypassGuard = false) => {
      if (tool === "settings" && activeTool === "settings") {
        setSettingsSection(null);
        setMobileToolsOpen(false);
        return;
      }
      if (tool === activeTool) {
        setMobileToolsOpen(false);
        return;
      }
      setMobileToolsOpen(false);
      requestProtectedAction(() => performNavigateToTool(tool), bypassGuard);
    },
    [activeTool, performNavigateToTool, requestProtectedAction]
  );

  const navigateToSettingsSection = useCallback(
    (section: SettingsSectionId | null) => {
      dismissExitToast();
      setSettingsSection(section);
      if (section !== null && !isTauriRuntime() && typeof window !== "undefined") {
        try {
          window.history.pushState({ atelierTool: "settings", settingsSection: section }, "");
        } catch {
          // ignore
        }
      }
    },
    [dismissExitToast]
  );

  const openAiSettings = useCallback(() => {
    requestProtectedAction(() => {
      performNavigateToTool("settings");
      navigateToSettingsSection("ai");
    });
  }, [navigateToSettingsSection, performNavigateToTool, requestProtectedAction]);

  // Step-by-step back navigation: Mobile Studios Sheet -> Save/Discard Modal -> Settings Sub-page -> Visited Pages -> Double-Back Exit at Home
  const handleBackNavigation = useCallback(
    (allowExitAtHome: boolean, skipEditorGuard = false) => {
      if (mobileToolsOpen) {
        setMobileToolsOpen(false);
        return;
      }

      if (leaveModalOpen) {
        handleCancelLeave();
        return;
      }

      if (!skipEditorGuard && editorGuardRef.current?.isDirty) {
        requestProtectedAction(() => handleBackRef.current(allowExitAtHome, true));
        return;
      }

      if (activeTool === "settings" && settingsSection !== null) {
        dismissExitToast();
        setSettingsSection(null);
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
    [
      activeTool,
      dismissExitToast,
      exitNativeApp,
      exitToastVisible,
      handleCancelLeave,
      leaveModalOpen,
      mobileToolsOpen,
      requestProtectedAction,
      settingsSection,
      triggerExitPrompt,
    ]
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
        !mobileToolsOpen && toolHistoryRef.current.length <= 1 && activeTool === "dashboard";
      if (atHomeWithNoModals || (!mobileToolsOpen && !leaveModalOpen && editorGuardRef.current?.isDirty)) {
        try {
          window.history.pushState({ atelierTool: activeTool }, "");
        } catch {
          // ignore
        }
      }
      handleBackRef.current(true);
    };

    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [activeTool, leaveModalOpen, mobileToolsOpen]);

  const handleLaunchTool = (tool: ToolId, media?: WorkspaceMedia, bypassGuard = false) => {
    if (media) {
      if (tool === "wa-sticker") {
        setActiveStickerMedia(media);
      } else if (media.kind === "image") {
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
    navigateToTool(tool, bypassGuard);
  };

  const handleExportComplete = (job: ExportJob) => {
    const next = saveExportJob(job);
    setExportHistory(next);
  };

  const activeQueueCount = queueTasks.filter((t) => t.status === "running" || t.status === "queued").length;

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
            onSendToTool={(tool, m) => handleLaunchTool(tool, m, true)}
            onOpenAiSettings={openAiSettings}
            registerExitGuard={registerExitGuard}
            confirmIfDirty={requestProtectedAction}
          />
        );
      case "bg-eraser":
        return (
          <BgEraserStudio
            media={activeImageMedia}
            onMediaChange={setActiveImageMedia}
            onExportComplete={handleExportComplete}
            onSendToTool={(tool, m) => handleLaunchTool(tool, m, true)}
            onOpenAiSettings={openAiSettings}
            registerExitGuard={registerExitGuard}
            confirmIfDirty={requestProtectedAction}
          />
        );
      case "photo-studio":
        return (
          <PhotoStudio
            media={activeImageMedia}
            onMediaChange={setActiveImageMedia}
            onExportComplete={handleExportComplete}
            onBack={() => handleBackNavigation(false)}
            onOpenAiSettings={openAiSettings}
            registerExitGuard={registerExitGuard}
            confirmIfDirty={requestProtectedAction}
          />
        );
      case "photo-convert":
        return (
          <PhotoConverterStudio
            media={activeImageMedia}
            onMediaChange={setActiveImageMedia}
            onExportComplete={handleExportComplete}
            registerExitGuard={registerExitGuard}
            confirmIfDirty={requestProtectedAction}
          />
        );
      case "wa-sticker":
        return (
          <WaStickerStudio
            media={activeStickerMedia}
            onMediaChange={setActiveStickerMedia}
            onExportComplete={handleExportComplete}
            onBack={() => handleBackNavigation(false)}
            onOpenAiSettings={openAiSettings}
            registerExitGuard={registerExitGuard}
            confirmIfDirty={requestProtectedAction}
          />
        );
      case "video-studio":
        return (
          <VideoStudio
            media={activeVideoMedia}
            onMediaChange={setActiveVideoMedia}
            onExportComplete={handleExportComplete}
            onBack={() => handleBackNavigation(false)}
            registerExitGuard={registerExitGuard}
          />
        );
      case "video-convert":
        return (
          <VideoConverterStudio
            media={activeVideoMedia}
            onMediaChange={setActiveVideoMedia}
            onExportComplete={handleExportComplete}
            registerExitGuard={registerExitGuard}
            confirmIfDirty={requestProtectedAction}
          />
        );
      case "video-downloader":
        return (
          <VideoDownloaderStudio
            onExportComplete={handleExportComplete}
            onSendToVideoStudio={(media) => handleLaunchTool("video-studio", media, true)}
            onOpenSettings={() => navigateToTool("settings")}
          />
        );
      case "pdf-maker":
        return (
          <PdfMakerStudio
            initialMedia={activeDocMedia}
            onClearInitialMedia={() => setActiveDocMedia(null)}
            onExportComplete={handleExportComplete}
            onOpenAiSettings={openAiSettings}
            registerExitGuard={registerExitGuard}
          />
        );
      case "file-optimizer":
        return (
          <FileOptimizerStudio
            initialMedia={activeDocMedia}
            onClearInitialMedia={() => setActiveDocMedia(null)}
            onExportComplete={handleExportComplete}
            registerExitGuard={registerExitGuard}
          />
        );
      case "queue":
        return (
          <QueueView
            tasks={queueTasks}
            onLaunchTool={(tool) => navigateToTool(tool)}
            onOpenHistory={() => navigateToTool("history")}
          />
        );
      case "history":
        return (
          <HistoryView
            jobs={exportHistory}
            onClear={() => {
              clearExportHistory();
              setExportHistory([]);
            }}
            onLaunchTool={(tool) => navigateToTool(tool)}
            onOpenQueue={() => navigateToTool("queue")}
          />
        );
      case "settings":
        return (
          <SettingsView
            activeSection={settingsSection}
            onSelectSection={navigateToSettingsSection}
          />
        );
    }
  };

  const pageTitleOverride =
    activeTool === "settings" && settingsSection ? SETTINGS_SECTION_TITLES[settingsSection] : undefined;
  const hideMobileChrome =
    (activeTool === "photo-studio" && activeImageMedia?.kind === "image") ||
    (activeTool === "wa-sticker" && activeStickerMedia !== null) ||
    (activeTool === "video-studio" && activeVideoMedia?.kind === "video");

  return (
    <>
      <StudioShell
        activeTool={activeTool}
        onSelectTool={navigateToTool}
        onBack={() => handleBackNavigation(false)}
        pageTitleOverride={pageTitleOverride}
        hideMobileChrome={hideMobileChrome}
        mobileToolsOpen={mobileToolsOpen}
        onMobileToolsOpenChange={setMobileToolsOpen}
        activeQueueCount={activeQueueCount}
        historyCount={exportHistory.length}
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

      {/* Global Auto-Save Status Toast Banner (Mobile & Desktop) */}
      <AnimatePresence>
        {saveToast && (
          <motion.div
            key={saveToast.id}
            role="status"
            aria-live="polite"
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
            transition={{ duration: prefersReducedMotion ? 0.08 : 0.2, ease: [0.22, 1, 0.36, 1] }}
            className={`fixed left-1/2 -translate-x-1/2 z-50 w-[calc(100vw-2rem)] max-w-md rounded-xl border bg-[#202328]/95 backdrop-blur-md px-3.5 py-2.5 shadow-2xl flex items-center justify-between gap-2.5 bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] lg:bottom-6 ${
              saveToast.status === "error"
                ? "border-[#DC3E3E]/60"
                : saveToast.status === "saved"
                  ? "border-[#2E9E66]/60"
                  : "border-[#E85D2A]/50"
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {saveToast.status === "saving" ? (
                <Loader2 className="w-4 h-4 text-[#E85D2A] animate-spin shrink-0" />
              ) : saveToast.status === "saved" ? (
                <CheckCircle2 className="w-4 h-4 text-[#2E9E66] shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-[#DC3E3E] shrink-0" />
              )}
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#F2F0EB] truncate">{saveToast.message}</div>
                {saveToast.status === "saved" && (
                  <div className="text-[11px] text-[#8E939E] truncate">{saveToast.fileName}</div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSaveToast(null)}
              aria-label="Tutup notifikasi"
              className="min-w-[44px] min-h-[44px] -my-1 -mr-1.5 flex items-center justify-center rounded-md text-[#8E939E] hover:text-[#F2F0EB] shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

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
            className="pointer-events-none fixed left-1/2 -translate-x-1/2 z-50 w-max max-w-[calc(100vw-2rem)] rounded-xl border border-[#E85D2A]/50 bg-[#202328]/95 backdrop-blur-md px-4 py-2.5 shadow-2xl flex items-center gap-2 bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] lg:bottom-6"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-[#E85D2A] shrink-0" />
            <span className="text-xs font-medium text-[#F2F0EB]">
              Tekan kembali sekali lagi untuk keluar
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      <EditorExitConfirmModal
        open={leaveModalOpen}
        guard={editorGuardRef.current}
        saving={leaveSaving}
        error={leaveError}
        onSaveAndLeave={() => void handleConfirmLeaveSave()}
        onDiscardAndLeave={handleConfirmLeaveDiscard}
        onCancel={handleCancelLeave}
      />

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
