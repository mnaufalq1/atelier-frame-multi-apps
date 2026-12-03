import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import type { InspectedVideoInfo, InspectedVideoStream, SocialPlatform } from "../src/types/studio.ts";
import { detectSocialPlatform, extractYouTube, inspectSocialMediaUrl, isSafePublicUrl } from "./socialExtractor.ts";

export interface MediaDownloadJob {
  id: string;
  status: "queued" | "extracting" | "encoding" | "verifying" | "ready" | "error";
  progressPct: number;
  stageMessage: string;
  fileName: string;
  mimeType: string;
  filePath?: string;
  tempDir?: string;
  fileSizeBytes?: number;
  codecSummary?: string;
  errorMessage?: string;
  createdAt: number;
}

const jobs = new Map<string, MediaDownloadJob>();
const JOB_TTL_MS = 15 * 60 * 1000;

setInterval(() => {
  const now = Date.now();
  for (const [id, job] of jobs.entries()) {
    if (now - job.createdAt > JOB_TTL_MS) {
      if (job.tempDir && fs.existsSync(job.tempDir)) {
        fs.rmSync(job.tempDir, { recursive: true, force: true });
      }
      jobs.delete(id);
    }
  }
}, 60 * 1000).unref();

const LOCAL_YTDLP_PATH = path.resolve(process.cwd(), ".bin", "yt-dlp");

async function resolveYtdlpCommand(): Promise<{ cmd: string; prefixArgs: string[] } | null> {
  if (fs.existsSync(LOCAL_YTDLP_PATH)) {
    return { cmd: "python3", prefixArgs: [LOCAL_YTDLP_PATH] };
  }
  // Check system PATH
  const onPath = await new Promise<boolean>((resolve) => {
    const p = spawn("yt-dlp", ["--version"]);
    p.on("error", () => resolve(false));
    p.on("close", (code) => resolve(code === 0));
  });
  if (onPath) {
    return { cmd: "yt-dlp", prefixArgs: [] };
  }
  // Bootstrap standalone yt-dlp zipapp once if missing
  try {
    fs.mkdirSync(path.dirname(LOCAL_YTDLP_PATH), { recursive: true });
    const res = await fetch("https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp");
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(LOCAL_YTDLP_PATH, buf, { mode: 0o755 });
      return { cmd: "python3", prefixArgs: [LOCAL_YTDLP_PATH] };
    }
  } catch {
    // ignore bootstrap error
  }
  return null;
}

