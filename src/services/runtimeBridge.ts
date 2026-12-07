import JSZip from "jszip";
import {
  AiAnalysisResult,
  ExportJob,
  InspectedVideoInfo,
  InspectedVideoStream,
  MediaDownloadJobStatus,
  QueueTaskItem,
  SaveToastState,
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
  companionServerUrl: "",
};

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
}

export async function invokeTauri<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const mod = await import("@tauri-apps/api/core");
  return mod.invoke<T>(cmd, args);
}

export function normalizeCompanionServerUrl(raw?: string | null): string {
  const trimmed = (raw || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
  } catch {
    return "";
  }
}

export function getCompanionServerUrl(): string {
  return normalizeCompanionServerUrl(loadSettings().companionServerUrl);
}

export function buildApiUrl(path: string, overrideBaseUrl?: string): string {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  const base =
    overrideBaseUrl !== undefined ? normalizeCompanionServerUrl(overrideBaseUrl) : getCompanionServerUrl();
  return base ? `${base}${cleanPath}` : cleanPath;
}

export function hasCompanionServerConfigured(): boolean {
  return Boolean(getCompanionServerUrl());
}

export function isStandaloneApkWithoutServer(): boolean {
  return isTauriRuntime() && !hasCompanionServerConfigured();
}

function extractErrorText(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "string") return err;
  if (err && typeof err === "object" && "message" in err && typeof (err as { message?: unknown }).message === "string") {
    return String((err as { message: string }).message);
  }
  return "Unknown processing error";
}

function formatNativeDownloaderError(rawError: string): string {
  const cleaned = rawError.replace(/\s+/g, " ").trim();
  const lower = cleaned.toLowerCase();

  if (lower.includes("sign in") || lower.includes("not a bot") || lower.includes("cookies")) {
    return "YouTube memerlukan verifikasi atau login untuk tautan ini. Buka menu 'YouTube Cookies / Mirror' atau gunakan Companion Server URL di Settings.";
  }
  if (lower.includes("unsupported url")) {
    return "Tautan ini belum dikenali oleh versi pengunduh saat ini. Ketuk 'Update Downloader' atau gunakan tautan video langsung / Companion Server.";
  }
  if (lower.includes("http error 403") || lower.includes("403 forbidden") || lower.includes("unable to extract")) {
    return `Platform memblokir atau mengubah format tautan (${cleaned.slice(0, 140)}). Ketuk 'Update Downloader' untuk memperbarui pengunduh, atau atur Companion Server URL di Settings.`;
  }
  if (lower.includes("timed out") || lower.includes("failed to connect") || lower.includes("unable to download webpage")) {
    return "Koneksi ke platform video gagal atau habis waktu. Periksa internet Anda, coba 'Update Downloader', atau gunakan Companion Server URL di Settings.";
  }
  return `${cleaned} — Anda dapat mengetuk 'Update Downloader' untuk memperbarui pengunduh perangkat atau mengatur Companion Server URL di Settings.`;
}

async function parseJsonSafe<T>(res: Response, contextLabel: string): Promise<T> {
  const text = await res.text();
  const trimmed = text.trim();
  const contentType = (res.headers.get("content-type") || "").toLowerCase();

  if (
    contentType.includes("text/html") ||
    trimmed.startsWith("<!") ||
    trimmed.toLowerCase().startsWith("<html")
  ) {
    if (isStandaloneApkWithoutServer()) {
      throw new Error(
        `Server pendamping belum diatur untuk ${contextLabel}. Gunakan pengunduh bawaan perangkat ('Update Downloader') atau isi Companion Server URL di Settings.`
      );
    }
    throw new Error(
      `${contextLabel} mengembalikan halaman HTML, bukan JSON (HTTP ${res.status}). Periksa alamat Companion Server URL di Settings.`
    );
  }

  if (!trimmed) {
    if (!res.ok) {
      throw new Error(`${contextLabel} gagal (HTTP ${res.status}).`);
    }
    return {} as T;
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(
      `${contextLabel} mengirim respons yang tidak valid (HTTP ${res.status}). Pastikan Companion Server URL aktif dan benar.`
    );
  }
}

