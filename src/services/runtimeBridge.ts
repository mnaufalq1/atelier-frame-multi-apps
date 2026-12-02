import {
  AiAnalysisResult,
  ExportJob,
  InspectedVideoInfo,
  InspectedVideoStream,
  MediaDownloadJobStatus,
  SocialPlatform,
  StudioSettings,
  WorkspaceMedia,
} from "../types/studio";

const SETTINGS_STORAGE_KEY = "atelier_frame_settings_v1";
const HISTORY_STORAGE_KEY = "atelier_frame_history_v1";

export const DEFAULT_SETTINGS: StudioSettings = {
  geminiApiKey: "",
  preferredTextModel: "gemini-4-hydrogen",
  preferredImageModel: "gemini-3.1-flash-lite-image",
  defaultImageFormat: "png",
  defaultQuality: 90,
};

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
}

export async function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const mod = await import("@tauri-apps/api/core");
  return mod.invoke<T>(cmd, args);
}

export async function downloadMediaNativePlugin(params: {
  url: string;
  mode: "video" | "audio" | "image";
  maxHeight?: number;
  title?: string;
  outputDir?: string;
  cookiesTxt?: string;
}): Promise<{
  filePath: string;
  fileName: string;
  fileSizeBytes: number;
  mimeType: string;
  savedToGallery: boolean;
}> {
  return invokeTauri("plugin:atelier-media|download_universal_mp4", {
    payload: {
      url: params.url,
      mode: params.mode,
      maxHeight: params.maxHeight ?? null,
      title: params.title ?? null,
      outputDir: params.outputDir ?? null,
      cookiesTxt: params.cookiesTxt ?? null,
    },
  });
}

export async function updateNativeMediaExtractor(): Promise<{
  updated: boolean;
  status: string;
  version?: string | null;
}> {
  return invokeTauri("plugin:atelier-media|update_extractor");
}

export async function getRuntimeInfo(): Promise<{
  mode: "tauri" | "preview";
  platformLabel: string;
  cpuCores?: number;
  hasFfmpeg: boolean;
  hasYtdlp: boolean;
}> {
  if (isTauriRuntime()) {
    try {
      const info = await invokeTauri<{
        platform: string;
        arch: string;
        isMobile: boolean;
        cpuCores?: number;
        hasFfmpeg: boolean;
        hasYtdlp: boolean;
      }>("get_runtime_info");
      return {
        mode: "tauri",
        platformLabel: `${info.isMobile ? "Mobile App" : "Desktop App"} · ${info.platform}`,
        cpuCores: info.cpuCores,
        hasFfmpeg: info.hasFfmpeg,
        hasYtdlp: info.hasYtdlp,
      };
    } catch {
      // Fallback
    }
  }
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const isMobileUa = /Android|iPhone|iPad|Mobile/i.test(ua);
  return {
    mode: "preview",
    platformLabel: isMobileUa ? "Mobile Web Studio" : "Desktop Web Studio",
    hasFfmpeg: false,
    hasYtdlp: false,
  };
}

export function loadSettings(): StudioSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(settings: StudioSettings): Promise<void> {
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  if (isTauriRuntime()) {
    try {
      await invokeTauri("save_studio_settings", { settings });
    } catch {
      // Ignore if Tauri capability restricted
    }
  }
}

export function loadExportHistory(): ExportJob[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveExportJob(job: ExportJob): ExportJob[] {
  const existing = loadExportHistory();
  // Keep metadata lightweight in localStorage (strip massive dataUrls beyond top 6)
  const next = [job, ...existing].slice(0, 18).map((item, idx) => {
    if (idx >= 6 && item.dataUrl.length > 120_000) {
      return { ...item, dataUrl: "" };
    }
    return item;
  });
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // If quota full, strip dataUrls from older entries
    const trimmed = next.map((item, idx) => (idx > 0 ? { ...item, dataUrl: "" } : item));
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      // ignore
    }
  }
  return next;
}