function runCommandCapture(
  cmd: string,
  args: string[],
  timeoutMs = 90000
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`Command timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    child.stdout.on("data", (d) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

function writeTempCookiesFile(cookiesTxt?: string): string | null {
  if (!cookiesTxt || !cookiesTxt.trim()) return null;
  const tmpPath = path.join(os.tmpdir(), `atelier-ck-${crypto.randomUUID()}.txt`);
  fs.writeFileSync(tmpPath, cookiesTxt.trim() + "\n", { mode: 0o600 });
  return tmpPath;
}

// 1. Unified Inspector: Runs yt-dlp --dump-single-json first (with Node JS runtime & multi-client args), falls back to platform extractors
export async function inspectMediaUnified(
  rawUrl: string,
  platformHint: SocialPlatform = "auto",
  options?: { cookiesTxt?: string; customMirrorUrl?: string }
): Promise<InspectedVideoInfo> {
  const detected = detectSocialPlatform(rawUrl);
  const platform = platformHint !== "auto" ? platformHint : detected;
  const ytdlp = await resolveYtdlpCommand();

  if (ytdlp && platform !== "direct") {
    let cookieFile: string | null = null;
    try {
      cookieFile = writeTempCookiesFile(options?.cookiesTxt);
      const args = [
        ...ytdlp.prefixArgs,
        "--js-runtimes",
        "node",
        "--dump-single-json",
        "--no-warnings",
        "--no-playlist",
        "--skip-download",
        ...(platform === "youtube"
          ? ["--extractor-args", "youtube:player_client=android_vr,tv,ios,web"]
          : []),
        ...(cookieFile ? ["--cookies", cookieFile] : []),
        rawUrl,
      ];
      const out = await runCommandCapture(ytdlp.cmd, args, 22000);
      if (out.code === 0 && out.stdout.trim()) {
        const json = JSON.parse(out.stdout) as {
          title?: string;
          uploader?: string;
          channel?: string;
          duration?: number;
          thumbnail?: string;
          webpage_url_domain?: string;
          formats?: Array<{
            format_id?: string;
            url?: string;
            ext?: string;
            height?: number;
            width?: number;
            filesize?: number;
            filesize_approx?: number;
            vcodec?: string;
            acodec?: string;
            protocol?: string;
          }>;
        };

        const formats = json.formats || [];
        const heights = Array.from(
          new Set(
            formats
              .filter((f) => f.vcodec && f.vcodec !== "none" && f.height)
              .map((f) => f.height!)
          )
        ).sort((a, b) => b - a);

        // Find best browser-playable progressive MP4 (prefer H.264/AVC over HEVC/ByteVC1)
        const isPlayableCodec = (vcodec?: string) => {
          const v = (vcodec || "").toLowerCase();
          return !v.includes("hev") && !v.includes("h265") && !v.includes("265") && !v.includes("bytevc");
        };
        const progressiveMp4s = formats.filter(
          (f) =>
            f.url &&
            f.vcodec &&
            f.vcodec !== "none" &&
            f.acodec &&
            f.acodec !== "none" &&
            (f.ext === "mp4" || f.protocol === "https")
        );
        const h264Preview = progressiveMp4s
          .filter((f) => isPlayableCodec(f.vcodec))
          .sort((a, b) => (b.height || 0) - (a.height || 0))[0];
        const previewProgressive =
          h264Preview || progressiveMp4s.sort((a, b) => (b.height || 0) - (a.height || 0))[0];

        const fallbackVideoUrl =
          previewProgressive?.url ||
          formats.find((f) => f.url && f.vcodec && f.vcodec !== "none")?.url ||
          rawUrl;

        const streams: InspectedVideoStream[] = [];
        const targetHeights = heights.filter((h) => h <= 1080).slice(0, 3);
        if (targetHeights.length > 0) {
          for (const h of targetHeights) {
            const match = formats.find((f) => f.height === h && f.vcodec !== "none");
            streams.push({
              label: `Universal MP4 (${h}p · All Devices)`,
              format: "MP4",
              quality: `${h}p`,
              maxHeight: h,
              mode: "video",
              sizeBytes: match?.filesize || match?.filesize_approx || null,
              downloadUrl: previewProgressive?.url || fallbackVideoUrl,
              mimeType: "video/mp4",
            });
          }
        } else {
          streams.push({
            label: "Universal MP4 (Best Quality · All Devices)",
            format: "MP4",
            quality: "Best",
            mode: "video",
            sizeBytes: null,
            downloadUrl: fallbackVideoUrl,
            mimeType: "video/mp4",
          });
        }

        streams.push({
          label: "Audio Only (MP3 192kbps)",
          format: "MP3",
          quality: "192k",
          mode: "audio",
          sizeBytes: null,
          downloadUrl: fallbackVideoUrl,
          mimeType: "audio/mpeg",
          isAudioOnly: true,
        });

        if (json.thumbnail) {
          streams.push({
            label: "Cover Thumbnail (JPG)",
            format: "JPG",
            quality: "Cover",
            mode: "image",
            sizeBytes: null,
            downloadUrl: json.thumbnail,
            mimeType: "image/jpeg",
            isImage: true,
          });
        }

        return {
          platform,
          title: json.title || `${platform.toUpperCase()} Media`,
          author: json.uploader || json.channel,
          durationSec: json.duration,
          sourceHost: json.webpage_url_domain || new URL(rawUrl).hostname,
          thumbnailUrl: json.thumbnail || null,
          isDirectStream: false,
          engine: "yt-dlp",
          streams,
          note: "Ready to download. Every file is prepared in universal MP4 format and checked before saving.",
        };
      }
    } catch {
      // Fall through to dedicated social extractors
    } finally {
      if (cookieFile && fs.existsSync(cookieFile)) {
        fs.rmSync(cookieFile, { force: true });
      }
    }
  }

  // Fallback to dedicated platform HTML/API extractors
  const fallback =
    platform === "youtube"
      ? await extractYouTube(rawUrl, { customMirrorUrl: options?.customMirrorUrl })
      : await inspectSocialMediaUrl(rawUrl, platformHint);
  fallback.engine = fallback.engine || "extractor";
  fallback.streams = fallback.streams.map((s) => ({
    ...s,
    mode: s.mode || (s.isImage ? "image" : s.isAudioOnly ? "audio" : "video"),
  }));
  return fallback;
}

// 2. FFprobe & FFmpeg Universal H.264 + AAC Normalization
async function probeMediaFile(filePath: string): Promise<{
  hasVideo: boolean;
  hasAudio: boolean;
  vCodec: string;
  pixFmt: string;
  aCodec: string;
  width: number;
  height: number;
  durationSec: number;
}> {
  const res = await runCommandCapture("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "stream=codec_type,codec_name,pix_fmt,width,height:format=duration",
    "-of",
    "json",
    filePath,
  ]);
  if (res.code !== 0) {
    throw new Error("Downloaded file failed media verification.");
  }
  const parsed = JSON.parse(res.stdout) as {
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      pix_fmt?: string;
      width?: number;
      height?: number;
    }>;
    format?: { duration?: string };
  };
  const v = parsed.streams?.find((s) => s.codec_type === "video");
  const a = parsed.streams?.find((s) => s.codec_type === "audio");
  return {
    hasVideo: Boolean(v),
    hasAudio: Boolean(a),
    vCodec: (v?.codec_name || "").toLowerCase(),
    pixFmt: (v?.pix_fmt || "").toLowerCase(),
    aCodec: (a?.codec_name || "").toLowerCase(),
    width: v?.width || 0,
    height: v?.height || 0,
    durationSec: Number(parsed.format?.duration || 0),
  };
}

function sanitizeBaseName(title: string): string {
  return (
    title
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 56) || "atelier_video"
  );
}

export function getMediaJob(jobId: string): MediaDownloadJob | undefined {
  return jobs.get(jobId);
}

export function startMediaDownloadJob(params: {
  pageUrl: string;
  streamUrl?: string;
  mode: "video" | "audio" | "image";
  title: string;
  maxHeight?: number;
  cookiesTxt?: string;
  customMirrorUrl?: string;
}): MediaDownloadJob {
  const id = crypto.randomUUID();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), `atelier-dl-${id.slice(0, 8)}-`));
  const baseName = sanitizeBaseName(params.title);
  const ext = params.mode === "audio" ? "mp3" : params.mode === "image" ? "jpg" : "mp4";

  const job: MediaDownloadJob = {
    id,
    status: "queued",
    progressPct: 5,
    stageMessage: "Preparing download...",
    fileName: `${baseName}.${ext}`,
    mimeType:
      params.mode === "audio" ? "audio/mpeg" : params.mode === "image" ? "image/jpeg" : "video/mp4",
    tempDir,
    createdAt: Date.now(),
  };
  jobs.set(id, job);

  void executeJob(job, params).catch((err) => {
    job.status = "error";
    job.errorMessage = err instanceof Error ? err.message : "Download job failed.";
    job.stageMessage = job.errorMessage;
  });

  return job;
}

async function executeJob(
  job: MediaDownloadJob,
  params: {
    pageUrl: string;
    streamUrl?: string;
    mode: "video" | "audio" | "image";
    title: string;
    maxHeight?: number;
    cookiesTxt?: string;
    customMirrorUrl?: string;
  }
): Promise<void> {
  const dir = job.tempDir!;

  // Image cover download
  if (params.mode === "image") {
    const targetUrl = params.streamUrl || params.pageUrl;
    const check = isSafePublicUrl(targetUrl);
    if (!check.valid) throw new Error(check.reason || "Invalid image URL");
    job.status = "extracting";
    job.progressPct = 40;
    job.stageMessage = "Downloading cover image...";

    const res = await fetch(targetUrl, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
    });
    if (!res.ok) throw new Error(`Image fetch failed (${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 256) throw new Error("Downloaded image was empty or invalid.");

    const finalPath = path.join(dir, job.fileName);
    fs.writeFileSync(finalPath, buf);
    job.filePath = finalPath;
    job.fileSizeBytes = buf.length;
    job.codecSummary = "JPEG Image";
    job.status = "ready";
    job.progressPct = 100;
    job.stageMessage = "Verified and ready to save.";
    return;
  }

  const ytdlp = await resolveYtdlpCommand();
  const rawTemplate = path.join(dir, "raw.%(ext)s");
  let rawFilePath: string | null = null;

  // Stage 1: Extract via yt-dlp (preferred)
  job.status = "extracting";
  job.progressPct = 18;
  job.stageMessage = "Fetching best media quality...";

  if (ytdlp && isSafePublicUrl(params.pageUrl).valid) {
    let cookieFile: string | null = null;
    try {
      cookieFile = writeTempCookiesFile(params.cookiesTxt);
      const isYoutube = detectSocialPlatform(params.pageUrl) === "youtube";
      const formatFilter =
        params.mode === "audio"
          ? "bestaudio/best"
          : params.maxHeight
            ? `bv*[height<=${params.maxHeight}]+ba/b[height<=${params.maxHeight}]/bv*+ba/b`
            : "bv*[height<=1080]+ba/b[height<=1080]/bv*+ba/b";

      const args = [
        ...ytdlp.prefixArgs,
        "--js-runtimes",
        "node",
        "--no-warnings",
        "--no-playlist",
        ...(isYoutube ? ["--extractor-args", "youtube:player_client=android_vr,tv,ios,web"] : []),
        ...(cookieFile ? ["--cookies", cookieFile] : []),
        "-f",
        formatFilter,
        "-o",
        rawTemplate,
        params.pageUrl,
      ];

      const dlRes = await runCommandCapture(ytdlp.cmd, args, 150000);
      if (dlRes.code === 0) {
        const files = fs.readdirSync(dir).filter((f) => f.startsWith("raw."));
        if (files[0]) {
          rawFilePath = path.join(dir, files[0]);
        }
      }
    } catch {
      // Fallback to direct streamUrl download via ffmpeg/fetch
    } finally {
      if (cookieFile && fs.existsSync(cookieFile)) {
        fs.rmSync(cookieFile, { force: true });
      }
    }
  }

  let resolvedStreamUrl = params.streamUrl;
  if (
    !rawFilePath &&
    (!resolvedStreamUrl || resolvedStreamUrl === params.pageUrl) &&
    detectSocialPlatform(params.pageUrl) === "youtube"
  ) {
    try {
      const ytFallback = await extractYouTube(params.pageUrl, {
        customMirrorUrl: params.customMirrorUrl,
      });
      const candidate = ytFallback.streams.find((s) =>
        params.mode === "audio" ? s.isAudioOnly : !s.isAudioOnly && !s.isImage
      );
      if (candidate?.downloadUrl) {
        resolvedStreamUrl = candidate.downloadUrl;
      }
    } catch {
      // continue to error check
    }
  }

  // Fallback extraction using streamUrl (from Piped / Invidious / TikWM / Instagram / Facebook / Pinterest extractors)
  if (!rawFilePath && resolvedStreamUrl) {
    const check = isSafePublicUrl(resolvedStreamUrl);
    if (!check.valid) throw new Error(check.reason || "Invalid fallback stream URL.");

    job.progressPct = 35;
    job.stageMessage = "Fetching extracted stream source...";

    if (resolvedStreamUrl.toLowerCase().includes(".m3u8")) {
      const m3u8Out = path.join(dir, "raw_hls.mp4");
      const ff = await runCommandCapture(
        "ffmpeg",
        ["-y", "-i", resolvedStreamUrl, "-c", "copy", "-bsf:a", "aac_adtstoasc", m3u8Out],
        120000
      );
      if (ff.code === 0 && fs.existsSync(m3u8Out)) {
        rawFilePath = m3u8Out;
      }
    } else {
      const upstream = await fetch(resolvedStreamUrl, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        },
        redirect: "follow",
      });
      if (!upstream.ok) {
        throw new Error(`Upstream media stream returned HTTP ${upstream.status}.`);
      }
      const ctype = (upstream.headers.get("content-type") || "").toLowerCase();
      if (ctype.includes("text/html")) {
        throw new Error("Upstream link returned an HTML login/challenge page instead of video bytes.");
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.length < 4096) {
        throw new Error("Upstream stream returned an empty or truncated file.");
      }
      const rawDl = path.join(dir, "raw.bin");
      fs.writeFileSync(rawDl, buf);
      rawFilePath = rawDl;
    }
  }

  if (!rawFilePath || !fs.existsSync(rawFilePath)) {
    throw new Error(
      "Could not fetch a downloadable stream from this link. For restricted YouTube videos, upload a cookies file or enter an alternate mirror link."
    );
  }

  // Stage 2: Normalize to Universal MP4 (H.264 + AAC +faststart) or MP3
  job.status = "encoding";
  job.progressPct = 62;
  const finalPath = path.join(dir, job.fileName);

  if (params.mode === "audio") {
    job.stageMessage = "Encoding universal MP3 audio...";
    const enc = await runCommandCapture(
      "ffmpeg",
      ["-y", "-i", rawFilePath, "-vn", "-c:a", "libmp3lame", "-b:a", "192k", finalPath],
      120000
    );
    if (enc.code !== 0) throw new Error(`Audio encoding failed: ${enc.stderr.slice(-240)}`);
  } else {
    const probe = await probeMediaFile(rawFilePath);
    if (!probe.hasVideo) {
      throw new Error("Extracted stream does not contain a valid video track.");
    }

    const isAlreadyUniversal =
      probe.vCodec === "h264" &&
      (probe.pixFmt === "yuv420p" || probe.pixFmt === "") &&
      (!probe.hasAudio || probe.aCodec === "aac");

    if (isAlreadyUniversal) {
      job.stageMessage = "Packaging universal MP4...";
      const remux = await runCommandCapture(
        "ffmpeg",
        ["-y", "-i", rawFilePath, "-c", "copy", "-movflags", "+faststart", finalPath],
        90000
      );
      if (remux.code !== 0) {
        throw new Error(`MP4 packaging failed: ${remux.stderr.slice(-240)}`);
      }
    } else {
      job.stageMessage = "Optimizing video for all phones & computers...";
      const transcode = await runCommandCapture(
        "ffmpeg",
        [
          "-y",
          "-i",
          rawFilePath,
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          "22",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          "-b:a",
          "192k",
          "-movflags",
          "+faststart",
          finalPath,
        ],
        180000
      );
      if (transcode.code !== 0) {
        throw new Error(`Universal MP4 conversion failed: ${transcode.stderr.slice(-240)}`);
      }
    }
  }

  // Stage 3: Verify Output Integrity before returning to user
  job.status = "verifying";
  job.progressPct = 92;
  job.stageMessage = "Checking file integrity...";

  if (!fs.existsSync(finalPath)) {
    throw new Error("Final video file is missing after processing.");
  }
  const stat = fs.statSync(finalPath);
  if (stat.size < 4096) {
    throw new Error("Encoded output file was unexpectedly small or empty.");
  }

  const finalProbe = await probeMediaFile(finalPath);
  if (params.mode === "video" && !finalProbe.hasVideo) {
    throw new Error("Output MP4 verification failed: missing video stream.");
  }
  if (params.mode === "audio" && !finalProbe.hasAudio) {
    throw new Error("Output MP3 verification failed: missing audio stream.");
  }

  // Remove raw intermediate file to keep disk clean
  if (rawFilePath !== finalPath && fs.existsSync(rawFilePath)) {
    fs.rmSync(rawFilePath, { force: true });
  }

  job.filePath = finalPath;
  job.fileSizeBytes = stat.size;
  job.codecSummary =
    params.mode === "audio"
      ? `MP3 · ${Math.round(finalProbe.durationSec)}s`
      : `${finalProbe.vCodec.toUpperCase()}${finalProbe.hasAudio ? ` / ${finalProbe.aCodec.toUpperCase()}` : ""} · ${finalProbe.width}×${finalProbe.height}`;
  job.status = "ready";
  job.progressPct = 100;
  job.stageMessage = "Verified and ready to save.";
}