export async function testCompanionServer(serverUrl?: string): Promise<{ ok: boolean; message: string }> {
  const normalized = normalizeCompanionServerUrl(serverUrl ?? getCompanionServerUrl());
  if (!normalized) {
    return { ok: false, message: "Masukkan URL server yang valid, misalnya https://server-anda.com atau http://192.168.1.10:3000." };
  }
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 6000);
    const res = await fetch(`${normalized}/api/health`, {
      method: "GET",
      signal: controller.signal,
    }).finally(() => window.clearTimeout(timer));

    const data = await parseJsonSafe<{ ok?: boolean; service?: string; version?: string }>(
      res,
      "Companion Server"
    );
    if (!res.ok || !data.ok) {
      return { ok: false, message: `Server merespons dengan status HTTP ${res.status}.` };
    }
    return {
      ok: true,
      message: `Terhubung ke Companion Server (${data.service || "Atelier Frame"} v${data.version || "2.0"}).`,
    };
  } catch (err) {
    return {
      ok: false,
      message: extractErrorText(err),
    };
  }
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
      const info = await Promise.race([
        invokeTauri<{
          platform: string;
          arch: string;
          isMobile: boolean;
          cpuCores?: number;
          hasFfmpeg: boolean;
          hasYtdlp: boolean;
        }>("get_runtime_info"),
        new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("timeout")), 1200)),
      ]);
      return {
        mode: "tauri",
        platformLabel: `${info.isMobile ? "Mobile App" : "Desktop App"} · ${info.platform}`,
        cpuCores: info.cpuCores,
        hasFfmpeg: info.hasFfmpeg,
        hasYtdlp: info.hasYtdlp,
      };
    } catch {
      const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
      const isMobileUa = /Android|iPhone|iPad|Mobile/i.test(ua);
      return {
        mode: "tauri",
        platformLabel: isMobileUa ? "Mobile App · Android" : "Desktop App",
        hasFfmpeg: true,
        hasYtdlp: true,
      };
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

export async function hydrateSettingsFromNative(): Promise<StudioSettings> {
  const local = loadSettings();
  if (!isTauriRuntime()) return local;
  try {
    const native = await invokeTauri<{
      geminiApiKey?: string;
      textModel?: string;
      imageModel?: string;
      defaultImageFormat?: string;
      defaultQuality?: number;
      companionServerUrl?: string;
    }>("load_studio_settings");

    const merged: StudioSettings = {
      geminiApiKey: local.geminiApiKey?.trim() ? local.geminiApiKey : (native.geminiApiKey || ""),
      preferredTextModel:
        native.textModel === "gemini-4-neon" || local.preferredTextModel === "gemini-4-neon"
          ? local.preferredTextModel
          : "gemini-4-hydrogen",
      preferredImageModel:
        local.preferredImageModel ||
        (native.imageModel === "gemini-nano-banana-2.1"
          ? "gemini-nano-banana-2.1"
          : "gemini-3.1-flash-lite-image"),
      defaultImageFormat:
        local.defaultImageFormat ||
        ((native.defaultImageFormat === "jpeg" || native.defaultImageFormat === "webp"
          ? native.defaultImageFormat
          : "png") as StudioSettings["defaultImageFormat"]),
      defaultQuality:
        Number.isFinite(local.defaultQuality) && local.defaultQuality > 0
          ? local.defaultQuality
          : native.defaultQuality || 90,
      companionServerUrl: local.companionServerUrl?.trim()
        ? normalizeCompanionServerUrl(local.companionServerUrl)
        : normalizeCompanionServerUrl(native.companionServerUrl),
    };

    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // ignore storage errors
    }
    return merged;
  } catch {
    return local;
  }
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
  const normalized: StudioSettings = {
    ...settings,
    geminiApiKey: settings.geminiApiKey.trim(),
    companionServerUrl: normalizeCompanionServerUrl(settings.companionServerUrl),
  };
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
  if (isTauriRuntime()) {
    try {
      await invokeTauri("save_studio_settings", {
        settings: {
          geminiApiKey: normalized.geminiApiKey,
          textModel: normalized.preferredTextModel,
          imageModel: normalized.preferredImageModel,
          defaultImageFormat: normalized.defaultImageFormat,
          defaultQuality: normalized.defaultQuality,
          companionServerUrl: normalized.companionServerUrl || "",
        },
      });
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

export type AiErrorCode =
  | "MISSING_API_KEY"
  | "INVALID_API_KEY"
  | "PERMISSION_DENIED"
  | "QUOTA_EXHAUSTED"
  | "MODEL_NOT_FOUND"
  | "NETWORK"
  | "AI_ERROR";

export class AiBridgeError extends Error {
  code?: AiErrorCode | string;
  constructor(message: string, code?: AiErrorCode | string) {
    super(message);
    this.name = "AiBridgeError";
    this.code = code;
  }
}

export function isAiSettingsError(err: unknown): boolean {
  if (err instanceof AiBridgeError) {
    return (
      err.code === "MISSING_API_KEY" ||
      err.code === "INVALID_API_KEY" ||
      err.code === "PERMISSION_DENIED" ||
      err.code === "QUOTA_EXHAUSTED" ||
      err.code === "MODEL_NOT_FOUND"
    );
  }
  const msg = (err instanceof Error ? err.message : String(err || "")).toLowerCase();
  return (
    msg.includes("kode api") ||
    msg.includes("api key") ||
    msg.includes("pengaturan ai") ||
    msg.includes("kuota") ||
    msg.includes("penagihan")
  );
}

function parseRustAiError(err: unknown): AiBridgeError {
  const raw = extractErrorText(err);
  const match = /^(MISSING_API_KEY|INVALID_API_KEY|PERMISSION_DENIED|QUOTA_EXHAUSTED|MODEL_NOT_FOUND|NETWORK|AI_EMPTY_IMAGE|AI_ERROR):\s*(.+)$/s.exec(
    raw
  );
  if (match) {
    return new AiBridgeError(match[2].trim(), match[1]);
  }
  return new AiBridgeError(raw);
}

function buildAiHeaders(): Record<string, string> {
  const settings = loadSettings();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (settings.geminiApiKey.trim()) {
    headers["x-gemini-api-key"] = settings.geminiApiKey.trim();
  }
  return headers;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new AiBridgeError(
        "Permintaan AI habis waktu di jaringan saat ini. Coba lagi dengan koneksi yang stabil.",
        "NETWORK"
      );
    }
    throw new AiBridgeError(
      `Gagal terhubung ke layanan AI (${extractErrorText(err)}).`,
      "NETWORK"
    );
  } finally {
    window.clearTimeout(timer);
  }
}

async function prepareImageForAi(
  imageBase64: string,
  mimeType: string | undefined,
  purpose: "analysis" | "image-edit"
): Promise<{ imageBase64: string; mimeType: string }> {
  const fallbackMime = mimeType || "image/jpeg";
  if (!imageBase64 || typeof document === "undefined") {
    return { imageBase64, mimeType: fallbackMime };
  }

  const isMobileUa =
    typeof navigator !== "undefined" && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  const maxDim = purpose === "analysis" ? 1600 : isMobileUa ? 1536 : 2048;
  const maxRawLength = purpose === "analysis" ? 750_000 : 1_400_000;
  const dataUrl = imageBase64.startsWith("data:")
    ? imageBase64
    : `data:${fallbackMime};base64,${imageBase64}`;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("decode_failed"));
      el.src = dataUrl;
    });

    const natW = img.naturalWidth || 0;
    const natH = img.naturalHeight || 0;
    if (natW <= 0 || natH <= 0) {
      return { imageBase64, mimeType: fallbackMime };
    }

    const longest = Math.max(natW, natH);
    if (longest <= maxDim && dataUrl.length <= maxRawLength) {
      return { imageBase64: dataUrl, mimeType: fallbackMime };
    }

    const scale = Math.min(1, maxDim / longest);
    const outW = Math.max(1, Math.round(natW * scale));
    const outH = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return { imageBase64, mimeType: fallbackMime };
    }

    ctx.drawImage(img, 0, 0, outW, outH);

    // Preserve alpha channel only for image editing when transparency actually exists
    let preservePng = false;
    if (
      purpose === "image-edit" &&
      (fallbackMime.includes("png") || fallbackMime.includes("webp"))
    ) {
      try {
        const pixels = ctx.getImageData(0, 0, outW, outH).data;
        for (let i = 3; i < pixels.length; i += 16) {
          if (pixels[i] < 250) {
            preservePng = true;
            break;
          }
        }
      } catch {
        preservePng = false;
      }
    }

    const outMime = preservePng ? "image/png" : "image/jpeg";
    const quality = purpose === "analysis" ? 0.86 : 0.92;
    const optimizedUrl = preservePng
      ? canvas.toDataURL("image/png")
      : canvas.toDataURL("image/jpeg", quality);

    canvas.width = 0;
    canvas.height = 0;

    return {
      imageBase64: optimizedUrl,
      mimeType: outMime,
    };
  } catch {
    return { imageBase64, mimeType: fallbackMime };
  }
}

