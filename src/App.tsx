import { useEffect, useState } from "react";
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
  loadExportHistory,
  saveExportJob,
} from "./services/runtimeBridge";
import { ExportJob, ToolId, WorkspaceMedia } from "./types/studio";

export default function App() {
  const prefersReducedMotion = useReducedMotion();
  const [activeTool, setActiveTool] = useState<ToolId>("dashboard");
  const [activeImageMedia, setActiveImageMedia] = useState<WorkspaceMedia | null>(null);
  const [activeVideoMedia, setActiveVideoMedia] = useState<WorkspaceMedia | null>(null);
  const [activeDocMedia, setActiveDocMedia] = useState<WorkspaceMedia | null>(null);
  const [exportHistory, setExportHistory] = useState<ExportJob[]>(() => loadExportHistory());
  const [queueOpen, setQueueOpen] = useState(false);
  const [runtimeLabel, setRuntimeLabel] = useState("Desktop & Mobile Studio");
  const [runtimeReady, setRuntimeReady] = useState(false);
  const [splashVisible, setSplashVisible] = useState(true);

  useEffect(() => {
    void getRuntimeInfo()
      .then((info) => setRuntimeLabel(info.platformLabel))
      .finally(() => setRuntimeReady(true));
  }, []);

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
    setActiveTool(tool);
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
        onSelectTool={(tool) => setActiveTool(tool)}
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

      <OpeningSplash
        visible={splashVisible}
        runtimeReady={runtimeReady}
        runtimeLabel={runtimeLabel}
        onComplete={() => setSplashVisible(false)}
      />
    </>
  );
}
