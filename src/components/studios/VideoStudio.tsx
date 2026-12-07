import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Aperture,
  ArrowLeft,
  ArrowLeftRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crop,
  Download,
  FlipHorizontal,
  FolderOpen,
  Gauge,
  Loader2,
  Music,
  Pause,
  Pencil,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  RotateCw,
  Save,
  Scissors,
  SlidersHorizontal,
  SplitSquareHorizontal,
  Trash2,
  Type,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { MediaDropPrompt } from "../MediaDropPrompt";
import { PhotoCropOverlay } from "./PhotoCropOverlay";
import { useBodyScrollLock } from "../../hooks/useBodyScrollLock";
import { generateSampleVideoMedia } from "../../data/samples";
import {
  VIDEO_QUALITY_PRESETS,
  buildVideoCssFilter,
  captureVideoFrameAtTime,
  exportEditedVideo,
  extractVideoFilmstrip,
} from "../../services/videoEngine";
import {
  deleteVideoProjectDraft,
  getClipEffectiveDuration,
  getProjectTotalDuration,
  listSavedVideoProjects,
  saveVideoProjectDraft,
} from "../../services/videoProjectStore";
import {
  fileToWorkspaceMedia,
  formatBytes,
  triggerFileDownload,
  upsertQueueTask,
} from "../../services/runtimeBridge";
import {
  EditorExitGuard,
  ExportJob,
  PhotoCropRect,
  VideoExportFps,
  VideoFilterId,
  VideoProjectState,
  VideoQualityPreset,
  VideoTimelineClip,
  WorkspaceMedia,
} from "../../types/studio";
import { VideoTimelineTrack, formatTimecode } from "./VideoTimelineTrack";

interface VideoStudioProps {
  media: WorkspaceMedia | null;
  onMediaChange: (m: WorkspaceMedia | null) => void;
  onExportComplete: (job: ExportJob) => void;
  onBack?: () => void;
  registerExitGuard?: (guard: EditorExitGuard | null) => void;
}

type VideoTabId = "clips" | "cut" | "speed" | "color" | "audio" | "text";
type CutSubMode = "trim" | "crop";
type ColorSubMode = "filter" | "adjust";
type AdjustParamKey = "brightness" | "contrast" | "saturation" | "warmth";

const VIDEO_TABS: Array<{
  id: VideoTabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "clips", label: "Klip", icon: Plus },
  { id: "cut", label: "Potong", icon: Scissors },
  { id: "speed", label: "Laju", icon: Gauge },
  { id: "color", label: "Warna", icon: Aperture },
  { id: "audio", label: "Audio", icon: Music },
  { id: "text", label: "Teks", icon: Type },
];

const FILTER_PRESETS: Array<{ id: VideoFilterId; label: string; previewBg: string }> = [
  { id: "none", label: "Asli", previewBg: "linear-gradient(135deg,#3A3E47,#1E2025)" },
  { id: "warm", label: "Hangat", previewBg: "linear-gradient(135deg,#C47D48,#4D311E)" },
  { id: "bw", label: "Monokrom", previewBg: "linear-gradient(135deg,#8E939E,#1A1C20)" },
  { id: "high-contrast", label: "Kontras", previewBg: "linear-gradient(135deg,#E85D2A,#111214)" },
  { id: "vintage", label: "Vintage", previewBg: "linear-gradient(135deg,#B89B72,#3D3428)" },
  { id: "cine", label: "Cine Teal", previewBg: "linear-gradient(135deg,#2F7D8C,#1B2C38)" },
  { id: "vibrant", label: "Vibrant", previewBg: "linear-gradient(135deg,#E85D2A,#2E9E66)" },
];

const ADJUST_CONTROLS: Array<{ key: AdjustParamKey; label: string; min: number; max: number }> = [
  { key: "brightness", label: "Kecerahan", min: -50, max: 50 },
  { key: "contrast", label: "Kontras", min: -50, max: 50 },
  { key: "saturation", label: "Saturasi", min: -100, max: 100 },
  { key: "warmth", label: "Kehangatan", min: -50, max: 50 },
];

const CROP_ASPECTS: Array<{ id: VideoProjectState["aspect"]; label: string }> = [
  { id: "original", label: "Bebas" },
  { id: "9:16", label: "9:16" },
  { id: "16:9", label: "16:9" },
  { id: "1:1", label: "1:1" },
  { id: "4:5", label: "4:5" },
];

const EXPORT_FORMATS: Array<{ id: "mp4" | "webm" | "gif" | "wav"; label: string; note: string }> = [
  { id: "mp4", label: "MP4", note: "Semua HP" },
  { id: "webm", label: "WebM", note: "Ringan" },
  { id: "gif", label: "GIF", note: "Animasi" },
  { id: "wav", label: "WAV", note: "Audio Saja" },
];

function cloneProject(p: VideoProjectState): VideoProjectState {
  return {
    ...p,
    cropRect: { ...p.cropRect },
    clips: p.clips.map((c) => ({
      ...c,
      thumbnails: c.thumbnails ? [...c.thumbnails] : undefined,
    })),
  };
}

function createInitialClipFromMedia(media: WorkspaceMedia): VideoTimelineClip {
  const dur = media.durationSec && media.durationSec > 0 ? Number(media.durationSec.toFixed(2)) : 3;
  return {
    id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: media.name,
    dataUrl: media.dataUrl,
    mimeType: media.mimeType,
    sizeBytes: media.sizeBytes,
    naturalWidth: media.width || 1280,
    naturalHeight: media.height || 720,
    sourceDuration: dur,
    startTime: 0,
    endTime: dur,
    speed: 1,
    reversed: false,
    muted: false,
    volume: 100,
  };
}

