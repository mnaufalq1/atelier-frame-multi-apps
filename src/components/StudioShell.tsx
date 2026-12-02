import React, { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  LayoutGrid,
  Sparkles,
  Scissors,
  SlidersHorizontal,
  RefreshCw,
  Smile,
  Film,
  Clapperboard,
  Download,
  FileText,
  Zap,
  Settings,
  ArrowLeft,
  FolderOutput,
  X,
} from "lucide-react";
import { STUDIO_TOOLS } from "../data/samples";
import { ToolCategory, ToolId } from "../types/studio";

export function getToolIcon(id: ToolId) {
  switch (id) {
    case "dashboard":
      return LayoutGrid;
    case "photo-hd":
      return Sparkles;
    case "bg-eraser":
      return Scissors;
    case "photo-studio":
      return SlidersHorizontal;
    case "photo-convert":
      return RefreshCw;
    case "wa-sticker":
      return Smile;
    case "video-studio":
      return Clapperboard;
    case "video-convert":
      return Film;
    case "video-downloader":
      return Download;
    case "pdf-maker":
      return FileText;
    case "file-optimizer":
      return Zap;
    case "settings":
      return Settings;
  }
}

interface StudioShellProps {
  activeTool: ToolId;
  onSelectTool: (tool: ToolId) => void;
  onBack?: () => void;
  mobileToolsOpen?: boolean;
  onMobileToolsOpenChange?: (open: boolean) => void;
  queueCount: number;
  onOpenQueue: () => void;
  runtimeLabel: string;
  children: React.ReactNode;
}

const EASE_TACTILE = [0.22, 1, 0.36, 1] as const;