export async function testAiConnection(): Promise<{
  ok: boolean;
  message: string;
  source?: string;
  code?: string;
}> {
  const settings = await hydrateSettingsFromNative();
  const companionUrl = normalizeCompanionServerUrl(settings.companionServerUrl);

  if (isTauriRuntime() && !companionUrl) {
    try {
      const res = await invokeTauri<{
        ok: boolean;
        message: string;
        source?: string;
        code?: string;
      }>("gemini_ai_health", {
        apiKey: settings.geminiApiKey.trim() || null,
        model: settings.preferredTextModel,
      });
      return res;
    } catch (err) {
      const parsed = parseRustAiError(err);
      return { ok: false, message: parsed.message, code: parsed.code };
    }
  }

  try {
    const res = await fetchWithTimeout(
      buildApiUrl("/api/ai/health", companionUrl),
      {
        method: "POST",
        headers: buildAiHeaders(),
        body: JSON.stringify({ model: settings.preferredTextModel }),
      },
      25_000
    );
    const data = await parseJsonSafe<{
      ok?: boolean;
      message?: string;
      source?: string;
      code?: string;
    }>(res, "AI connection check");
    if (!res.ok) {
      return {
        ok: false,
        message: data.message || "Pengujian koneksi AI gagal.",
        source: data.source,
        code: data.code,
      };
    }
    return { ok: true, message: data.message || "Terhubung.", source: data.source };
  } catch (err) {
    if (isTauriRuntime() && settings.geminiApiKey.trim().length > 8) {
      const res = await invokeTauri<{
        ok: boolean;
        message: string;
        source?: string;
        code?: string;
      }>("gemini_ai_health", {
        apiKey: settings.geminiApiKey.trim(),
        model: settings.preferredTextModel,
      });
      return res;
    }
    const parsed = err instanceof AiBridgeError ? err : new AiBridgeError(extractErrorText(err));
    return { ok: false, message: parsed.message, code: parsed.code };
  }
}