function createInitialProject(media: WorkspaceMedia): VideoProjectState {
  const baseName = media.name.replace(/\.[^/.]+$/, "") || "Proyek Video 1";
  return {
    id: `vproj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    projectName: baseName,
    clips: [createInitialClipFromMedia(media)],
    aspect: "original",
    cropRect: { x: 0, y: 0, width: 1, height: 1 },
    rotation: 0,
    flipH: false,
    filter: "none",
    brightness: 0,
    contrast: 0,
    saturation: 0,
    warmth: 0,
    overlayText: "",
    textPosition: "bottom",
    muteAudio: false,
    volume: 100,
    coverDataUrl: null,
    updatedAt: Date.now(),
  };
}

function computeCenteredAspectCrop(
  aspect: VideoProjectState["aspect"],
  rotW: number,
  rotH: number
): PhotoCropRect {
  if (aspect === "original" || rotW <= 0 || rotH <= 0) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }
  const [aw, ah] = aspect.split(":").map(Number);
  if (!aw || !ah) return { x: 0, y: 0, width: 1, height: 1 };
  const targetRatio = aw / ah;
  const imgRatio = rotW / rotH;
  if (imgRatio > targetRatio) {
    const w = Math.max(0.08, Math.min(1, targetRatio / imgRatio));
    return { x: (1 - w) / 2, y: 0, width: w, height: 1 };
  }
  const h = Math.max(0.08, Math.min(1, imgRatio / targetRatio));
  return { x: 0, y: (1 - h) / 2, width: 1, height: h };
}

function resolveTimelinePosition(clips: VideoTimelineClip[], globalSec: number) {
  let accum = 0;
  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    const effDur = getClipEffectiveDuration(clip);
    if (globalSec <= accum + effDur || i === clips.length - 1) {
      const localEff = Math.max(0, Math.min(effDur, globalSec - accum));
      const rawOffset = localEff * clip.speed;
      const localVideoTime = clip.reversed
        ? Math.max(clip.startTime, clip.endTime - rawOffset)
        : Math.min(clip.endTime, clip.startTime + rawOffset);
      return {
        clipIndex: i,
        clip,
        clipStartGlobal: accum,
        clipEffectiveDur: effDur,
        localEff,
        localVideoTime,
      };
    }
    accum += effDur;
  }
  const fallback = clips[0];
  return {
    clipIndex: 0,
    clip: fallback,
    clipStartGlobal: 0,
    clipEffectiveDur: fallback ? getClipEffectiveDuration(fallback) : 3,
    localEff: 0,
    localVideoTime: fallback ? fallback.startTime : 0,
  };
}

export const VideoStudio: React.FC<VideoStudioProps> = ({
  media,
  onMediaChange,
  onExportComplete,
  onBack,
  registerExitGuard,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const addClipInputRef = useRef<HTMLInputElement | null>(null);
  const pendingLoadedProjectRef = useRef<VideoProjectState | null>(null);
  const loadedClipUrlRef = useRef<string | null>(null);

  const [savedProjects, setSavedProjects] = useState<VideoProjectState[]>([]);
  const [history, setHistory] = useState<{
    past: VideoProjectState[];
    present: VideoProjectState | null;
    future: VideoProjectState[];
  }>({ past: [], present: null, future: [] });
  const [draftProject, setDraftProject] = useState<VideoProjectState | null>(null);
  const activeProject = draftProject ?? history.present;

  const [selectedClipId, setSelectedClipId] = useState<string>("");
  const [playheadSec, setPlayheadSec] = useState(0);
  const [playing, setPlaying] = useState(false);

  // Desktop shows side rail persistently (`desktopTab`), Mobile hides drawer until tapped (`mobileDrawerTab === null`)
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : false
  );
  const [desktopTab, setDesktopTab] = useState<VideoTabId>("cut");
  const [mobileDrawerTab, setMobileDrawerTab] = useState<VideoTabId | null>(null);

  const [cutSubMode, setCutSubMode] = useState<CutSubMode>("trim");
  const [colorSubMode, setColorSubMode] = useState<ColorSubMode>("filter");
  const [selectedAdjustKey, setSelectedAdjustKey] = useState<AdjustParamKey>("brightness");

  const [editingTitle, setEditingTitle] = useState(false);
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
  const [addingClip, setAddingClip] = useState(false);

  const [exportOpen, setExportOpen] = useState(false);
  useBodyScrollLock(exportOpen);
  const [targetFormat, setTargetFormat] = useState<"mp4" | "webm" | "gif" | "wav">("mp4");
  const [qualityPreset, setQualityPreset] = useState<VideoQualityPreset>("seimbang");
  const [targetFps, setTargetFps] = useState<VideoExportFps>(30);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportError, setExportError] = useState<string | null>(null);

  const [savedProjectSignature, setSavedProjectSignature] = useState<string | null>(null);

  const dragBaseProjectRef = useRef<VideoProjectState | null>(null);
  const latestDraftRef = useRef<VideoProjectState | null>(null);
  const idleCommitTimerRef = useRef<number | null>(null);
  const playheadRef = useRef(0);
  playheadRef.current = playheadSec;

  // Track Desktop vs Mobile breakpoint cleanly
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(min-width: 1024px)");
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const refreshSavedProjects = useCallback(() => {
    void listSavedVideoProjects().then(setSavedProjects);
  }, []);

  useEffect(() => {
    refreshSavedProjects();
  }, [refreshSavedProjects]);

  const handleSaveProjectDraft = useCallback(async (): Promise<boolean> => {
    if (!activeProject) return false;
    await saveVideoProjectDraft(activeProject);
    refreshSavedProjects();
    setSavedProjectSignature(JSON.stringify(activeProject));
    return true;
  }, [activeProject, refreshSavedProjects]);

  const handleDiscardProject = useCallback(() => {
    setPlaying(false);
    setHistory({ past: [], present: null, future: [] });
    setDraftProject(null);
    setSavedProjectSignature(null);
    onMediaChange(null);
  }, [onMediaChange]);

  const activeProjectSignature = useMemo(
    () => (activeProject ? JSON.stringify(activeProject) : null),
    [activeProject]
  );
  const isDirty = Boolean(
    media &&
      media.kind === "video" &&
      activeProject &&
      activeProjectSignature !== savedProjectSignature
  );

  useEffect(() => {
    if (!registerExitGuard) return;
    registerExitGuard(
      isDirty && activeProject
        ? {
            isDirty: true,
            editorName: "Studio Video",
            title: "Simpan Proyek Sebelum Keluar?",
            description: `Anda dapat menyimpan draf "${activeProject.projectName}" agar bisa dilanjutkan kapan saja, atau membuangnya.`,
            saveLabel: "Simpan",
            discardLabel: "Buang",
            onSave: handleSaveProjectDraft,
            onDiscard: handleDiscardProject,
          }
        : null
    );
    return () => registerExitGuard(null);
  }, [
    registerExitGuard,
    isDirty,
    activeProject,
    handleSaveProjectDraft,
    handleDiscardProject,
  ]);

  const populateClipMediaAssets = useCallback((projectId: string, clip: VideoTimelineClip) => {
    void extractVideoFilmstrip(clip.dataUrl, 8).then((thumbs) => {
      if (thumbs.length === 0) return;
      setHistory((h) => {
        if (!h.present || h.present.id !== projectId) return h;
        const updatedClips = h.present.clips.map((c) =>
          c.id === clip.id ? { ...c, thumbnails: thumbs } : c
        );
        return {
          ...h,
          present: {
            ...h.present,
            clips: updatedClips,
            coverDataUrl: h.present.coverDataUrl || thumbs[0],
          },
        };
      });
    });
  }, []);

  const mediaId = media?.id ?? null;
  useEffect(() => {
    if (!media || media.kind !== "video") {
      setHistory({ past: [], present: null, future: [] });
      setDraftProject(null);
      setSavedProjectSignature(null);
      setPlaying(false);
      setPlayheadSec(0);
      setMobileDrawerTab(null);
      loadedClipUrlRef.current = null;
      return;
    }

    const pending = pendingLoadedProjectRef.current;
    if (pending && pending.clips[0]?.id === media.id) {
      pendingLoadedProjectRef.current = null;
      const cloned = cloneProject(pending);
      setHistory({ past: [], present: cloned, future: [] });
      setSavedProjectSignature(JSON.stringify(cloned));
      setSelectedClipId(pending.clips[0]?.id || "");
      setPlayheadSec(0);
      setPlaying(false);
      setMobileDrawerTab(null);
      setExportOpen(false);
      loadedClipUrlRef.current = null;
      return;
    }

    const fresh = createInitialProject(media);
    setHistory({ past: [], present: fresh, future: [] });
    setDraftProject(null);
    setSavedProjectSignature(null);
    setSelectedClipId(fresh.clips[0].id);
    setPlayheadSec(0);
    setPlaying(false);
    setMobileDrawerTab(null);
    setExportOpen(false);
    setExportError(null);
    loadedClipUrlRef.current = null;
    populateClipMediaAssets(fresh.id, fresh.clips[0]);
  }, [mediaId, media, populateClipMediaAssets]);

  // Measure video canvas stage container reliably
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !activeProject) return;
    const measure = () => {
      const style = window.getComputedStyle(el);
      const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      setStageSize({
        w: Math.max(0, el.clientWidth - padX),
        h: Math.max(0, el.clientHeight - padY),
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeProject?.id, mobileDrawerTab, desktopTab, cutSubMode, colorSubMode, isDesktop]);

  const commitProject = useCallback(
    (updater: VideoProjectState | ((prev: VideoProjectState) => VideoProjectState)) => {
      if (idleCommitTimerRef.current) {
        window.clearTimeout(idleCommitTimerRef.current);
        idleCommitTimerRef.current = null;
      }
      dragBaseProjectRef.current = null;
      latestDraftRef.current = null;
      setDraftProject(null);

      setHistory((h) => {
        if (!h.present) return h;
        const next =
          typeof updater === "function" ? updater(cloneProject(h.present)) : cloneProject(updater);
        if (JSON.stringify(next) === JSON.stringify(h.present)) return h;
        return {
          past: [...h.past.slice(-24), cloneProject(h.present)],
          present: next,
          future: [],
        };
      });
    },
    []
  );

  const updateDraftProject = useCallback((updater: (prev: VideoProjectState) => VideoProjectState) => {
    setHistory((h) => {
      if (!h.present) return h;
      if (!dragBaseProjectRef.current) {
        dragBaseProjectRef.current = cloneProject(h.present);
      }
      const base = latestDraftRef.current ?? dragBaseProjectRef.current;
      const next = updater(cloneProject(base));
      latestDraftRef.current = next;
      setDraftProject(next);
      return h;
    });
  }, []);

  const finalizeDraftProject = useCallback(() => {
    if (idleCommitTimerRef.current) {
      window.clearTimeout(idleCommitTimerRef.current);
      idleCommitTimerRef.current = null;
    }
    const base = dragBaseProjectRef.current;
    const finalDraft = latestDraftRef.current;
    dragBaseProjectRef.current = null;
    latestDraftRef.current = null;
    setDraftProject(null);

    if (!base || !finalDraft) return;
    if (JSON.stringify(base) === JSON.stringify(finalDraft)) return;
    setHistory((h) => ({
      past: [...h.past.slice(-24), base],
      present: cloneProject(finalDraft),
      future: [],
    }));
  }, []);

  const scheduleIdleCommit = useCallback(() => {
    if (idleCommitTimerRef.current) window.clearTimeout(idleCommitTimerRef.current);
    idleCommitTimerRef.current = window.setTimeout(finalizeDraftProject, 360);
  }, [finalizeDraftProject]);

  const handleUndo = () => {
    setDraftProject(null);
    dragBaseProjectRef.current = null;
    latestDraftRef.current = null;
    setHistory((h) => {
      if (h.past.length === 0 || !h.present) return h;
      const prev = h.past[h.past.length - 1];
      return {
        past: h.past.slice(0, -1),
        present: prev,
        future: [cloneProject(h.present), ...h.future],
      };
    });
  };

  const handleRedo = () => {
    setDraftProject(null);
    dragBaseProjectRef.current = null;
    latestDraftRef.current = null;
    setHistory((h) => {
      if (h.future.length === 0 || !h.present) return h;
      const next = h.future[0];
      return {
        past: [...h.past, cloneProject(h.present)],
        present: next,
        future: h.future.slice(1),
      };
    });
  };

  const totalDuration = activeProject ? Math.max(0.2, getProjectTotalDuration(activeProject)) : 3;
  const resolvedPos = useMemo(() => {
    if (!activeProject || activeProject.clips.length === 0) return null;
    return resolveTimelinePosition(activeProject.clips, playheadSec);
  }, [activeProject, playheadSec]);

  // Persistent single <video> source & seek synchronization
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !activeProject || !resolvedPos?.clip) return;

    const clip = resolvedPos.clip;
    vid.muted = activeProject.muteAudio || clip.muted;
    vid.volume = Math.max(0, Math.min(1, (activeProject.volume * clip.volume) / 10000));

    const needsSrcLoad =
      loadedClipUrlRef.current !== clip.dataUrl || vid.getAttribute("src") !== clip.dataUrl;

    if (needsSrcLoad) {
      loadedClipUrlRef.current = clip.dataUrl;
      vid.src = clip.dataUrl;
      const onLoaded = () => {
        vid.currentTime = resolvedPos.localVideoTime;
        vid.playbackRate = clip.speed;
        if (playing && !clip.reversed) {
          void vid.play().catch(() => {});
        }
      };
      vid.addEventListener("loadedmetadata", onLoaded, { once: true });
      return;
    }

    if (!playing) {
      if (!vid.paused) vid.pause();
      if (Math.abs(vid.currentTime - resolvedPos.localVideoTime) > 0.04) {
        vid.currentTime = resolvedPos.localVideoTime;
      }
    }
  }, [activeProject, resolvedPos, playing]);

  // Multi-clip forward & reverse playback loop
  useEffect(() => {
    const vid = videoRef.current;
    if (!playing || !vid || !activeProject || !resolvedPos?.clip) return;

    const clip = resolvedPos.clip;
    let rafId = 0;
    let cancelled = false;
    let lastTs = performance.now();
    let lastReverseSeek = 0;

    if (clip.reversed) {
      if (!vid.paused) vid.pause();
      const stepReverse = (now: number) => {
        if (cancelled) return;
        const dt = Math.min(0.1, (now - lastTs) / 1000);
        lastTs = now;
        const nextGlobal = playheadRef.current + dt;
        const clipEndGlobal = resolvedPos.clipStartGlobal + resolvedPos.clipEffectiveDur;

        if (nextGlobal >= clipEndGlobal) {
          if (resolvedPos.clipIndex + 1 < activeProject.clips.length) {
            setPlayheadSec(clipEndGlobal + 0.01);
          } else {
            setPlayheadSec(totalDuration);
            setPlaying(false);
          }
          return;
        }

        setPlayheadSec(nextGlobal);
        if (now - lastReverseSeek > 40) {
          lastReverseSeek = now;
          const localEff = Math.max(0, nextGlobal - resolvedPos.clipStartGlobal);
          const targetT = Math.max(clip.startTime, clip.endTime - localEff * clip.speed);
          vid.currentTime = targetT;
        }
        rafId = requestAnimationFrame(stepReverse);
      };
      rafId = requestAnimationFrame(stepReverse);
    } else {
      vid.playbackRate = clip.speed;
      if (vid.readyState >= 1) {
        if (Math.abs(vid.currentTime - resolvedPos.localVideoTime) > 0.15) {
          vid.currentTime = resolvedPos.localVideoTime;
        }
        void vid.play().catch(() => {});
      }

      const stepForward = () => {
        if (cancelled) return;
        const currentGlobal =
          resolvedPos.clipStartGlobal + Math.max(0, (vid.currentTime - clip.startTime) / clip.speed);

        if (vid.currentTime >= clip.endTime - 0.04 || vid.ended) {
          vid.pause();
          const clipEndGlobal = resolvedPos.clipStartGlobal + resolvedPos.clipEffectiveDur;
          if (resolvedPos.clipIndex + 1 < activeProject.clips.length) {
            setPlayheadSec(clipEndGlobal + 0.01);
          } else {
            setPlayheadSec(totalDuration);
            setPlaying(false);
          }
          return;
        }

        setPlayheadSec(Math.min(totalDuration, currentGlobal));
        rafId = requestAnimationFrame(stepForward);
      };
      rafId = requestAnimationFrame(stepForward);
    }

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, resolvedPos?.clipIndex, resolvedPos?.clip.id, resolvedPos?.clip.reversed, resolvedPos?.clip.speed]);

  const handleOpenSavedProject = (proj: VideoProjectState) => {
    const firstClip = proj.clips[0];
    if (!firstClip) return;
    pendingLoadedProjectRef.current = cloneProject(proj);
    onMediaChange({
      id: firstClip.id,
      name: proj.projectName,
      mimeType: firstClip.mimeType,
      sizeBytes: firstClip.sizeBytes,
      dataUrl: firstClip.dataUrl,
      width: firstClip.naturalWidth,
      height: firstClip.naturalHeight,
      durationSec: firstClip.sourceDuration,
      kind: "video",
    });
  };

  const handleDeleteSavedProject = async (id: string) => {
    await deleteVideoProjectDraft(id);
    refreshSavedProjects();
  };

  // Entry Screen when no active video is loaded
  if (!media || media.kind !== "video" || !activeProject) {
    return (
      <div className="flex-1 flex flex-col overflow-y-auto studio-dot-grid">
        <MediaDropPrompt
          mode="video"
          title="Studio Video — Timeline & Potong Klip"
          description="Edit video langsung di timeline: potong & pisah klip di filmstrip, potong area gambar, atur kecepatan, putar balik, filter warna, dan simpan proyek."
          onMediaLoaded={onMediaChange}
        />

        {savedProjects.length > 0 && (
          <section className="w-full max-w-2xl mx-auto px-6 pb-8 space-y-3">
            <div className="flex items-center justify-between text-xs text-[#8E939E]">
              <span className="font-medium text-[#F2F0EB]">Proyek Video Tersimpan</span>
              <span className="font-mono-tabular">{savedProjects.length} proyek</span>
            </div>
            <div className="space-y-2">
              {savedProjects.map((proj) => {
                const dur = getProjectTotalDuration(proj);
                return (
                  <div
                    key={proj.id}
                    className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#181A1E] border border-[#2A2E35]"
                  >
                    <button
                      type="button"
                      onClick={() => handleOpenSavedProject(proj)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      <div className="w-12 h-12 rounded-lg overflow-hidden bg-[#111214] border border-[#2A2E35] shrink-0 flex items-center justify-center">
                        {proj.coverDataUrl ? (
                          <img
                            src={proj.coverDataUrl}
                            alt={proj.projectName}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <FolderOpen className="w-4 h-4 text-[#E85D2A]" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#F2F0EB] truncate">
                          {proj.projectName}
                        </div>
                        <div className="text-xs text-[#8E939E] font-mono-tabular truncate">
                          {proj.clips.length} klip · {formatTimecode(dur)}
                        </div>
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleOpenSavedProject(proj)}
                        className="min-h-[38px] px-3 rounded-lg bg-[#E85D2A]/15 border border-[#E85D2A]/50 text-xs font-semibold text-[#F2F0EB] hover:bg-[#E85D2A]/25"
                      >
                        Buka
                      </button>
                      <button
                        type="button"
                        aria-label={`Hapus proyek ${proj.projectName}`}
                        onClick={() => void handleDeleteSavedProject(proj.id)}
                        className="w-9 h-9 rounded-lg border border-[#2A2E35] text-[#8E939E] hover:text-[#DC3E3E] flex items-center justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    );
  }

  const selectedClip =
    activeProject.clips.find((c) => c.id === selectedClipId) ||
    resolvedPos?.clip ||
    activeProject.clips[0];
  const activeClip = resolvedPos?.clip || selectedClip;

  const activeToolMode: VideoTabId | null = isDesktop ? desktopTab : mobileDrawerTab;
  const isCroppingCanvas = activeToolMode === "cut" && cutSubMode === "crop";

  const swapped = activeProject.rotation === 90 || activeProject.rotation === 270;
  const rotW = swapped ? activeClip.naturalHeight || 720 : activeClip.naturalWidth || 1280;
  const rotH = swapped ? activeClip.naturalWidth || 1280 : activeClip.naturalHeight || 720;

  const cr = activeProject.cropRect;
  const viewX = isCroppingCanvas ? 0 : cr.x;
  const viewY = isCroppingCanvas ? 0 : cr.y;
  const viewW = isCroppingCanvas ? 1 : Math.max(0.08, cr.width);
  const viewH = isCroppingCanvas ? 1 : Math.max(0.08, cr.height);

  const displayRatio = isCroppingCanvas
    ? rotW / Math.max(1, rotH)
    : (viewW * rotW) / Math.max(1, viewH * rotH);

  let fittedBoxStyle: React.CSSProperties;
  if (stageSize.w > 20 && stageSize.h > 20 && displayRatio > 0) {
    const fitW = Math.min(stageSize.w, stageSize.h * displayRatio);
    const fitH = fitW / displayRatio;
    fittedBoxStyle = {
      width: `${Math.max(48, Math.floor(fitW))}px`,
      height: `${Math.max(48, Math.floor(fitH))}px`,
    };
  } else {
    const fallbackW = Math.min(280, Math.round(220 * displayRatio));
    fittedBoxStyle = {
      width: `${Math.max(80, fallbackW)}px`,
      height: `${Math.max(80, Math.round(fallbackW / Math.max(0.2, displayRatio)))}px`,
    };
  }

  const cssFilter = buildVideoCssFilter({
    filter: activeProject.filter,
    brightness: activeProject.brightness,
    contrast: activeProject.contrast,
    saturation: activeProject.saturation,
    warmth: activeProject.warmth,
  });

  const togglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (playheadSec >= totalDuration - 0.05) {
      setPlayheadSec(0);
    }
    setPlaying(true);
  };

  const handleAppendClipFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setAddingClip(true);
    try {
      const converted = await Promise.all(Array.from(files).map((f) => fileToWorkspaceMedia(f)));
      const videoItems = converted.filter((m) => m.kind === "video");
      if (videoItems.length === 0) return;

      const newClips = videoItems.map(createInitialClipFromMedia);
      commitProject((prev) => ({
        ...prev,
        clips: [...prev.clips, ...newClips],
      }));
      setSelectedClipId(newClips[0].id);
      newClips.forEach((nc) => populateClipMediaAssets(activeProject.id, nc));
    } finally {
      setAddingClip(false);
    }
  };

  const handleAppendSampleClip = async () => {
    setAddingClip(true);
    try {
      const sample = await generateSampleVideoMedia();
      const nc = createInitialClipFromMedia(sample);
      commitProject((prev) => ({
        ...prev,
        clips: [...prev.clips, nc],
      }));
      setSelectedClipId(nc.id);
      populateClipMediaAssets(activeProject.id, nc);
    } finally {
      setAddingClip(false);
    }
  };

  const handleSplitSelectedClipAtPlayhead = () => {
    if (!resolvedPos) return;
    const clip = resolvedPos.clip;
    const splitRaw = resolvedPos.localVideoTime;
    if (splitRaw <= clip.startTime + 0.25 || splitRaw >= clip.endTime - 0.25) return;

    const splitPoint = Number(splitRaw.toFixed(2));
    const firstPart: VideoTimelineClip = {
      ...clip,
      endTime: splitPoint,
    };
    const secondPart: VideoTimelineClip = {
      ...clip,
      id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      startTime: splitPoint,
      endTime: clip.endTime,
      thumbnails: clip.thumbnails ? [...clip.thumbnails] : undefined,
    };

    commitProject((prev) => {
      const nextClips: VideoTimelineClip[] = [];
      for (const c of prev.clips) {
        if (c.id === clip.id) {
          if (c.reversed) {
            nextClips.push(secondPart, firstPart);
          } else {
            nextClips.push(firstPart, secondPart);
          }
        } else {
          nextClips.push(c);
        }
      }
      return { ...prev, clips: nextClips };
    });
    setSelectedClipId(secondPart.id);
  };

  const handleTrimClipDraft = (clipId: string, nextStart: number, nextEnd: number) => {
    updateDraftProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) =>
        c.id === clipId ? { ...c, startTime: nextStart, endTime: nextEnd } : c
      ),
    }));
  };

  const handleCaptureCurrentFrameAsCover = async () => {
    if (!resolvedPos) return;
    try {
      const coverUrl = await captureVideoFrameAtTime(
        resolvedPos.clip.dataUrl,
        resolvedPos.localVideoTime,
        {
          filterCss: cssFilter,
          rotation: activeProject.rotation,
          flipH: activeProject.flipH,
        }
      );
      commitProject((prev) => ({ ...prev, coverDataUrl: coverUrl }));
    } catch {
      // ignore cover capture errors
    }
  };

  const handleSelectAspect = (aspect: VideoProjectState["aspect"]) => {
    const nextCrop = computeCenteredAspectCrop(aspect, rotW, rotH);
    commitProject((prev) => ({
      ...prev,
      aspect,
      cropRect: nextCrop,
    }));
  };

  const handleRotate90 = () => {
    commitProject((prev) => {
      const r = prev.cropRect;
      const rotatedRect: PhotoCropRect = {
        x: Math.max(0, Math.min(1 - r.height, 1 - (r.y + r.height))),
        y: Math.max(0, Math.min(1 - r.width, r.x)),
        width: r.height,
        height: r.width,
      };
      return {
        ...prev,
        rotation: ((prev.rotation + 90) % 360) as 0 | 90 | 180 | 270,
        cropRect: rotatedRect,
      };
    });
  };

  const handleExport = async () => {
    setPlaying(false);
    setExporting(true);
    setExportProgress(5);
    setExportError(null);

    const queueId = `vid-${Date.now()}`;
    const formatUpper = targetFormat.toUpperCase();

    upsertQueueTask({
      id: queueId,
      toolId: "video-studio",
      toolName: "Studio Video",
      title: `${activeProject.projectName} → ${formatUpper}`,
      stageLabel: `Merender timeline (${formatUpper})...`,
      progressPct: 5,
      status: "running",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    const activePresetSpec = VIDEO_QUALITY_PRESETS[qualityPreset];
    const activeBitrateMbps =
      targetFps === 60 ? activePresetSpec.bitrate60Mbps : activePresetSpec.bitrate30Mbps;

    try {
      const res = await exportEditedVideo({
        srcDataUrl: activeProject.clips[0].dataUrl,
        edit: {
          startTime: activeProject.clips[0].startTime,
          endTime: activeProject.clips[0].endTime,
          speed: activeProject.clips[0].speed,
          clips: activeProject.clips,
          aspect: activeProject.aspect,
          cropRect: activeProject.cropRect,
          rotation: activeProject.rotation,
          flipH: activeProject.flipH,
          filter: activeProject.filter,
          brightness: activeProject.brightness,
          contrast: activeProject.contrast,
          saturation: activeProject.saturation,
          warmth: activeProject.warmth,
          overlayText: activeProject.overlayText,
          textPosition: activeProject.textPosition,
          muteAudio: activeProject.muteAudio,
          volume: activeProject.volume,
          targetFormat,
          qualityPreset,
          fps: targetFps,
          qualityBitrateMbps: activeBitrateMbps,
          maxWidth: activePresetSpec.maxLongEdge,
        },
        onProgress: (pct) => {
          setExportProgress(pct);
          upsertQueueTask({
            id: queueId,
            toolId: "video-studio",
            toolName: "Studio Video",
            title: `${activeProject.projectName} → ${formatUpper}`,
            stageLabel:
              pct < 12
                ? "Menyiapkan audio & frame..."
                : pct >= 78 && targetFormat === "mp4"
                  ? "Menyusun MP4 final..."
                  : `Merender frame ${targetFps} FPS (${formatUpper})...`,
            progressPct: pct,
            status: "running",
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });
        },
      });

      const base = activeProject.projectName.trim() || "atelier_video";
      const fileName = `${base}_studio.${res.ext}`;
      const outcome = await triggerFileDownload(res.dataUrl, fileName);

      upsertQueueTask({
        id: queueId,
        toolId: "video-studio",
        toolName: "Studio Video",
        title: fileName,
        stageLabel: outcome.ok ? `Tersimpan ke ${outcome.destinationLabel}` : "Selesai dirender",
        progressPct: 100,
        status: "done",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });

      onExportComplete({
        id: `job-${Date.now()}`,
        toolId: "video-studio",
        toolName: "Studio Video",
        fileName,
        mimeType: res.mimeType,
        originalBytes: activeProject.clips.reduce((s, c) => s + c.sizeBytes, 0),
        outputBytes: res.blob.size,
        dataUrl: res.blob.size <= 3_500_000 ? res.dataUrl : "",
        createdAt: Date.now(),
      });
      setSavedProjectSignature(JSON.stringify(activeProject));
      setExportOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Ekspor video gagal.";
      setExportError(msg);
      upsertQueueTask({
        id: queueId,
        toolId: "video-studio",
        toolName: "Studio Video",
        title: `${activeProject.projectName} → ${formatUpper}`,
        stageLabel: "Render gagal",
        progressPct: exportProgress,
        status: "error",
        errorMessage: msg,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    } finally {
      setExporting(false);
    }
  };

  const canSplitAtPlayhead =
    Boolean(resolvedPos) &&
    resolvedPos!.localVideoTime > resolvedPos!.clip.startTime + 0.25 &&
    resolvedPos!.localVideoTime < resolvedPos!.clip.endTime - 0.25;

  const activeAdjustCtrl =
    ADJUST_CONTROLS.find((c) => c.key === selectedAdjustKey) || ADJUST_CONTROLS[0];

  const handleOpenTab = (tab: VideoTabId) => {
    if (isDesktop) {
      setDesktopTab(tab);
    } else {
      setMobileDrawerTab((prev) => (prev === tab ? null : tab));
    }
  };

  const renderPanelBody = (tab: VideoTabId) => {
    switch (tab) {
      case "clips":
        return (
          <div className="space-y-2.5">
            <input
              ref={addClipInputRef}
              type="file"
              accept="video/*"
              multiple
              className="hidden"
              onChange={(e) => {
                void handleAppendClipFiles(e.target.files);
                e.target.value = "";
              }}
            />

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={addingClip}
                onClick={() => addClipInputRef.current?.click()}
                className="min-h-[38px] px-3 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                {addingClip ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                Tambah Video
              </button>
              <button
                type="button"
                disabled={addingClip}
                onClick={() => void handleAppendSampleClip()}
                className="min-h-[38px] px-3 rounded-lg border border-[#2A2E35] bg-[#111214] hover:border-[#3D434E] text-[#F2F0EB] text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                {addingClip ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                Contoh Klip
              </button>
            </div>

            <div className="flex items-center gap-2 overflow-x-auto pb-0.5 lg:flex-col lg:items-stretch">
              {activeProject.clips.map((clip, idx) => {
                const selected = clip.id === selectedClip.id;
                const eff = getClipEffectiveDuration(clip);
                return (
                  <div
                    key={clip.id}
                    onClick={() => setSelectedClipId(clip.id)}
                    className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border cursor-pointer shrink-0 min-w-[200px] lg:min-w-0 ${
                      selected
                        ? "border-[#E85D2A] bg-[#E85D2A]/15"
                        : "border-[#2A2E35] bg-[#111214]"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#F2F0EB] truncate">
                        Klip #{idx + 1} · {clip.name}
                      </div>
                      <div className="text-[11px] font-mono-tabular text-[#8E939E]">
                        {eff.toFixed(1)}d · {clip.speed}x{clip.reversed ? " · Balik" : ""}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        disabled={idx === 0}
                        aria-label="Geser klip ke kiri"
                        onClick={() =>
                          commitProject((prev) => {
                            const next = [...prev.clips];
                            [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                            return { ...prev, clips: next };
                          })
                        }
                        className="w-7 h-7 rounded border border-[#2A2E35] bg-[#181A1E] text-[#F2F0EB] disabled:opacity-30 flex items-center justify-center"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === activeProject.clips.length - 1}
                        aria-label="Geser klip ke kanan"
                        onClick={() =>
                          commitProject((prev) => {
                            const next = [...prev.clips];
                            [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
                            return { ...prev, clips: next };
                          })
                        }
                        className="w-7 h-7 rounded border border-[#2A2E35] bg-[#181A1E] text-[#F2F0EB] disabled:opacity-30 flex items-center justify-center"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Duplikat klip"
                        onClick={() =>
                          commitProject((prev) => ({
                            ...prev,
                            clips: [
                              ...prev.clips.slice(0, idx + 1),
                              {
                                ...clip,
                                id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                              },
                              ...prev.clips.slice(idx + 1),
                            ],
                          }))
                        }
                        className="w-7 h-7 rounded border border-[#2A2E35] bg-[#181A1E] text-[#8E939E] hover:text-[#F2F0EB] flex items-center justify-center"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                      {activeProject.clips.length > 1 && (
                        <button
                          type="button"
                          aria-label="Hapus klip"
                          onClick={() => {
                            const remaining = activeProject.clips.filter((c) => c.id !== clip.id);
                            commitProject((prev) => ({ ...prev, clips: remaining }));
                            if (selected && remaining[0]) setSelectedClipId(remaining[0].id);
                          }}
                          className="w-7 h-7 rounded border border-[#2A2E35] bg-[#181A1E] text-[#8E939E] hover:text-[#DC3E3E] flex items-center justify-center"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );

      case "cut":
        return (
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#111214] border border-[#2A2E35]">
              <button
                type="button"
                onClick={() => setCutSubMode("trim")}
                className={`min-h-[32px] rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                  cutSubMode === "trim"
                    ? "bg-[#202328] text-[#F2F0EB]"
                    : "text-[#8E939E] hover:text-[#F2F0EB]"
                }`}
              >
                <Scissors className="w-3.5 h-3.5 text-[#E85D2A]" />
                Durasi &amp; Pisah
              </button>
              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  setCutSubMode("crop");
                }}
                className={`min-h-[32px] rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                  cutSubMode === "crop"
                    ? "bg-[#202328] text-[#F2F0EB]"
                    : "text-[#8E939E] hover:text-[#F2F0EB]"
                }`}
              >
                <Crop className="w-3.5 h-3.5 text-[#E85D2A]" />
                Area &amp; Rasio
              </button>
            </div>

            {cutSubMode === "trim" ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!canSplitAtPlayhead}
                    onClick={handleSplitSelectedClipAtPlayhead}
                    className="flex-1 min-h-[36px] px-2.5 rounded-lg border border-[#E85D2A]/60 bg-[#E85D2A]/15 hover:bg-[#E85D2A]/25 disabled:opacity-40 text-xs font-semibold text-[#F2F0EB] flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <SplitSquareHorizontal className="w-3.5 h-3.5 text-[#E85D2A]" />
                    Pisah di Playhead
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!resolvedPos) return;
                      const t = Number(
                        Math.max(0, Math.min(resolvedPos.clip.endTime - 0.3, resolvedPos.localVideoTime)).toFixed(2)
                      );
                      commitProject((prev) => ({
                        ...prev,
                        clips: prev.clips.map((c) =>
                          c.id === resolvedPos.clip.id ? { ...c, startTime: t } : c
                        ),
                      }));
                    }}
                    className="min-h-[36px] px-2.5 rounded-lg border border-[#2A2E35] bg-[#111214] text-[11px] text-[#F2F0EB] whitespace-nowrap"
                  >
                    Pangkas Kiri
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!resolvedPos) return;
                      const t = Number(
                        Math.min(
                          resolvedPos.clip.sourceDuration,
                          Math.max(resolvedPos.clip.startTime + 0.3, resolvedPos.localVideoTime)
                        ).toFixed(2)
                      );
                      commitProject((prev) => ({
                        ...prev,
                        clips: prev.clips.map((c) =>
                          c.id === resolvedPos.clip.id ? { ...c, endTime: t } : c
                        ),
                      }));
                    }}
                    className="min-h-[36px] px-2.5 rounded-lg border border-[#2A2E35] bg-[#111214] text-[11px] text-[#F2F0EB] whitespace-nowrap"
                  >
                    Pangkas Kanan
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex justify-between text-[11px] text-[#8E939E]">
                      <span>Mulai Klip</span>
                      <span className="font-mono-tabular text-[#F2F0EB]">
                        {selectedClip.startTime.toFixed(1)}d
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0, Number((selectedClip.endTime - 0.3).toFixed(2)))}
                      step={0.1}
                      value={selectedClip.startTime}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        handleTrimClipDraft(selectedClip.id, val, selectedClip.endTime);
                        scheduleIdleCommit();
                      }}
                      onPointerUp={finalizeDraftProject}
                      onTouchEnd={finalizeDraftProject}
                      className="w-full accent-[#E85D2A] h-6"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] text-[#8E939E]">
                      <span>Selesai Klip</span>
                      <span className="font-mono-tabular text-[#F2F0EB]">
                        {selectedClip.endTime.toFixed(1)}d
                      </span>
                    </div>
                    <input
                      type="range"
                      min={Number((selectedClip.startTime + 0.3).toFixed(2))}
                      max={selectedClip.sourceDuration}
                      step={0.1}
                      value={selectedClip.endTime}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        handleTrimClipDraft(selectedClip.id, selectedClip.startTime, val);
                        scheduleIdleCommit();
                      }}
                      onPointerUp={finalizeDraftProject}
                      onTouchEnd={finalizeDraftProject}
                      className="w-full accent-[#E85D2A] h-6"
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-5 gap-1">
                  {CROP_ASPECTS.map((asp) => (
                    <button
                      key={asp.id}
                      type="button"
                      onClick={() => handleSelectAspect(asp.id)}
                      className={`min-h-[34px] rounded-md border text-[11px] font-mono-tabular whitespace-nowrap ${
                        activeProject.aspect === asp.id
                          ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                          : "border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
                      }`}
                    >
                      {asp.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={handleRotate90}
                    className="min-h-[36px] px-2 rounded-md border border-[#2A2E35] bg-[#111214] text-[11px] text-[#F2F0EB] flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <RotateCw className="w-3.5 h-3.5 text-[#E85D2A]" />
                    Putar 90°
                  </button>
                  <button
                    type="button"
                    onClick={() => commitProject((p) => ({ ...p, flipH: !p.flipH }))}
                    className={`min-h-[36px] px-2 rounded-md border text-[11px] flex items-center justify-center gap-1.5 whitespace-nowrap ${
                      activeProject.flipH
                        ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                        : "border-[#2A2E35] bg-[#111214] text-[#8E939E]"
                    }`}
                  >
                    <FlipHorizontal className="w-3.5 h-3.5" />
                    Flip
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      commitProject((p) => ({
                        ...p,
                        aspect: "original",
                        rotation: 0,
                        flipH: false,
                        cropRect: { x: 0, y: 0, width: 1, height: 1 },
                      }))
                    }
                    className="min-h-[36px] px-2 rounded-md border border-[#2A2E35] bg-[#111214] text-[11px] text-[#8E939E] hover:text-[#F2F0EB] flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setCutSubMode("trim");
                    if (!isDesktop) setMobileDrawerTab(null);
                    if (playheadSec >= totalDuration - 0.05) {
                      setPlayheadSec(0);
                    }
                    setPlaying(true);
                  }}
                  className="w-full min-h-[38px] rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] font-semibold text-xs flex items-center justify-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5" />
                  Terapkan Crop &amp; Putar Video
                </button>
              </div>
            )}
          </div>
        );

      case "speed":
        return (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-[#8E939E]">Kecepatan Klip Terpilih</span>
              <span className="font-mono-tabular text-xs font-semibold text-[#E85D2A]">
                {selectedClip.speed}x
              </span>
            </div>

            <div className="grid grid-cols-6 gap-1">
              {[0.25, 0.5, 1, 1.5, 2, 3].map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() =>
                    commitProject((prev) => ({
                      ...prev,
                      clips: prev.clips.map((c) =>
                        c.id === selectedClip.id ? { ...c, speed: sp } : c
                      ),
                    }))
                  }
                  className={`min-h-[36px] rounded-md border font-mono-tabular text-[11px] ${
                    selectedClip.speed === sp
                      ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                      : "border-[#2A2E35] bg-[#111214] text-[#8E939E]"
                  }`}
                >
                  {sp}x
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() =>
                commitProject((prev) => ({
                  ...prev,
                  clips: prev.clips.map((c) =>
                    c.id === selectedClip.id ? { ...c, reversed: !c.reversed } : c
                  ),
                }))
              }
              className={`w-full min-h-[40px] px-3 rounded-lg border text-xs font-semibold flex items-center justify-between transition-colors ${
                selectedClip.reversed
                  ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                  : "border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
              }`}
            >
              <span className="flex items-center gap-2">
                <ArrowLeftRight className="w-4 h-4 text-[#E85D2A]" />
                Balik Video (Putar Mundur)
              </span>
              <span className="font-mono-tabular text-[11px]">
                {selectedClip.reversed ? "Aktif" : "Mati"}
              </span>
            </button>
          </div>
        );

      case "color":
        return (
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#111214] border border-[#2A2E35]">
              <button
                type="button"
                onClick={() => setColorSubMode("filter")}
                className={`min-h-[32px] rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                  colorSubMode === "filter"
                    ? "bg-[#202328] text-[#F2F0EB]"
                    : "text-[#8E939E] hover:text-[#F2F0EB]"
                }`}
              >
                <Aperture className="w-3.5 h-3.5 text-[#E85D2A]" />
                Filter Warna
              </button>
              <button
                type="button"
                onClick={() => setColorSubMode("adjust")}
                className={`min-h-[32px] rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                  colorSubMode === "adjust"
                    ? "bg-[#202328] text-[#F2F0EB]"
                    : "text-[#8E939E] hover:text-[#F2F0EB]"
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#E85D2A]" />
                Pencahayaan
              </button>
            </div>

            {colorSubMode === "filter" ? (
              <div className="flex items-center gap-2 overflow-x-auto pb-1 lg:grid lg:grid-cols-3 lg:overflow-visible">
                {FILTER_PRESETS.map((fp) => {
                  const selected = activeProject.filter === fp.id;
                  return (
                    <button
                      key={fp.id}
                      type="button"
                      onClick={() => commitProject((p) => ({ ...p, filter: fp.id }))}
                      className={`w-[70px] lg:w-full rounded-lg overflow-hidden border-2 shrink-0 bg-[#111214] transition-colors ${
                        selected ? "border-[#E85D2A]" : "border-[#2A2E35] hover:border-[#3E444F]"
                      }`}
                    >
                      <div className="h-10 w-full" style={{ background: fp.previewBg }} />
                      <div
                        className={`py-1 px-1 text-[11px] font-medium truncate text-center ${
                          selected ? "text-[#E85D2A]" : "text-[#F2F0EB]"
                        }`}
                      >
                        {fp.label}
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="lg:hidden space-y-2">
                  <div className="grid grid-cols-4 gap-1">
                    {ADJUST_CONTROLS.map((ctrl) => {
                      const active = ctrl.key === selectedAdjustKey;
                      const modified = activeProject[ctrl.key] !== 0;
                      return (
                        <button
                          key={ctrl.key}
                          type="button"
                          onClick={() => setSelectedAdjustKey(ctrl.key)}
                          className={`min-h-[34px] px-1 rounded-md border text-[11px] font-medium truncate flex items-center justify-center gap-1 ${
                            active
                              ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                              : "border-[#2A2E35] bg-[#111214] text-[#8E939E]"
                          }`}
                        >
                          {ctrl.label}
                          {modified && <span className="w-1.5 h-1.5 rounded-full bg-[#E85D2A]" />}
                        </button>
                      );
                    })}
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#F2F0EB] font-medium">{activeAdjustCtrl.label}</span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tabular text-[#E85D2A] font-semibold">
                          {activeProject[activeAdjustCtrl.key]}
                        </span>
                        {activeProject[activeAdjustCtrl.key] !== 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              commitProject((p) => ({ ...p, [activeAdjustCtrl.key]: 0 }))
                            }
                            className="text-[11px] text-[#8E939E] hover:text-[#F2F0EB]"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                    </div>
                    <input
                      type="range"
                      min={activeAdjustCtrl.min}
                      max={activeAdjustCtrl.max}
                      value={activeProject[activeAdjustCtrl.key]}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        updateDraftProject((p) => ({ ...p, [activeAdjustCtrl.key]: val }));
                        scheduleIdleCommit();
                      }}
                      onPointerUp={finalizeDraftProject}
                      onTouchEnd={finalizeDraftProject}
                      className="w-full accent-[#E85D2A] h-6"
                    />
                  </div>
                </div>

                <div className="hidden lg:block space-y-2.5">
                  {ADJUST_CONTROLS.map((ctrl) => (
                    <div key={ctrl.key}>
                      <div className="flex justify-between text-xs">
                        <span className="text-[#8E939E]">{ctrl.label}</span>
                        <span className="font-mono-tabular text-[#F2F0EB]">
                          {activeProject[ctrl.key]}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={ctrl.min}
                        max={ctrl.max}
                        value={activeProject[ctrl.key]}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          updateDraftProject((p) => ({ ...p, [ctrl.key]: val }));
                          scheduleIdleCommit();
                        }}
                        onPointerUp={finalizeDraftProject}
                        className="w-full accent-[#E85D2A] h-6"
                      />
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      commitProject((p) => ({
                        ...p,
                        brightness: 0,
                        contrast: 0,
                        saturation: 0,
                        warmth: 0,
                      }))
                    }
                    className="w-full min-h-[34px] rounded-md border border-[#2A2E35] bg-[#111214] text-xs text-[#8E939E] hover:text-[#F2F0EB]"
                  >
                    Reset
                  </button>
                </div>
              </div>
            )}
          </div>
        );

      case "audio":
        return (
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => commitProject((p) => ({ ...p, muteAudio: !p.muteAudio }))}
              className={`w-full min-h-[38px] px-3 rounded-lg border text-xs font-medium flex items-center justify-between ${
                activeProject.muteAudio
                  ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                  : "border-[#2A2E35] bg-[#111214] text-[#F2F0EB]"
              }`}
            >
              <span className="flex items-center gap-2">
                {activeProject.muteAudio ? (
                  <VolumeX className="w-4 h-4 text-[#E85D2A]" />
                ) : (
                  <Volume2 className="w-4 h-4 text-[#E85D2A]" />
                )}
                Bisukan Audio Video
              </span>
              <span className="font-mono-tabular text-[11px]">
                {activeProject.muteAudio ? "Dibisukan" : "Aktif"}
              </span>
            </button>

            <div>
              <div className="flex justify-between text-xs">
                <span className="text-[#8E939E]">Volume Utama</span>
                <span className="font-mono-tabular text-[#F2F0EB]">{activeProject.volume}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                disabled={activeProject.muteAudio}
                value={activeProject.volume}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  updateDraftProject((p) => ({ ...p, volume: val }));
                  scheduleIdleCommit();
                }}
                onPointerUp={finalizeDraftProject}
                onTouchEnd={finalizeDraftProject}
                className="w-full accent-[#E85D2A] h-6 disabled:opacity-40"
              />
            </div>
          </div>
        );

      case "text":
        return (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={activeProject.overlayText}
                placeholder="Ketik teks keterangan pada video..."
                onChange={(e) => {
                  const val = e.target.value;
                  updateDraftProject((p) => ({ ...p, overlayText: val }));
                  scheduleIdleCommit();
                }}
                onBlur={finalizeDraftProject}
                className="flex-1 min-h-[38px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB] placeholder:text-[#8E939E] focus:outline-none focus:border-[#E85D2A]"
              />
              {activeProject.overlayText && (
                <button
                  type="button"
                  aria-label="Hapus teks"
                  onClick={() => commitProject((p) => ({ ...p, overlayText: "" }))}
                  className="w-9 h-9 rounded-lg border border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#DC3E3E] flex items-center justify-center shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: "top", label: "Atas" },
                  { id: "center", label: "Tengah" },
                  { id: "bottom", label: "Bawah" },
                ] as const
              ).map((pos) => (
                <button
                  key={pos.id}
                  type="button"
                  onClick={() => commitProject((p) => ({ ...p, textPosition: pos.id }))}
                  className={`min-h-[34px] rounded-md border text-[11px] font-medium ${
                    activeProject.textPosition === pos.id
                      ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                      : "border-[#2A2E35] bg-[#111214] text-[#8E939E]"
                  }`}
                >
                  {pos.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCaptureCurrentFrameAsCover()}
                className="flex-1 min-h-[34px] px-2.5 rounded-md border border-[#2A2E35] bg-[#111214] hover:border-[#E85D2A]/60 text-[11px] font-medium text-[#F2F0EB]"
              >
                Jadikan Frame Ini Sampul
              </button>
              {activeProject.coverDataUrl && (
                <button
                  type="button"
                  onClick={() =>
                    void triggerFileDownload(
                      activeProject.coverDataUrl!,
                      `${activeProject.projectName}_sampul.jpg`
                    )
                  }
                  className="min-h-[34px] px-2.5 rounded-md border border-[#2A2E35] bg-[#111214] text-[11px] font-medium text-[#E85D2A]"
                >
                  Unduh Sampul
                </button>
              )}
            </div>
          </div>
        );
    }
  };

  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;
  const activeMobileMeta = mobileDrawerTab
    ? VIDEO_TABS.find((t) => t.id === mobileDrawerTab)
    : null;

  return (
    <div className="h-[100dvh] lg:h-[calc(100dvh-3.5rem)] flex flex-col bg-[#111214] overflow-hidden">
      {/* Top Studio Header */}
      <header
        className="shrink-0 border-b border-[#2A2E35] bg-[#181A1E] px-2.5 sm:px-4"
        style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
      >
        <div className="h-[50px] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setPlaying(false);
              if (onBack) {
                onBack();
              } else {
                onMediaChange(null);
              }
            }}
            aria-label="Kembali"
            className="w-10 h-10 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] flex items-center justify-center text-[#F2F0EB] shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <div className="flex-1 flex items-center justify-center min-w-0 px-2">
            {editingTitle ? (
              <input
                type="text"
                autoFocus
                value={activeProject.projectName}
                onChange={(e) => {
                  const val = e.target.value;
                  updateDraftProject((p) => ({ ...p, projectName: val }));
                }}
                onBlur={() => {
                  finalizeDraftProject();
                  setEditingTitle(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    finalizeDraftProject();
                    setEditingTitle(false);
                  }
                }}
                className="w-full max-w-[220px] min-h-[34px] px-2.5 rounded-md bg-[#111214] border border-[#E85D2A] text-center text-xs sm:text-sm font-medium text-[#F2F0EB] focus:outline-none"
              />
            ) : (
              <button
                type="button"
                onClick={() => setEditingTitle(true)}
                className="flex items-center gap-1.5 max-w-[240px] px-2 py-1 rounded-md hover:bg-[#202328] text-xs sm:text-sm font-semibold text-[#F2F0EB] truncate"
              >
                <span className="truncate">{activeProject.projectName}</span>
                <Pencil className="w-3 h-3 text-[#8E939E] shrink-0" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setPlaying(false);
              setExportOpen(true);
            }}
            className="h-9 sm:h-10 px-3.5 sm:px-4 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] font-semibold text-xs sm:text-sm flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Ekspor
          </button>
        </div>
      </header>

      {/* Main Editor Workspace */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Left/Center: Large Video Stage + Transport + Compact Timeline */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          {/* Video Preview Stage (Maximized space) */}
          <div
            ref={stageRef}
            className="relative flex-1 min-h-[210px] flex items-center justify-center bg-[#0D0E10] studio-dot-grid p-2 sm:p-4 overflow-hidden select-none"
          >
            <div
              style={fittedBoxStyle}
              className="relative overflow-hidden rounded-lg border border-[#2A2E35] bg-black shadow-2xl"
            >
              {/* Single Persistent <video> Wrapper: Never Unmounts Across Crop <-> Playback */}
              <div
                style={{
                  position: "absolute",
                  width: `${100 / Math.max(0.08, viewW)}%`,
                  height: `${100 / Math.max(0.08, viewH)}%`,
                  left: `${-(viewX / Math.max(0.08, viewW)) * 100}%`,
                  top: `${-(viewY / Math.max(0.08, viewH)) * 100}%`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <video
                  ref={videoRef}
                  playsInline
                  onLoadedMetadata={(e) => {
                    const vid = e.currentTarget;
                    const vw = vid.videoWidth;
                    const vh = vid.videoHeight;
                    const vd = vid.duration;
                    if (!vw || !vh) return;
                    setHistory((h) => {
                      if (!h.present) return h;
                      const target = h.present.clips.find((c) => c.dataUrl === activeClip.dataUrl);
                      if (!target) return h;
                      const needSize = target.naturalWidth !== vw || target.naturalHeight !== vh;
                      const needDur =
                        Number.isFinite(vd) && vd > 0 && Math.abs(target.sourceDuration - vd) > 0.25;
                      if (!needSize && !needDur) return h;
                      return {
                        ...h,
                        present: {
                          ...h.present,
                          clips: h.present.clips.map((c) =>
                            c.dataUrl === activeClip.dataUrl
                              ? {
                                  ...c,
                                  naturalWidth: vw,
                                  naturalHeight: vh,
                                  sourceDuration: needDur ? Number(vd.toFixed(2)) : c.sourceDuration,
                                  endTime:
                                    needDur && Math.abs(c.endTime - c.sourceDuration) < 0.25
                                      ? Number(vd.toFixed(2))
                                      : c.endTime,
                                }
                              : c
                          ),
                        },
                      };
                    });
                  }}
                  onClick={() => {
                    if (!isCroppingCanvas) togglePlay();
                  }}
                  style={{
                    filter: cssFilter,
                    width: swapped ? `${(rotH / Math.max(1, rotW)) * 100}%` : "100%",
                    height: swapped ? `${(rotW / Math.max(1, rotH)) * 100}%` : "100%",
                    transform: `rotate(${activeProject.rotation}deg) scaleX(${
                      activeProject.flipH ? -1 : 1
                    })`,
                  }}
                  className="object-fill cursor-pointer shrink-0"
                />
              </div>

              {/* Interactive 3x3 Crop Overlay mounted over the exact same persistent video */}
              {isCroppingCanvas && (
                <PhotoCropOverlay
                  cropRect={activeProject.cropRect}
                  aspectCrop={activeProject.aspect === "original" ? "free" : activeProject.aspect}
                  onChange={(nextRect) => {
                    updateDraftProject((p) => ({ ...p, cropRect: nextRect }));
                  }}
                  onCommit={(nextRect) => {
                    latestDraftRef.current = {
                      ...(dragBaseProjectRef.current ?? activeProject),
                      cropRect: nextRect,
                    };
                    finalizeDraftProject();
                  }}
                />
              )}

              {/* Live Text Overlay Preview */}
              {activeProject.overlayText.trim() && (
                <div
                  className={`absolute left-3 right-3 text-center pointer-events-none z-10 ${
                    activeProject.textPosition === "top"
                      ? "top-3"
                      : activeProject.textPosition === "center"
                        ? "top-1/2 -translate-y-1/2"
                        : "bottom-3"
                  }`}
                >
                  <span className="inline-block px-3 py-1 rounded bg-[#111214]/75 text-[#F2F0EB] font-semibold text-xs sm:text-sm shadow">
                    {activeProject.overlayText}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Transport Bar */}
          <div className="shrink-0 h-10 px-3 sm:px-4 border-t border-[#2A2E35] bg-[#14161A] flex items-center justify-between gap-2">
            <div className="font-mono-tabular text-xs flex items-center gap-1 min-w-[90px]">
              <span className="text-[#E85D2A] font-semibold">{formatTimecode(playheadSec)}</span>
              <span className="text-[#8E939E]">/ {formatTimecode(totalDuration)}</span>
            </div>

            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? "Jeda video" : "Putar video"}
              className="w-9 h-8 rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-[#F2F0EB] flex items-center justify-center active:scale-95 transition-transform"
            >
              {playing ? <Pause className="w-4 h-4 text-[#E85D2A]" /> : <Play className="w-4 h-4" />}
            </button>

            <div className="flex items-center justify-end gap-1 min-w-[90px]">
              <button
                type="button"
                disabled={!canUndo}
                onClick={handleUndo}
                aria-label="Urungkan (Undo)"
                className="w-8 h-8 rounded-lg border border-[#2A2E35] bg-[#181A1E] text-[#F2F0EB] disabled:opacity-30 flex items-center justify-center"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!canRedo}
                onClick={handleRedo}
                aria-label="Ulangi (Redo)"
                className="w-8 h-8 rounded-lg border border-[#2A2E35] bg-[#181A1E] text-[#F2F0EB] disabled:opacity-30 flex items-center justify-center"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Compact Filmstrip Multi-Track Timeline */}
          <div className="shrink-0">
            <VideoTimelineTrack
              clips={activeProject.clips}
              selectedClipId={selectedClip.id}
              onSelectClip={(cid) => setSelectedClipId(cid)}
              playheadSec={playheadSec}
              totalDuration={totalDuration}
              onSeekGlobal={(sec) => {
                setPlaying(false);
                setPlayheadSec(sec);
              }}
              onTrimClipDraft={handleTrimClipDraft}
              onTrimClipCommit={finalizeDraftProject}
              coverDataUrl={activeProject.coverDataUrl}
              onCaptureCover={() => void handleCaptureCurrentFrameAsCover()}
              audioLabel={
                activeProject.muteAudio
                  ? "Audio Dibisukan"
                  : `Audio Video · Volume ${activeProject.volume}%`
              }
              audioMuted={activeProject.muteAudio}
              textLabel={
                activeProject.overlayText.trim()
                  ? `Teks · ${activeProject.overlayText.trim()}`
                  : ""
              }
              onJumpTab={(t) => handleOpenTab(t)}
            />
          </div>
        </div>

        {/* Tool Controls Deck: Collapsible Drawer on Mobile, Balanced 2x3 Rail on Desktop */}
        <aside
          className="shrink-0 w-full lg:w-[360px] border-t lg:border-t-0 lg:border-l border-[#2A2E35] bg-[#14161A] lg:bg-[#181A1E] flex flex-col lg:min-h-0"
          style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
        >
          {/* Desktop 2x3 Symmetric Tab Grid (6 menus, zero orphan slot) */}
          <div className="hidden lg:grid grid-cols-3 gap-1.5 p-2.5 border-b border-[#2A2E35] bg-[#111214] shrink-0">
            {VIDEO_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = desktopTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDesktopTab(tab.id)}
                  className={`min-h-[38px] px-2 rounded-md text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                    active
                      ? "bg-[#E85D2A]/15 border border-[#E85D2A]/60 text-[#F2F0EB]"
                      : "border border-transparent text-[#8E939E] hover:text-[#F2F0EB] hover:bg-[#181A1E]"
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 ${active ? "text-[#E85D2A]" : ""}`} />
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Desktop Active Control Body */}
          <div className="hidden lg:block lg:p-4 lg:flex-1 lg:overflow-y-auto">
            {renderPanelBody(desktopTab)}
          </div>

          {/* Mobile Collapsible Tool Drawer (Hidden by default so video stays large) */}
          {!isDesktop && mobileDrawerTab && activeMobileMeta && (
            <div className="lg:hidden px-3 py-2.5 border-b border-[#2A2E35] bg-[#14161A] space-y-2 max-h-[34vh] overflow-y-auto">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#F2F0EB] flex items-center gap-1.5">
                  <activeMobileMeta.icon className="w-3.5 h-3.5 text-[#E85D2A]" />
                  {activeMobileMeta.label}
                </span>
                <button
                  type="button"
                  onClick={() => setMobileDrawerTab(null)}
                  className="px-2.5 py-1 rounded-md bg-[#202328] border border-[#2A2E35] text-[11px] font-medium text-[#F2F0EB] flex items-center gap-1"
                >
                  <Check className="w-3 h-3 text-[#E85D2A]" />
                  Selesai
                </button>
              </div>
              {renderPanelBody(mobileDrawerTab)}
            </div>
          )}

          {/* Mobile 6-Menu Single-Row Bottom Bar (Fits 100% cleanly on 1 row) */}
          <nav
            aria-label="Alat edit video"
            className="lg:hidden grid grid-cols-6 items-center px-1.5 py-1 bg-[#111214]"
          >
            {VIDEO_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = mobileDrawerTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleOpenTab(tab.id)}
                  className={`min-h-[48px] px-0.5 rounded-lg flex flex-col items-center justify-center gap-0.5 transition-colors ${
                    active ? "text-[#E85D2A] bg-[#E85D2A]/10" : "text-[#8E939E] hover:text-[#F2F0EB]"
                  }`}
                >
                  <Icon className="w-[17px] h-[17px]" />
                  <span className="text-[10px] font-medium whitespace-nowrap truncate max-w-full">
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </nav>
        </aside>
      </div>

      {/* Export Options Modal */}
      {exportOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#111214]/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 touch-none overscroll-none"
          onClick={() => !exporting && setExportOpen(false)}
        >
          <div
            data-modal-scroll="true"
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto overscroll-contain touch-pan-y rounded-t-2xl sm:rounded-2xl border border-[#2A2E35] bg-[#181A1E] p-4 sm:p-5 space-y-4 shadow-2xl"
            style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))" }}
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-[#F2F0EB]">Ekspor Video</h3>
                <p className="text-xs text-[#8E939E] font-mono-tabular">
                  {activeProject.clips.length} klip · {formatTimecode(totalDuration)} ·{" "}
                  {formatBytes(activeProject.clips.reduce((s, c) => s + c.sizeBytes, 0))}
                </p>
              </div>
              <button
                type="button"
                disabled={exporting}
                onClick={() => setExportOpen(false)}
                aria-label="Tutup dialog ekspor"
                className="w-10 h-10 rounded-lg border border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-medium text-[#8E939E]">Format Berkas</div>
              <div className="grid grid-cols-4 gap-1.5">
                {EXPORT_FORMATS.map((fmt) => (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() => setTargetFormat(fmt.id)}
                    className={`min-h-[44px] px-1.5 py-1.5 rounded-lg border text-center transition-colors ${
                      targetFormat === fmt.id
                        ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                        : "border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
                    }`}
                  >
                    <div className="text-xs font-semibold">{fmt.label}</div>
                    <div className="text-[10px] opacity-80">{fmt.note}</div>
                  </button>
                ))}
              </div>
            </div>

            {(targetFormat === "mp4" || targetFormat === "webm") && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#8E939E]">Kualitas Video</span>
                    <span className="font-mono-tabular text-[11px] text-[#E85D2A]">
                      {VIDEO_QUALITY_PRESETS[qualityPreset].badge}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {(["hemat", "seimbang", "tinggi", "ultra"] as VideoQualityPreset[]).map(
                      (presetId) => {
                        const spec = VIDEO_QUALITY_PRESETS[presetId];
                        const active = qualityPreset === presetId;
                        const mbps =
                          targetFps === 60 ? spec.bitrate60Mbps : spec.bitrate30Mbps;
                        return (
                          <button
                            key={presetId}
                            type="button"
                            disabled={exporting}
                            onClick={() => setQualityPreset(presetId)}
                            className={`min-h-[48px] px-2 py-1.5 rounded-lg border text-center transition-colors ${
                              active
                                ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                                : "border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
                            }`}
                          >
                            <div className="text-xs font-semibold whitespace-nowrap">
                              {spec.label}
                            </div>
                            <div className="text-[10px] font-mono-tabular opacity-85 whitespace-nowrap">
                              {presetId === "hemat"
                                ? "720p"
                                : presetId === "ultra"
                                  ? "Asli/4K"
                                  : "1080p"}{" "}
                              · {mbps}M
                            </div>
                          </button>
                        );
                      }
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-[#8E939E]">Frame Rate (FPS)</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {([30, 60] as VideoExportFps[]).map((fpsVal) => {
                      const active = targetFps === fpsVal;
                      return (
                        <button
                          key={fpsVal}
                          type="button"
                          disabled={exporting}
                          onClick={() => setTargetFps(fpsVal)}
                          className={`min-h-[44px] px-3 rounded-lg border flex items-center justify-between text-xs transition-colors ${
                            active
                              ? "border-[#E85D2A] bg-[#E85D2A]/15 text-[#F2F0EB]"
                              : "border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
                          }`}
                        >
                          <span className="font-semibold font-mono-tabular">{fpsVal} FPS</span>
                          <span className="text-[11px] opacity-80">
                            {fpsVal === 30 ? "Standar" : "Ekstra Halus"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="text-[11px] font-mono-tabular text-[#8E939E] flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span>
                    Target:{" "}
                    {targetFps === 60
                      ? VIDEO_QUALITY_PRESETS[qualityPreset].bitrate60Mbps
                      : VIDEO_QUALITY_PRESETS[qualityPreset].bitrate30Mbps}{" "}
                    Mbps
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{targetFps} FPS konstan</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {activeProject.muteAudio || activeProject.volume <= 0
                      ? "Audio dibisukan"
                      : `Audio ${activeProject.volume}%`}
                  </span>
                </div>
              </div>
            )}

            {targetFormat === "gif" && (
              <div className="text-[11px] text-[#8E939E]">
                GIF animasi hingga 8 detik pertama · 10 FPS · Maks 480px.
              </div>
            )}

            {targetFormat === "wav" && (
              <div className="text-[11px] text-[#8E939E]">
                Ekstraksi audio stereo 48 kHz mengikuti urutan dan pemotongan klip timeline.
              </div>
            )}

            {exportError && (
              <div className="p-2.5 rounded-lg bg-[#DC3E3E]/15 border border-[#DC3E3E]/40 text-xs text-[#F2F0EB]">
                {exportError}
              </div>
            )}

            {exporting && (
              <div className="space-y-1">
                <div className="flex justify-between text-xs font-mono-tabular text-[#8E939E]">
                  <span>
                    {exportProgress < 12
                      ? "Menyiapkan audio..."
                      : exportProgress >= 78 && targetFormat === "mp4"
                        ? "Menyusun MP4 final..."
                        : `Merender frame ${targetFps} FPS...`}
                  </span>
                  <span>{exportProgress}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-[#111214] overflow-hidden">
                  <div
                    className="h-full bg-[#E85D2A] transition-all"
                    style={{ width: `${exportProgress}%` }}
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExport()}
              className="w-full min-h-[46px] rounded-xl bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {exporting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Merender Video...
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  Render &amp; Simpan {targetFormat.toUpperCase()}
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