export function clearExportHistory(): void {
  localStorage.removeItem(HISTORY_STORAGE_KEY);
}

function buildAiHeaders(): Record<string, string> {
  const settings = loadSettings();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (settings.geminiApiKey.trim()) {
    headers["x-gemini-api-key"] = settings.geminiApiKey.trim();
  }
  return headers;
}

export async function testAiConnection(): Promise<{ ok: boolean; message: string; source?: string }> {
  const settings = loadSettings();
  const res = await fetch("/api/ai/health", {
    method: "POST",
    headers: buildAiHeaders(),
    body: JSON.stringify({ model: settings.preferredTextModel }),
  });
  const data = await res.json();
  if (!res.ok) {
    return { ok: false, message: data.message || "AI connection failed." };
  }
  return { ok: true, message: data.message, source: data.source };
}

export async function requestAiAnalysis(params: {
  prompt: string;
  contextTool: string;
  imageBase64?: string;
  mimeType?: string;
  fileMeta?: Record<string, unknown>;
}): Promise<AiAnalysisResult> {
  const res = await fetch("/api/ai/analyze", {
    method: "POST",
    headers: buildAiHeaders(),
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || "AI analysis failed.");
  }
  return data as AiAnalysisResult;
}

export async function requestAiImageEdit(params: {
  mode: "photo-hd" | "bg-eraser" | "wa-sticker";
  imageBase64: string;
  mimeType: string;
  prompt?: string;
  imageSize?: "1K" | "2K" | "4K";
}): Promise<{ imageDataUrl: string; modelUsed: string; notes?: string }> {
  const settings = loadSettings();
  const res = await fetch("/api/ai/image-edit", {
    method: "POST",
    headers: buildAiHeaders(),
    body: JSON.stringify({
      ...params,
      preferredModel: settings.preferredImageModel,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || "AI image processing failed.");
  }
  return data;
}

export async function inspectMediaUrl(
  url: string,
  platform: SocialPlatform = "auto",
  options?: { cookiesTxt?: string; customMirrorUrl?: string }
): Promise<InspectedVideoInfo> {
  if (isTauriRuntime()) {
    try {
      const pluginRes = await invokeTauri<{
        title: string;
        author?: string;
        durationSec?: number;
        sourceHost: string;
        thumbnailUrl?: string | null;
        streams: InspectedVideoStream[];
      }>("plugin:atelier-media|inspect_media", {
        payload: {
          url,
          cookiesTxt: options?.cookiesTxt || null,
        },
      });
      if (pluginRes.streams && pluginRes.streams.length > 0) {
        return {
          platform,
          title: pluginRes.title || "Media Stream",
          author: pluginRes.author,
          durationSec: pluginRes.durationSec,
          sourceHost: pluginRes.sourceHost || new URL(url).hostname,
          thumbnailUrl: pluginRes.thumbnailUrl || null,
          isDirectStream: false,
          engine: "yt-dlp",
          streams: pluginRes.streams,
          note: "Ready for direct device download in universal MP4 & MP3 format.",
        };
      }
    } catch {
      // Fallback to desktop command or companion backend
    }

    try {
      const rawJson = await invokeTauri<string>("inspect_video_ytdlp", { url });
      const parsed = JSON.parse(rawJson) as {
        title?: string;
        uploader?: string;
        duration?: number;
        thumbnail?: string;
        webpage_url_domain?: string;
        formats?: Array<{
          url?: string;
          ext?: string;
          format_note?: string;
          height?: number;
          filesize?: number;
          vcodec?: string;
          acodec?: string;
        }>;
      };
      const streams = (parsed.formats || [])
        .filter((f) => f.url && (f.vcodec !== "none" || f.acodec !== "none"))
        .slice(-6)
        .reverse()
        .map((f) => {
          const isAudio = f.vcodec === "none";
          return {
            label: isAudio
              ? "Audio Only (MP3 192kbps)"
              : `Universal MP4 (${f.height ? `${f.height}p` : f.format_note || "Best"} · All Devices)`,
            format: isAudio ? "MP3" : "MP4",
            quality: f.height ? `${f.height}p` : f.format_note || "Auto",
            maxHeight: f.height,
            mode: (isAudio ? "audio" : "video") as "audio" | "video",
            sizeBytes: f.filesize || null,
            downloadUrl: f.url!,
            mimeType: isAudio ? "audio/mpeg" : "video/mp4",
            isAudioOnly: isAudio,
          };
        });
      if (streams.length > 0) {
        return {
          platform,
          title: parsed.title || "Media Stream",
          author: parsed.uploader,
          durationSec: parsed.duration,
          sourceHost: parsed.webpage_url_domain || new URL(url).hostname,
          thumbnailUrl: parsed.thumbnail || null,
          isDirectStream: false,
          engine: "yt-dlp",
          streams,
          note: "Ready for direct device download in universal MP4 & MP3 format.",
        };
      }
    } catch {
      // Fallback to companion backend extractor
    }
  }

  const res = await fetch("/api/media/inspect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url,
      platform,
      cookiesTxt: options?.cookiesTxt,
      customMirrorUrl: options?.customMirrorUrl,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || "Could not inspect media URL.");
  }
  return data as InspectedVideoInfo;
}

export async function startMediaJob(params: {
  pageUrl: string;
  streamUrl?: string;
  mode: "video" | "audio" | "image";
  title: string;
  maxHeight?: number;
  cookiesTxt?: string;
  customMirrorUrl?: string;
}): Promise<MediaDownloadJobStatus> {
  const res = await fetch("/api/media/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok || !data.job) {
    throw new Error(data.error || "Failed to start media processing job.");
  }
  return data.job as MediaDownloadJobStatus;
}

export async function getMediaJobStatus(jobId: string): Promise<MediaDownloadJobStatus> {
  const res = await fetch(`/api/media/jobs/${encodeURIComponent(jobId)}`);
  const data = await res.json();
  if (!res.ok || !data.job) {
    throw new Error(data.error || "Failed to check media job status.");
  }
  return data.job as MediaDownloadJobStatus;
}

export function getMediaJobFileUrl(jobId: string, preview = false): string {
  const base = `/api/media/jobs/${encodeURIComponent(jobId)}/file`;
  return preview ? `${base}?preview=1` : base;
}

export function triggerFileDownload(dataUrlOrBlobUrl: string, fileName: string): void {
  const a = document.createElement("a");
  a.href = dataUrlOrBlobUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export async function fileToWorkspaceMedia(file: File): Promise<WorkspaceMedia> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });

  if (file.type.startsWith("image/")) {
    const dims = await new Promise<{ width: number; height: number }>((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => resolve({ width: 0, height: 0 });
      img.src = dataUrl;
    });
    return {
      id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      dataUrl,
      width: dims.width,
      height: dims.height,
      kind: "image",
    };
  }

  if (file.type.startsWith("video/")) {
    const meta = await new Promise<{ width: number; height: number; durationSec: number }>((resolve) => {
      const vid = document.createElement("video");
      vid.preload = "metadata";
      vid.onloadedmetadata = () =>
        resolve({
          width: vid.videoWidth,
          height: vid.videoHeight,
          durationSec: Number.isFinite(vid.duration) ? vid.duration : 0,
        });
      vid.onerror = () => resolve({ width: 0, height: 0, durationSec: 0 });
      vid.src = dataUrl;
    });
    return {
      id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      dataUrl,
      width: meta.width,
      height: meta.height,
      durationSec: meta.durationSec,
      kind: "video",
    };
  }

  return {
    id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: file.name,
    mimeType: file.type || "application/pdf",
    sizeBytes: file.size,
    dataUrl,
    kind: "pdf",
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}