export async function requestAiAnalysis(params: {
  prompt: string;
  contextTool: string;
  imageBase64?: string;
  mimeType?: string;
  fileMeta?: Record<string, unknown>;
}): Promise<AiAnalysisResult> {
  const settings = await hydrateSettingsFromNative();
  const companionUrl = normalizeCompanionServerUrl(settings.companionServerUrl);

  const preparedImage = params.imageBase64
    ? await prepareImageForAi(params.imageBase64, params.mimeType, "analysis")
    : undefined;

  if (isTauriRuntime() && !companionUrl) {
    try {
      return await invokeTauri<AiAnalysisResult>("gemini_ai_analyze", {
        payload: {
          apiKey: settings.geminiApiKey.trim() || null,
          model: settings.preferredTextModel,
          prompt: params.prompt,
          contextTool: params.contextTool,
          imageBase64: preparedImage?.imageBase64 || null,
          mimeType: preparedImage?.mimeType || params.mimeType || null,
          fileMeta: params.fileMeta || null,
        },
      });
    } catch (err) {
      throw parseRustAiError(err);
    }
  }

  try {
    const res = await fetchWithTimeout(
      buildApiUrl("/api/ai/analyze", companionUrl),
      {
        method: "POST",
        headers: buildAiHeaders(),
        body: JSON.stringify({
          ...params,
          imageBase64: preparedImage?.imageBase64 ?? params.imageBase64,
          mimeType: preparedImage?.mimeType ?? params.mimeType,
          preferredModel: settings.preferredTextModel,
        }),
      },
      45_000
    );
    const data = await parseJsonSafe<AiAnalysisResult & { error?: string; code?: string }>(
      res,
      "AI analysis"
    );
    if (!res.ok) {
      throw new AiBridgeError(data.error || "Analisis AI gagal.", data.code);
    }
    return data as AiAnalysisResult;
  } catch (err) {
    if (
      isTauriRuntime() &&
      err instanceof AiBridgeError &&
      err.code === "NETWORK" &&
      settings.geminiApiKey.trim().length > 8
    ) {
      try {
        return await invokeTauri<AiAnalysisResult>("gemini_ai_analyze", {
          payload: {
            apiKey: settings.geminiApiKey.trim(),
            model: settings.preferredTextModel,
            prompt: params.prompt,
            contextTool: params.contextTool,
            imageBase64: preparedImage?.imageBase64 || null,
            mimeType: preparedImage?.mimeType || params.mimeType || null,
            fileMeta: params.fileMeta || null,
          },
        });
      } catch (nativeErr) {
        throw parseRustAiError(nativeErr);
      }
    }
    throw err;
  }
}

export async function requestAiImageEdit(params: {
  mode: "photo-hd" | "bg-eraser" | "wa-sticker";
  imageBase64: string;
  mimeType: string;
  prompt?: string;
  imageSize?: "1K" | "2K" | "4K";
}): Promise<{ imageDataUrl: string; modelUsed: string; notes?: string }> {
  const settings = await hydrateSettingsFromNative();
  const companionUrl = normalizeCompanionServerUrl(settings.companionServerUrl);
  const prepared = await prepareImageForAi(params.imageBase64, params.mimeType, "image-edit");

  if (isTauriRuntime() && !companionUrl) {
    try {
      return await invokeTauri<{ imageDataUrl: string; modelUsed: string; notes?: string }>(
        "gemini_ai_image_edit",
        {
          payload: {
            apiKey: settings.geminiApiKey.trim() || null,
            mode: params.mode,
            imageBase64: prepared.imageBase64,
            mimeType: prepared.mimeType,
            prompt: params.prompt || null,
            preferredModel: settings.preferredImageModel,
            imageSize: params.imageSize || "1K",
          },
        }
      );
    } catch (err) {
      throw parseRustAiError(err);
    }
  }

  try {
    const res = await fetchWithTimeout(
      buildApiUrl("/api/ai/image-edit", companionUrl),
      {
        method: "POST",
        headers: buildAiHeaders(),
        body: JSON.stringify({
          ...params,
          imageBase64: prepared.imageBase64,
          mimeType: prepared.mimeType,
          preferredModel: settings.preferredImageModel,
        }),
      },
      90_000
    );
    const data = await parseJsonSafe<{
      imageDataUrl: string;
      modelUsed: string;
      notes?: string;
      error?: string;
      code?: string;
    }>(res, "AI image processing");
    if (!res.ok) {
      throw new AiBridgeError(data.error || "Pemrosesan gambar AI gagal.", data.code);
    }
    return data;
  } catch (err) {
    if (
      isTauriRuntime() &&
      err instanceof AiBridgeError &&
      err.code === "NETWORK" &&
      settings.geminiApiKey.trim().length > 8
    ) {
      try {
        return await invokeTauri<{ imageDataUrl: string; modelUsed: string; notes?: string }>(
          "gemini_ai_image_edit",
          {
            payload: {
              apiKey: settings.geminiApiKey.trim(),
              mode: params.mode,
              imageBase64: prepared.imageBase64,
              mimeType: prepared.mimeType,
              prompt: params.prompt || null,
              preferredModel: settings.preferredImageModel,
              imageSize: params.imageSize || "1K",
            },
          }
        );
      } catch (nativeErr) {
        throw parseRustAiError(nativeErr);
      }
    }
    throw err;
  }
}

