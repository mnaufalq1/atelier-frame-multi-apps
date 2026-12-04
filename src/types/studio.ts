export type ToolId =
  | "dashboard"
  | "photo-hd"
  | "bg-eraser"
  | "photo-studio"
  | "photo-convert"
  | "wa-sticker"
  | "video-studio"
  | "video-convert"
  | "video-downloader"
  | "pdf-maker"
  | "file-optimizer"
  | "queue"
  | "history"
  | "settings";

export type ToolCategory = "photo" | "video" | "docs";

export type SettingsSectionId = "system" | "ai" | "export" | "about";

export type SocialPlatform =
  | "auto"
  | "youtube"
  | "tiktok"
  | "instagram"
  | "facebook"
  | "pinterest"
  | "direct";

export interface DeviceTelemetry {
  osName: string;
  arch: string;
  deviceType: "Desktop" | "Mobile" | "Tablet";
  cpuCores: number;
  ramLabel: string;
  gpuRenderer: string;
  screenResolution: string;
  viewportSize: string;
  pixelRatio: number;
  touchPoints: number;
  online: boolean;
  connectionLabel: string;
  language: string;
  runtimeMode: "tauri" | "preview";
  runtimeLabel: string;
  hasFfmpeg: boolean;
  hasYtdlp: boolean;
}

export interface StudioToolMeta {
  id: ToolId;
  name: string;
  shortDesc: string;
  category: ToolCategory;
  accepts: string;
  supportsPreview: boolean;
}

export interface WorkspaceMedia {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
  width?: number;
  height?: number;
  durationSec?: number;
  kind: "image" | "video" | "pdf";
}

export interface StudioSettings {
  geminiApiKey: string;
  preferredTextModel: "gemini-4-hydrogen" | "gemini-4-neon";
  preferredImageModel: "gemini-3.1-flash-lite-image" | "gemini-nano-banana-2.1";
  defaultImageFormat: "png" | "jpeg" | "webp";
  defaultQuality: number;
  companionServerUrl?: string;
}

export interface ExportJob {
  id: string;
  toolId: ToolId;
  toolName: string;
  fileName: string;
  mimeType: string;
  originalBytes: number;
  outputBytes: number;
  dataUrl: string;
  createdAt: number;
}

export interface AiAnalysisResult {
  recommendedTool?: ToolId;
  headline?: string;
  summary?: string;
  extractedText?: string;
  suggestedAdjustments?: {
    exposure?: number;
    contrast?: number;
    saturation?: number;
    warmth?: number;
    sharpness?: number;
    quality?: number;
  };
}

export type PhotoLutId =
  | "none"
  | "portra"
  | "silver"
  | "cine"
  | "fuji"
  | "editorial"
  | "kodak"
  | "sunset"
  | "noir"
  | "coastal"
  | "retro70";

export interface PhotoCropRect {
  x: number; // 0..1 normalized
  y: number; // 0..1 normalized
  width: number; // 0..1 normalized
  height: number; // 0..1 normalized
}

export interface PhotoTextOverlay {
  text: string;
  color: string;
  size: number; // 16..72
  position: "top" | "center" | "bottom";
  hasBackdrop: boolean;
}

export type PhotoFrameStyle = "none" | "gallery-white" | "darkroom-black" | "warm-cream" | "polaroid";

export interface PhotoGradeState {
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  saturation: number;
  warmth: number;
  vignette: number;
  sharpness: number;
  lut: PhotoLutId;
  rotation: 0 | 90 | 180 | 270;
  flipH: boolean;
  flipV: boolean;
  aspectCrop: "free" | "1:1" | "4:3" | "16:9" | "3:4" | "9:16";
  cropRect?: PhotoCropRect;
  textOverlay?: PhotoTextOverlay;
  frameStyle?: PhotoFrameStyle;
  frameThickness?: number;
  frameRounded?: boolean;
}

export type VideoFilterId =
  | "none"
  | "warm"
  | "bw"
  | "high-contrast"
  | "vintage"
  | "cine"
  | "vibrant";

export type VideoQualityPreset = "hemat" | "seimbang" | "tinggi" | "ultra";
export type VideoExportFps = 30 | 60;

export interface VideoTimelineClip {
  id: string;
  name: string;
  dataUrl: string;
  mimeType: string;
  sizeBytes: number;
  naturalWidth: number;
  naturalHeight: number;
  sourceDuration: number;
  startTime: number;
  endTime: number;
  speed: number;
  reversed: boolean;
  muted: boolean;
  volume: number; // 0..100
  thumbnails?: string[];
}

export interface VideoProjectState {
  id: string;
  projectName: string;
  clips: VideoTimelineClip[];
  aspect: "original" | "16:9" | "9:16" | "1:1" | "4:5";
  cropRect: PhotoCropRect;
  rotation: 0 | 90 | 180 | 270;
  flipH: boolean;
  filter: VideoFilterId;
  brightness: number; // -50..50
  contrast: number; // -50..50
  saturation: number; // -100..100
  warmth: number; // -50..50
  overlayText: string;
  textPosition: "top" | "center" | "bottom";
  muteAudio: boolean;
  volume: number; // 0..100
  coverDataUrl: string | null;
  updatedAt: number;
}


export interface StickerItem {
  id: string;
  name: string;
  previewDataUrl: string;
  blob: Blob;
  sizeBytes: number;
  isAnimated?: boolean;
  companionVideoUrl?: string;
  companionVideoBlob?: Blob;
  companionVideoName?: string;
  companionVideoBytes?: number;
}

export interface PdfPageDraft {
  id: string;
  name: string;
  kind: "image" | "pdf";
  dataUrl: string;
  rotation: 0 | 90 | 180 | 270;
  width?: number;
  height?: number;
  pdfBytes?: ArrayBuffer;
  pageCount?: number;
}

export interface InspectedVideoStream {
  label: string;
  format: string;
  quality: string;
  sizeBytes: number | null;
  downloadUrl: string;
  mimeType: string;
  mode?: "video" | "audio" | "image";
  maxHeight?: number;
  isAudioOnly?: boolean;
  isImage?: boolean;
  isHls?: boolean;
}

export interface InspectedVideoInfo {
  platform: SocialPlatform;
  title: string;
  author?: string;
  durationSec?: number;
  sourceHost: string;
  thumbnailUrl: string | null;
  isDirectStream: boolean;
  engine?: "yt-dlp" | "extractor" | "piped" | "invidious";
  note?: string;
  blockedReason?: string;
  streams: InspectedVideoStream[];
}

export interface MediaDownloadJobStatus {
  id: string;
  status: "queued" | "extracting" | "encoding" | "verifying" | "ready" | "error";
  progressPct: number;
  stageMessage: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes?: number;
  codecSummary?: string;
  errorMessage?: string;
}

export interface QueueTaskItem {
  id: string;
  toolId: ToolId;
  toolName: string;
  title: string;
  stageLabel: string;
  progressPct: number;
  status: "queued" | "running" | "done" | "error";
  errorMessage?: string;
  createdAt: number;
  updatedAt: number;
}

export interface SaveToastState {
  id: string;
  status: "saving" | "saved" | "error";
  fileName: string;
  destinationLabel: string;
  message: string;
}

export interface EditorExitGuard {
  isDirty: boolean;
  editorName: string;
  title?: string;
  description?: string;
  saveLabel: string;
  discardLabel?: string;
  onSave: () => Promise<boolean> | boolean;
  onDiscard: () => void;
}