export const StudioShell: React.FC<StudioShellProps> = ({
  activeTool,
  onSelectTool,
  onBack,
  mobileToolsOpen: controlledMobileToolsOpen,
  onMobileToolsOpenChange,
  queueCount,
  onOpenQueue,
  runtimeLabel,
  children,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [uncontrolledMobileToolsOpen, setUncontrolledMobileToolsOpen] = useState(false);
  const mobileToolsOpen =
    controlledMobileToolsOpen !== undefined ? controlledMobileToolsOpen : uncontrolledMobileToolsOpen;
  const setMobileToolsOpen = (next: boolean) => {
    if (onMobileToolsOpenChange) {
      onMobileToolsOpenChange(next);
    } else {
      setUncontrolledMobileToolsOpen(next);
    }
  };

  useEffect(() => {
    if (!mobileToolsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileToolsOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileToolsOpen]);

  const activeMeta = STUDIO_TOOLS.find((t) => t.id === activeTool);
  const currentTitle =
    activeTool === "dashboard"
      ? "Home Dashboard"
      : activeTool === "settings"
        ? "Settings & Device"
        : activeMeta?.name || "Studio";

  const categories: Array<{ id: ToolCategory; label: string }> = [
    { id: "photo", label: "Photo Lab" },
    { id: "video", label: "Video & Media" },
    { id: "docs", label: "Docs & Optimize" },
  ];

  const navItems: Array<{ id: string; label: string; active: boolean; onClick: () => void }> = [
    {
      id: "dashboard",
      label: "Dashboard",
      active: activeTool === "dashboard",
      onClick: () => onSelectTool("dashboard"),
    },
    {
      id: "photo",
      label: "Photo Lab",
      active: activeMeta?.category === "photo",
      onClick: () => onSelectTool("photo-studio"),
    },
    {
      id: "video",
      label: "Video & Media",
      active: activeMeta?.category === "video",
      onClick: () => onSelectTool("video-studio"),
    },
    {
      id: "docs",
      label: "Docs & Optimize",
      active: activeMeta?.category === "docs",
      onClick: () => onSelectTool("pdf-maker"),
    },
    {
      id: "settings",
      label: "Settings",
      active: activeTool === "settings",
      onClick: () => onSelectTool("settings"),
    },
  ];

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[#111214] text-[#F2F0EB] overflow-x-clip">
      {/* Desktop Top Bar (3-zone contract) */}
      <header className="hidden lg:flex items-center justify-between gap-8 px-6 h-14 border-b border-[#2A2E35] bg-[#181A1E] shrink-0">
        <button
          type="button"
          onClick={() => onSelectTool("dashboard")}
          className="font-display text-lg font-bold tracking-tight text-[#F2F0EB] whitespace-nowrap shrink-0 hover:text-[#E85D2A] transition-colors"
        >
          Atelier Frame
        </button>

        <nav className="flex items-center gap-6 text-sm font-medium text-[#8E939E]">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className={`relative whitespace-nowrap shrink-0 py-1.5 transition-colors ${
                item.active ? "text-[#F2F0EB]" : "hover:text-[#F2F0EB]"
              }`}
            >
              {item.label}
              {item.active && (
                <motion.span
                  layoutId="desktop-nav-underline"
                  transition={
                    prefersReducedMotion
                      ? { duration: 0.05 }
                      : { type: "spring", stiffness: 440, damping: 36, mass: 0.8 }
                  }
                  className="absolute inset-x-0 -bottom-[1px] h-[2px] rounded-full bg-[#E85D2A]"
                />
              )}
            </button>
          ))}
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={onOpenQueue}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#202328] hover:bg-[#2A2E35] active:scale-[0.98] border border-[#2A2E35] text-[#F2F0EB] transition-all whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            <FolderOutput className="w-3.5 h-3.5 text-[#E85D2A]" />
            Export Queue
            <span className="font-mono-tabular text-[#8E939E]">({queueCount})</span>
          </button>
        </div>
      </header>

      {/* Mobile Compact Top App Bar with Android safe-area clearance */}
      <header
        className="lg:hidden sticky top-0 z-30 border-b border-[#2A2E35] bg-[#181A1E]/95 backdrop-blur-md"
        style={{
          paddingTop: "env(safe-area-inset-top, 0px)",
          paddingLeft: "env(safe-area-inset-left, 0px)",
          paddingRight: "env(safe-area-inset-right, 0px)",
        }}
      >
        <div className="flex items-center justify-between px-3 h-[52px]">
          {activeTool !== "dashboard" ? (
            <button
              type="button"
              onClick={() => (onBack ? onBack() : onSelectTool("dashboard"))}
              aria-label="Go back"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-[#F2F0EB] active:scale-95 transition-transform"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          ) : (
            <div className="min-w-[44px] min-h-[44px] flex items-center justify-center">
              <LayoutGrid className="w-4 h-4 text-[#E85D2A]" />
            </div>
          )}

          <span className="font-display text-base font-semibold text-[#F2F0EB] truncate px-2">
            {activeTool === "dashboard" ? "Atelier Frame" : currentTitle}
          </span>

          <button
            type="button"
            onClick={onOpenQueue}
            aria-label="Open export queue"
            className="min-w-[44px] min-h-[44px] px-2 flex items-center justify-center gap-1 rounded-lg text-xs font-mono-tabular text-[#F2F0EB] active:scale-95 transition-transform"
          >
            <FolderOutput className="w-4 h-4 text-[#E85D2A]" />
            <span>{queueCount}</span>
          </button>
        </div>
      </header>

      {/* Main Workspace Container */}
      <div className="flex-1 flex min-h-0 mobile-nav-clearance">
        {/* Desktop Left Tool Rail */}
        <aside className="hidden lg:flex flex-col w-[248px] shrink-0 border-r border-[#2A2E35] bg-[#181A1E] overflow-y-auto">
          <div className="p-3 border-b border-[#2A2E35]">
            <button
              type="button"
              onClick={() => onSelectTool("dashboard")}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition-all active:scale-[0.99] ${
                activeTool === "dashboard"
                  ? "bg-[#202328] text-[#F2F0EB] border border-[#2A2E35]"
                  : "text-[#8E939E] hover:text-[#F2F0EB] hover:bg-[#202328]/50"
              }`}
            >
              <LayoutGrid className={`w-4 h-4 ${activeTool === "dashboard" ? "text-[#E85D2A]" : ""}`} />
              <span>Home Dashboard</span>
            </button>
          </div>

          <div className="flex-1 p-3 space-y-5 overflow-y-auto">
            {categories.map((cat) => (
              <div key={cat.id} className="space-y-1">
                <div className="px-3 pb-1 text-[11px] font-semibold tracking-wide text-[#8E939E]">
                  {cat.label}
                </div>
                {STUDIO_TOOLS.filter((t) => t.category === cat.id).map((tool) => {
                  const Icon = getToolIcon(tool.id);
                  const isActive = activeTool === tool.id;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => onSelectTool(tool.id)}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-all active:scale-[0.99] whitespace-nowrap ${
                        isActive
                          ? "bg-[#E85D2A]/15 text-[#F2F0EB] font-medium border border-[#E85D2A]/40"
                          : "text-[#8E939E] hover:text-[#F2F0EB] hover:bg-[#202328]/60"
                      }`}
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${isActive ? "text-[#E85D2A]" : ""}`} />
                      <span className="truncate">{tool.name}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          <div className="p-3 border-t border-[#2A2E35] space-y-1.5">
            <button
              type="button"
              onClick={() => onSelectTool("settings")}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-all active:scale-[0.99] ${
                activeTool === "settings"
                  ? "bg-[#202328] text-[#F2F0EB] font-medium border border-[#2A2E35]"
                  : "text-[#8E939E] hover:text-[#F2F0EB] hover:bg-[#202328]/60"
              }`}
            >
              <Settings className={`w-4 h-4 ${activeTool === "settings" ? "text-[#E85D2A]" : ""}`} />
              <span>Settings &amp; Device</span>
            </button>
            <div className="px-3 pt-1 text-[11px] text-[#8E939E] truncate">{runtimeLabel}</div>
          </div>
        </aside>

        {/* Main Studio Viewport */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-y-auto overflow-x-hidden">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar (Thumb Zone + Android Gesture Safe-Area) */}
      <nav
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#181A1E]/95 backdrop-blur-md border-t border-[#2A2E35]"
        style={{
          paddingBottom: "env(safe-area-inset-bottom, 0px)",
          paddingLeft: "env(safe-area-inset-left, 0px)",
          paddingRight: "env(safe-area-inset-right, 0px)",
        }}
      >
        <div className="h-[60px] grid grid-cols-4 items-center">
        <button
          type="button"
          onClick={() => {
            setMobileToolsOpen(false);
            onSelectTool("dashboard");
          }}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors active:scale-95 ${
            activeTool === "dashboard" && !mobileToolsOpen ? "text-[#E85D2A]" : "text-[#8E939E]"
          }`}
        >
          <LayoutGrid className="w-5 h-5" />
          <span>Home</span>
        </button>

        <button
          type="button"
          onClick={() => setMobileToolsOpen(true)}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors active:scale-95 ${
            mobileToolsOpen || (activeTool !== "dashboard" && activeTool !== "settings")
              ? "text-[#E85D2A]"
              : "text-[#8E939E]"
          }`}
        >
          <SlidersHorizontal className="w-5 h-5" />
          <span>Studios</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMobileToolsOpen(false);
            onOpenQueue();
          }}
          className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-[#8E939E] transition-colors active:scale-95"
        >
          <FolderOutput className="w-5 h-5" />
          <span>Queue ({queueCount})</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMobileToolsOpen(false);
            onSelectTool("settings");
          }}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors active:scale-95 ${
            activeTool === "settings" ? "text-[#E85D2A]" : "text-[#8E939E]"
          }`}
        >
          <Settings className="w-5 h-5" />
          <span>Settings</span>
        </button>
        </div>
      </nav>

      {/* Mobile Studios Bottom Sheet Drawer (Smooth Animated Enter/Exit) */}
      <AnimatePresence>
        {mobileToolsOpen && (
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="All Studio Tools"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0.08 : 0.22, ease: "easeOut" }}
            className="lg:hidden fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end"
            onClick={() => setMobileToolsOpen(false)}
          >
            <motion.div
              initial={prefersReducedMotion ? { opacity: 0 } : { y: "100%" }}
              animate={prefersReducedMotion ? { opacity: 1 } : { y: 0 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { y: "100%" }}
              transition={{ duration: prefersReducedMotion ? 0.1 : 0.32, ease: EASE_TACTILE }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-h-[82dvh] rounded-t-2xl bg-[#181A1E] border-t border-[#2A2E35] overflow-y-auto p-4 pb-8 space-y-4 shadow-2xl"
              style={{ paddingBottom: "max(2rem, env(safe-area-inset-bottom, 0px))" }}
            >
              <div className="w-10 h-1 rounded-full bg-[#3A404A] mx-auto" />
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-semibold text-[#F2F0EB]">All Studio Tools</h3>
                <button
                  type="button"
                  onClick={() => setMobileToolsOpen(false)}
                  aria-label="Close studios drawer"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#8E939E] hover:text-[#F2F0EB] active:scale-95 transition-all"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {STUDIO_TOOLS.map((tool) => {
                  const Icon = getToolIcon(tool.id);
                  const active = activeTool === tool.id;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => {
                        onSelectTool(tool.id);
                        setMobileToolsOpen(false);
                      }}
                      className={`min-h-[56px] p-3 rounded-xl border text-left flex items-start gap-2.5 transition-all active:scale-[0.98] ${
                        active
                          ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                          : "border-[#2A2E35] bg-[#111214] text-[#F2F0EB]"
                      }`}
                    >
                      <Icon className="w-4 h-4 text-[#E85D2A] shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{tool.name}</div>
                        <div className="text-[11px] text-[#8E939E] line-clamp-1">{tool.shortDesc}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