function buildDirectMediaFallback(url: string, platform: SocialPlatform): InspectedVideoInfo | null {
  try {
    const parsed = new URL(url);
    const lowerPath = parsed.pathname.toLowerCase();
    const isVideo = /\.(mp4|webm|mov|m4v)$/i.test(lowerPath);
    const isAudio = /\.(mp3|m4a|wav|aac|ogg)$/i.test(lowerPath);
    const isImage = /\.(jpg|jpeg|png|webp)$/i.test(lowerPath);
    if (!isVideo && !isAudio && !isImage) return null;

    const ext = lowerPath.split(".").pop()?.toUpperCase() || "MP4";
    return {
      platform: platform === "auto" ? "direct" : platform,
      title: decodeURIComponent(parsed.pathname.split("/").pop() || "Direct Media File"),
      sourceHost: parsed.hostname,
      thumbnailUrl: isImage ? url : null,
      isDirectStream: true,
      engine: "extractor",
      streams: [
        {
          label: isAudio
            ? `Direct Audio (${ext})`
            : isImage
              ? `Direct Image (${ext})`
              : `Direct Video (${ext})`,
          format: ext,
          quality: "Direct",
          mode: isAudio ? "audio" : isImage ? "image" : "video",
          sizeBytes: null,
          downloadUrl: url,
          mimeType: isAudio ? "audio/mpeg" : isImage ? "image/jpeg" : "video/mp4",
          isAudioOnly: isAudio,
          isImage,
        },
      ],
      note: "Direct media link ready for device preview and download.",
    };
  } catch {
    return null;
  }
}

export async function inspectMediaUrl(
  url: string,
  platform: SocialPlatform = "auto",
  options?: { cookiesTxt?: string; customMirrorUrl?: string }
): Promise<InspectedVideoInfo> {
  const companionUrl = getCompanionServerUrl();
  let nativePluginError: string | null = null;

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
      nativePluginError = "Pengunduh perangkat tidak menemukan stream yang dapat diunduh dari tautan ini.";
    } catch (err) {
      nativePluginError = extractErrorText(err);
    }

    const isMobileUa =
      typeof navigator !== "undefined" && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
    if (!isMobileUa) {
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
      } catch (err) {
        if (!nativePluginError) {
          nativePluginError = extractErrorText(err);
        }
      }
    }

    // In standalone APK/desktop without Companion Server, avoid calling /api/... HTML asset
    if (!companionUrl) {
      const directFallback = buildDirectMediaFallback(url, platform);
      if (directFallback) {
        return directFallback;
      }
      throw new Error(
        formatNativeDownloaderError(
          nativePluginError || "Gagal memproses tautan pada pengunduh bawaan perangkat."
        )
      );
    }
  }

  const res = await fetch(buildApiUrl("/api/media/inspect"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url,
      platform,
      cookiesTxt: options?.cookiesTxt,
      customMirrorUrl: options?.customMirrorUrl,
    }),
  });
  const data = await parseJsonSafe<InspectedVideoInfo & { error?: string }>(res, "Media inspector");
  if (!res.ok) {
    const serverMsg = data.error || "Could not inspect media URL.";
    throw new Error(nativePluginError ? `${formatNativeDownloaderError(nativePluginError)} (Server: ${serverMsg})` : serverMsg);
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
  if (isStandaloneApkWithoutServer()) {
    throw new Error(
      "Pengunduh server tidak tersedia karena Companion Server URL belum diisi di Settings."
    );
  }
  const res = await fetch(buildApiUrl("/api/media/jobs"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const data = await parseJsonSafe<{ job?: MediaDownloadJobStatus; error?: string }>(
    res,
    "Media download job"
  );
  if (!res.ok || !data.job) {
    throw new Error(data.error || "Failed to start media processing job.");
  }
  return data.job as MediaDownloadJobStatus;
}

export async function getMediaJobStatus(jobId: string): Promise<MediaDownloadJobStatus> {
  const res = await fetch(buildApiUrl(`/api/media/jobs/${encodeURIComponent(jobId)}`));
  const data = await parseJsonSafe<{ job?: MediaDownloadJobStatus; error?: string }>(
    res,
    "Media job status"
  );
  if (!res.ok || !data.job) {
    throw new Error(data.error || "Failed to check media job status.");
  }
  return data.job as MediaDownloadJobStatus;
}

export function getMediaJobFileUrl(jobId: string, preview = false): string {
  const base = buildApiUrl(`/api/media/jobs/${encodeURIComponent(jobId)}/file`);
  return preview ? `${base}?preview=1` : base;
}

export function getMediaProxyUrl(stream: InspectedVideoStream, filename: string, preview: boolean): string {
  if (isStandaloneApkWithoutServer()) {
    return stream.downloadUrl;
  }
  const params = new URLSearchParams({
    url: stream.downloadUrl,
    filename,
  });
  if (preview) params.set("preview", "1");
  if (stream.isHls) params.set("hls", "1");
  return buildApiUrl(`/api/media/proxy-download?${params.toString()}`);
}

// --- Live Queue Task Store & Global Save Toast Event Bus ---
let queueTasksState: QueueTaskItem[] = [];
const queueListeners = new Set<(tasks: QueueTaskItem[]) => void>();
const saveToastListeners = new Set<(toast: SaveToastState | null) => void>();

export function getQueueTasks(): QueueTaskItem[] {
  return queueTasksState;
}

export function subscribeQueueTasks(listener: (tasks: QueueTaskItem[]) => void): () => void {
  queueListeners.add(listener);
  listener(queueTasksState);
  return () => {
    queueListeners.delete(listener);
  };
}

export function upsertQueueTask(task: QueueTaskItem): void {
  const idx = queueTasksState.findIndex((t) => t.id === task.id);
  if (idx >= 0) {
    queueTasksState = queueTasksState.map((t, i) => (i === idx ? task : t));
  } else {
    queueTasksState = [task, ...queueTasksState].slice(0, 25);
  }
  queueListeners.forEach((fn) => fn(queueTasksState));
}

export function clearCompletedQueueTasks(): void {
  queueTasksState = queueTasksState.filter((t) => t.status === "running" || t.status === "queued");
  queueListeners.forEach((fn) => fn(queueTasksState));
}

export function subscribeSaveToast(listener: (toast: SaveToastState | null) => void): () => void {
  saveToastListeners.add(listener);
  return () => {
    saveToastListeners.delete(listener);
  };
}

export function emitSaveToast(toast: SaveToastState | null): void {
  saveToastListeners.forEach((fn) => fn(toast));
}

function guessMimeType(fileName: string, dataUrlOrUrl?: string): string {
  if (dataUrlOrUrl && dataUrlOrUrl.startsWith("data:")) {
    const match = /^data:([^;,]+)/i.exec(dataUrlOrUrl);
    if (match?.[1]) return match[1];
  }
  const ext = fileName.split(".").pop()?.toLowerCase() || "";
  switch (ext) {
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "bmp":
      return "image/bmp";
    case "ico":
      return "image/x-icon";
    case "mp4":
      return "video/mp4";
    case "webm":
      return "video/webm";
    case "mov":
      return "video/quicktime";
    case "mp3":
      return "audio/mpeg";
    case "wav":
      return "audio/wav";
    case "pdf":
      return "application/pdf";
    case "zip":
      return "application/zip";
    default:
      return "application/octet-stream";
  }
}

function defaultDestinationLabel(fileName: string, mimeType: string): string {
  const ext = fileName.split(".").pop()?.toLowerCase() || "";
  const lower = mimeType.toLowerCase();
  if (lower.startsWith("image/") || ["png", "jpg", "jpeg", "webp", "gif", "bmp", "ico"].includes(ext)) {
    return "Galeri (Pictures/AtelierFrame)";
  }
  if (lower.startsWith("video/") || ["mp4", "webm", "mov", "mkv", "m4v"].includes(ext)) {
    return "Galeri (Movies/AtelierFrame)";
  }
  if (lower.startsWith("audio/") || ["mp3", "wav", "m4a", "aac", "ogg"].includes(ext)) {
    return "Musik (Music/AtelierFrame)";
  }
  return "Folder Download (AtelierFrame)";
}

async function blobUrlOrDataUrlToBase64(url: string): Promise<string> {
  if (url.startsWith("data:")) {
    return url;
  }
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Gagal membaca berkas (${res.status}).`);
  }
  const blob = await res.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Gagal mengonversi data berkas."));
    reader.readAsDataURL(blob);
  });
}

export async function transcodeWebmBlobToMp4(
  webmBlob: Blob,
  bitrateMbps = 7.5,
  options?: {
    fps?: number;
    exactDurationSec?: number;
    targetFormat?: "mp4" | "webm";
  }
): Promise<{ blob: Blob; dataUrl: string; mimeType: string }> {
  const webmDataUrl = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("Failed to read recorded video stream."));
    r.readAsDataURL(webmBlob);
  });

  const bitrateKbps = Math.round(bitrateMbps * 1000);
  const targetFormat = options?.targetFormat === "webm" ? "webm" : "mp4";
  const fps = options?.fps === 60 ? 60 : 30;
  const exactDurationSec =
    options?.exactDurationSec && Number.isFinite(options.exactDurationSec) && options.exactDurationSec > 0
      ? Number(options.exactDurationSec.toFixed(3))
      : undefined;

  if (isTauriRuntime()) {
    const res = await invokeTauri<{
      dataUrl: string;
      mimeType: string;
      fileSizeBytes: number;
    }>("transcode_video_base64", {
      base64Data: webmDataUrl,
      inputExt: "webm",
      targetFormat,
      bitrateKbps,
      fps,
      exactDurationSec: exactDurationSec ?? null,
    });
    const outBlob = await (await fetch(res.dataUrl)).blob();
    return {
      blob: outBlob,
      dataUrl: res.dataUrl,
      mimeType: res.mimeType || (targetFormat === "webm" ? "video/webm" : "video/mp4"),
    };
  }

  if (isStandaloneApkWithoutServer()) {
    throw new Error("Konversi MP4 membutuhkan aplikasi terpasang atau Companion Server URL di Settings.");
  }

  const res = await fetch(buildApiUrl("/api/media/transcode"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      base64Data: webmDataUrl,
      targetFormat,
      bitrateKbps,
      fps,
      exactDurationSec,
    }),
  });
  const data = await parseJsonSafe<{ dataUrl?: string; mimeType?: string; error?: string }>(
    res,
    "MP4 Video Encoder"
  );
  if (!res.ok || !data.dataUrl) {
    throw new Error(data.error || "Gagal mengonversi video.");
  }
  const outBlob = await (await fetch(data.dataUrl)).blob();
  return {
    blob: outBlob,
    dataUrl: data.dataUrl,
    mimeType: data.mimeType || (targetFormat === "webm" ? "video/webm" : "video/mp4"),
  };
}

export async function triggerFileDownload(
  dataUrlOrBlobUrl: string,
  fileName: string
): Promise<{ ok: boolean; destinationLabel: string; filePath?: string }> {
  if (!dataUrlOrBlobUrl) {
    emitSaveToast({
      id: `toast-${Date.now()}`,
      status: "error",
      fileName,
      destinationLabel: "",
      message: `Data berkas ${fileName} tidak tersedia. Silakan proses ulang di studio.`,
    });
    return { ok: false, destinationLabel: "" };
  }

  const mimeType = guessMimeType(fileName, dataUrlOrBlobUrl);
  const expectedDest = defaultDestinationLabel(fileName, mimeType);
  const toastId = `toast-${Date.now()}`;

  emitSaveToast({
    id: toastId,
    status: "saving",
    fileName,
    destinationLabel: expectedDest,
    message: `Menyimpan ${fileName}...`,
  });

  if (isTauriRuntime()) {
    try {
      const resolvedUrl =
        dataUrlOrBlobUrl.startsWith("/") && !dataUrlOrBlobUrl.startsWith("data:")
          ? buildApiUrl(dataUrlOrBlobUrl)
          : dataUrlOrBlobUrl;

      let base64Data: string | null = null;
      let sourceUrl: string | null = null;

      if (resolvedUrl.startsWith("data:") || resolvedUrl.startsWith("blob:")) {
        base64Data = await blobUrlOrDataUrlToBase64(resolvedUrl);
      } else {
        sourceUrl = resolvedUrl;
      }

      const saved = await invokeTauri<{
        filePath: string;
        fileName: string;
        fileSizeBytes: number;
        destinationLabel: string;
        savedToGallery: boolean;
      }>("save_exported_file", {
        fileName,
        mimeType,
        base64Data,
        sourceUrl,
      });

      emitSaveToast({
        id: toastId,
        status: "saved",
        fileName: saved.fileName || fileName,
        destinationLabel: saved.destinationLabel || expectedDest,
        message: `Tersimpan ke ${saved.destinationLabel || expectedDest}`,
      });
      return {
        ok: true,
        destinationLabel: saved.destinationLabel || expectedDest,
        filePath: saved.filePath,
      };
    } catch (err) {
      // Fallback: if sourceUrl fetch in Kotlin failed, try JS fetch -> base64 -> native save
      if (dataUrlOrBlobUrl.startsWith("http") || dataUrlOrBlobUrl.startsWith("/")) {
        try {
          const resolvedUrl = dataUrlOrBlobUrl.startsWith("/")
            ? buildApiUrl(dataUrlOrBlobUrl)
            : dataUrlOrBlobUrl;
          const b64 = await blobUrlOrDataUrlToBase64(resolvedUrl);
          const saved = await invokeTauri<{
            filePath: string;
            fileName: string;
            fileSizeBytes: number;
            destinationLabel: string;
          }>("save_exported_file", {
            fileName,
            mimeType,
            base64Data: b64,
            sourceUrl: null,
          });
          emitSaveToast({
            id: toastId,
            status: "saved",
            fileName: saved.fileName || fileName,
            destinationLabel: saved.destinationLabel || expectedDest,
            message: `Tersimpan ke ${saved.destinationLabel || expectedDest}`,
          });
          return {
            ok: true,
            destinationLabel: saved.destinationLabel || expectedDest,
            filePath: saved.filePath,
          };
        } catch {
          // continue to error toast below
        }
      }

      const msg = extractErrorText(err);
      emitSaveToast({
        id: toastId,
        status: "error",
        fileName,
        destinationLabel: expectedDest,
        message: `Gagal menyimpan ${fileName}: ${msg}`,
      });
      return { ok: false, destinationLabel: expectedDest };
    }
  }

  // Standard Web / Mobile Browser Preview fallback
  try {
    const a = document.createElement("a");
    a.href = dataUrlOrBlobUrl;
    a.download = fileName;
    a.rel = "noopener noreferrer";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    emitSaveToast({
      id: toastId,
      status: "saved",
      fileName,
      destinationLabel: "Folder Download Perangkat",
      message: `Mengunduh ${fileName} ke Download perangkat`,
    });
    return { ok: true, destinationLabel: "Folder Download Perangkat" };
  } catch (err) {
    emitSaveToast({
      id: toastId,
      status: "error",
      fileName,
      destinationLabel: "Download",
      message: `Gagal menyimpan ${fileName}: ${extractErrorText(err)}`,
    });
    return { ok: false, destinationLabel: "" };
  }
}

export async function fileToWorkspaceMedia(file: File): Promise<WorkspaceMedia> {
  const resolvedMime = file.type || guessMimeType(file.name);
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });

  if (resolvedMime.startsWith("image/")) {
    const dims = await new Promise<{ width: number; height: number }>((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => resolve({ width: 0, height: 0 });
      img.src = dataUrl;
    });
    return {
      id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: file.name,
      mimeType: resolvedMime,
      sizeBytes: file.size,
      dataUrl,
      width: dims.width,
      height: dims.height,
      kind: "image",
    };
  }

  if (resolvedMime.startsWith("video/")) {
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
      mimeType: resolvedMime,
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
    mimeType: resolvedMime || "application/pdf",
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

export interface AppPermissionsStatus {
  storageGranted: boolean;
  notificationsGranted: boolean;
  allGranted: boolean;
  missingCount: number;
  isAndroid: boolean;
}

export async function checkAppPermissions(): Promise<AppPermissionsStatus> {
  if (!isTauriRuntime()) {
    return {
      storageGranted: true,
      notificationsGranted: true,
      allGranted: true,
      missingCount: 0,
      isAndroid: false,
    };
  }
  try {
    return await invokeTauri<AppPermissionsStatus>("check_app_permissions");
  } catch {
    return {
      storageGranted: true,
      notificationsGranted: true,
      allGranted: true,
      missingCount: 0,
      isAndroid: false,
    };
  }
}

export async function requestAppPermissions(): Promise<AppPermissionsStatus> {
  if (!isTauriRuntime()) {
    return {
      storageGranted: true,
      notificationsGranted: true,
      allGranted: true,
      missingCount: 0,
      isAndroid: false,
    };
  }
  return await invokeTauri<AppPermissionsStatus>("request_app_permissions");
}

export interface WhatsAppStickerPackResult {
  launched: boolean;
  packId: string;
  packName: string;
  stickerCount: number;
  deliveryMethod?: "native_intent" | "web_share" | "file_download";
}

export async function generateWastickersBlob(params: {
  packName: string;
  publisher?: string;
  trayBase64Png: string;
  stickers: Array<{ base64Webp: string; emojis: string[] }>;
}): Promise<Blob> {
  const zip = new JSZip();
  const title = params.packName.trim() || "Atelier Frame Stickers";
  const author = (params.publisher || "Atelier Frame").trim() || "Atelier Frame";

  zip.file("title.txt", title);
  zip.file("author.txt", author);

  const cleanTray = params.trayBase64Png.replace(/^data:[^;]+;base64,/, "");
  zip.file("tray.png", cleanTray, { base64: true });

  params.stickers.forEach((s, idx) => {
    const cleanWebp = s.base64Webp.replace(/^data:[^;]+;base64,/, "");
    zip.file(`${idx + 1}.webp`, cleanWebp, { base64: true });
  });

  return await zip.generateAsync({ type: "blob" });
}

export async function addWhatsAppStickerPack(params: {
  packName: string;
  publisher?: string;
  trayBase64Png: string;
  stickers: Array<{ base64Webp: string; emojis: string[] }>;
  animated?: boolean;
}): Promise<WhatsAppStickerPackResult> {
  if (isTauriRuntime()) {
    try {
      const res = await invokeTauri<WhatsAppStickerPackResult>("add_whatsapp_sticker_pack", {
        packName: params.packName,
        publisher: params.publisher || "Atelier Frame",
        trayBase64Png: params.trayBase64Png,
        stickers: params.stickers,
        animated: params.animated,
      });
      return {
        ...res,
        deliveryMethod: "native_intent",
      };
    } catch (err) {
      const msg = extractErrorText(err);
      if (msg.includes("tidak ditemukan")) {
        // Fall back to .wastickers export if WhatsApp app is not found on device
        const wastickersBlob = await generateWastickersBlob(params);
        const safeName = (params.packName.trim() || "atelier_stickers").replace(/\s+/g, "_");
        const fileName = `${safeName}.wastickers`;
        const url = URL.createObjectURL(wastickersBlob);
        await triggerFileDownload(url, fileName);
        return {
          launched: false,
          packId: `pack_${Date.now()}`,
          packName: params.packName,
          stickerCount: params.stickers.length,
          deliveryMethod: "file_download",
        };
      }
      throw new Error(`Gagal mengirim stiker ke WhatsApp: ${msg}`);
    }
  }

  // Browser / Desktop Web fallback: build standard .wastickers package
  const wastickersBlob = await generateWastickersBlob(params);
  const safeName = (params.packName.trim() || "atelier_stickers").replace(/\s+/g, "_");
  const fileName = `${safeName}.wastickers`;

  if (typeof navigator !== "undefined" && typeof File !== "undefined") {
    try {
      const shareFile = new File([wastickersBlob], fileName, { type: "application/octet-stream" });
      if (navigator.canShare && navigator.canShare({ files: [shareFile] })) {
        await navigator.share({
          files: [shareFile],
          title: params.packName,
          text: `Paket stiker ${params.packName} untuk WhatsApp`,
        });
        return {
          launched: true,
          packId: `share_${Date.now()}`,
          packName: params.packName,
          stickerCount: params.stickers.length,
          deliveryMethod: "web_share",
        };
      }
    } catch {
      // User cancelled share dialog or platform rejected share; fall through to direct download
    }
  }

  const url = URL.createObjectURL(wastickersBlob);
  await triggerFileDownload(url, fileName);
  return {
    launched: true,
    packId: `browser_${Date.now()}`,
    packName: params.packName,
    stickerCount: params.stickers.length,
    deliveryMethod: "file_download",
  };
}

