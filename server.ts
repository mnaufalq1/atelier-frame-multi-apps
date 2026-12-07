import "dotenv/config";
import express, { type Request, type Response } from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import fs from "fs";
import os from "os";
import { spawn } from "child_process";
import { fileURLToPath } from "url";
import { GoogleGenAI, Type } from "@google/genai";
import { isSafePublicUrl } from "./server/socialExtractor.ts";
import {
  getMediaJob,
  inspectMediaUnified,
  startMediaDownloadJob,
  type MediaDownloadJob,
} from "./server/mediaPipeline.ts";
import type { MediaDownloadJobStatus, SocialPlatform } from "./src/types/studio.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === "production";

function resolveApiKey(req: Request): { key: string | null; source: "custom" | "env" | "none" } {
  const headerKey = req.header("x-gemini-api-key")?.trim();
  if (headerKey && headerKey.length > 8) {
    return { key: headerKey, source: "custom" };
  }
  const envKey = process.env.GEMINI_API_KEY?.trim();
  if (envKey && envKey !== "MY_GEMINI_API_KEY" && envKey.length > 8) {
    return { key: envKey, source: "env" };
  }
  return { key: null, source: "none" };
}

function createAiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function extractErrorDetails(err: unknown): { status: number; code: string; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes("403") || raw.includes("PERMISSION_DENIED")) {
    return {
      status: 403,
      code: "PERMISSION_DENIED",
      message: "Kode API tidak memiliki izin atau akses penagihan untuk model ini. Periksa kode API di Pengaturan AI.",
    };
  }
  if (raw.includes("400") || raw.includes("API_KEY_INVALID")) {
    return {
      status: 400,
      code: "INVALID_API_KEY",
      message: "Kode API Gemini tidak valid. Periksa kembali kode API di Pengaturan AI.",
    };
  }
  if (raw.includes("429") || raw.includes("RESOURCE_EXHAUSTED")) {
    return {
      status: 429,
      code: "QUOTA_EXHAUSTED",
      message: "Batas penggunaan atau kuota kode API tercapai. Coba lagi sebentar atau pilih model Cepat.",
    };
  }
  if (raw.includes("404") || raw.includes("NOT_FOUND")) {
    return {
      status: 404,
      code: "MODEL_NOT_FOUND",
      message: "Model AI yang dipilih tidak ditemukan atau tidak didukung. Pilih model lain di Pengaturan AI.",
    };
  }
  return { status: 500, code: "AI_ERROR", message: raw || "Terjadi kesalahan layanan AI." };
}

function resolveTextModel(raw: unknown): "gemini-4-hydrogen" | "gemini-4-neon" {
  return raw === "gemini-4-neon" ? "gemini-4-neon" : "gemini-4-hydrogen";
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "150mb" }));

  // Allow optional remote/LAN Companion Server access from installed desktop & mobile APK apps
  app.use((req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-gemini-api-key");
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: "atelier-frame-companion",
      version: "2.0.0",
    });
  });

  // 1. Health & Key Verification
  app.post("/api/ai/health", async (req: Request, res: Response) => {
    const { key, source } = resolveApiKey(req);
    if (!key) {
      res.status(400).json({
        ok: false,
        source,
        code: "MISSING_API_KEY",
        message: "Kode API Gemini belum tersedia. Masukkan kode API Anda di Pengaturan AI.",
      });
      return;
    }

    const requestedModel = resolveTextModel(req.body?.model);
    try {
      const ai = createAiClient(key);
      const result = await ai.models.generateContent({
        model: requestedModel,
        contents: "Reply with exactly: OK",
      });
      res.json({
        ok: true,
        source,
        model: requestedModel,
        reply: (result.text ?? "OK").trim(),
        message:
          source === "custom"
            ? `Terhubung menggunakan kode API kustom Anda (${requestedModel}).`
            : `Terhubung melalui server studio bawaan (${requestedModel}).`,
      });
    } catch (err) {
      const details = extractErrorDetails(err);
      res.status(details.status).json({
        ok: false,
        source,
        code: details.code,
        message: details.message,
      });
    }
  });

  // 2. Contextual AI Studio Assistant, Smart Task Router & OCR/Grading Advisor
  app.post("/api/ai/analyze", async (req: Request, res: Response) => {
    const { key } = resolveApiKey(req);
    if (!key) {
      res.status(400).json({
        code: "MISSING_API_KEY",
        error: "Kode API Gemini belum tersedia. Buka Pengaturan AI untuk memasukkan kode API Anda.",
      });
      return;
    }

    const { prompt, contextTool, imageBase64, mimeType, fileMeta, preferredModel } = req.body ?? {};
    const validTextModel = resolveTextModel(preferredModel);
    try {
      const ai = createAiClient(key);
      const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [];

      if (typeof imageBase64 === "string" && imageBase64.length > 0) {
        const cleanBase64 = imageBase64.includes(",") ? imageBase64.split(",")[1] : imageBase64;
        parts.push({
          inlineData: {
            data: cleanBase64,
            mimeType: typeof mimeType === "string" ? mimeType : "image/jpeg",
          },
        });
      }

      const instructionPrompt = [
        `Active studio context: ${contextTool || "dashboard"}.`,
        fileMeta ? `File metadata: ${JSON.stringify(fileMeta)}` : "",
        `User request: ${prompt || "Analyze this media and suggest optimal creative adjustments."}`,
        "Respond in concise, practical studio language. Pick the best matching toolId from: photo-hd, bg-eraser, photo-studio, photo-convert, wa-sticker, video-studio, video-convert, video-downloader, pdf-maker, file-optimizer.",
      ]
        .filter(Boolean)
        .join("\n");

      parts.push({ text: instructionPrompt });

      const response = await ai.models.generateContent({
        model: validTextModel,
        contents: { parts },
        config: {
          systemInstruction:
            "You are a senior multimedia post-production engineer inside Atelier Frame (a desktop and mobile studio). Give crisp, actionable technical advice, accurate OCR extraction when asked, and realistic adjustment values.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              recommendedTool: {
                type: Type.STRING,
                description: "One of: photo-hd, bg-eraser, photo-studio, photo-convert, wa-sticker, video-studio, video-convert, video-downloader, pdf-maker, file-optimizer",
              },
              headline: { type: Type.STRING, description: "Short 4-7 word studio recommendation title." },
              summary: { type: Type.STRING, description: "Actionable 1-3 sentence technical recommendation or OCR output." },
              extractedText: { type: Type.STRING, description: "Visible text extracted from image/document if relevant, else empty string." },
              suggestedAdjustments: {
                type: Type.OBJECT,
                properties: {
                  exposure: { type: Type.NUMBER },
                  contrast: { type: Type.NUMBER },
                  saturation: { type: Type.NUMBER },
                  warmth: { type: Type.NUMBER },
                  sharpness: { type: Type.NUMBER },
                  quality: { type: Type.NUMBER },
                },
              },
            },
          },
        },
      });

      const parsed = JSON.parse((response.text ?? "{}").trim());
      res.json(parsed);
    } catch (err) {
      const details = extractErrorDetails(err);
      res.status(details.status).json({ code: details.code, error: details.message });
    }
  });

  // 3. AI Photo HD Restoration & AI Background Eraser
  app.post("/api/ai/image-edit", async (req: Request, res: Response) => {
    const { key } = resolveApiKey(req);
    if (!key) {
      res.status(400).json({
        code: "MISSING_API_KEY",
        error: "Kode API Gemini belum tersedia. Buka Pengaturan AI untuk memasukkan kode API Anda.",
      });
      return;
    }

    const { mode, imageBase64, mimeType, prompt, preferredModel, imageSize } = req.body ?? {};
    if (typeof imageBase64 !== "string" || !imageBase64) {
      res.status(400).json({ error: "Data gambar sumber diperlukan." });
      return;
    }

    const cleanBase64 = imageBase64.includes(",") ? imageBase64.split(",")[1] : imageBase64;
    const validModel =
      preferredModel === "gemini-nano-banana-2.1" || preferredModel === "gemini-3-pro-image"
        ? preferredModel
        : "gemini-3.1-flash-lite-image";

    let taskPrompt = typeof prompt === "string" && prompt.trim() ? prompt.trim() : "";
    if (!taskPrompt) {
      if (mode === "bg-eraser") {
        taskPrompt =
          "Isolate the primary foreground subject cleanly with crisp hair and edge fidelity, completely removing the original background and placing the subject onto a pure solid #FFFFFF studio backdrop with zero cast shadows so it can be cleanly matted.";
      } else if (mode === "wa-sticker") {
        taskPrompt =
          "Isolate the main subject cleanly as an expressive sticker-ready cutout on a pure solid white background, enhancing clarity and vibrant edges.";
      } else {
        taskPrompt =
          "Upscale and restore this photograph to crisp high-definition clarity: sharpen micro-details, skin/fabric/surface textures, remove compression artifacts and noise while strictly preserving the exact composition, colors, and identity of the original image.";
      }
    }

    try {
      const ai = createAiClient(key);
      const config =
        validModel === "gemini-nano-banana-2.1"
          ? {
              imageConfig: {
                imageSize: imageSize === "2K" || imageSize === "4K" ? imageSize : "1K",
              },
            }
          : undefined;

      const response = await ai.models.generateContent({
        model: validModel,
        contents: {
          parts: [
            {
              inlineData: {
                data: cleanBase64,
                mimeType: typeof mimeType === "string" ? mimeType : "image/jpeg",
              },
            },
            { text: taskPrompt },
          ],
        },
        ...(config ? { config } : {}),
      });

      let outputImageDataUrl: string | null = null;
      let notes = "";

      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          const outMime = part.inlineData.mimeType ?? "image/png";
          outputImageDataUrl = `data:${outMime};base64,${part.inlineData.data}`;
        } else if (part.text) {
          notes += part.text;
        }
      }

      if (!outputImageDataUrl) {
        res.status(502).json({
          code: "AI_EMPTY_IMAGE",
          error:
            notes ||
            "Model AI hanya mengembalikan teks tanpa gambar hasil. Coba foto lain atau gunakan mesin lokal.",
        });
        return;
      }

      res.json({
        imageDataUrl: outputImageDataUrl,
        modelUsed: validModel,
        notes: notes.trim(),
      });
    } catch (err) {
      const details = extractErrorDetails(err);
      res.status(details.status).json({ code: details.code, error: details.message });
    }
  });

  // 4. Multi-Platform Social & Pinterest Media Inspector (yt-dlp + extractors)
  app.post("/api/media/inspect", async (req: Request, res: Response) => {
    const rawUrl = typeof req.body?.url === "string" ? req.body.url.trim() : "";
    const platformHint = typeof req.body?.platform === "string" ? (req.body.platform as SocialPlatform) : "auto";
    const cookiesTxt =
      typeof req.body?.cookiesTxt === "string" ? req.body.cookiesTxt.slice(0, 250_000) : undefined;
    const rawMirror = typeof req.body?.customMirrorUrl === "string" ? req.body.customMirrorUrl.trim() : "";
    const mirrorCheck = rawMirror ? isSafePublicUrl(rawMirror) : { valid: false as const };
    const customMirrorUrl = mirrorCheck.valid && mirrorCheck.parsed ? mirrorCheck.parsed.toString() : undefined;

    const check = isSafePublicUrl(rawUrl);
    if (!check.valid || !check.parsed) {
      res.status(400).json({ error: check.reason });
      return;
    }

    try {
      const info = await inspectMediaUnified(check.parsed.toString(), platformHint, {
        cookiesTxt,
        customMirrorUrl,
      });
      res.json(info);
    } catch (err) {
      res.status(502).json({
        error: `Could not inspect URL: ${err instanceof Error ? err.message : "Network error"}`,
      });
    }
  });

  function sanitizeMediaJob(job: MediaDownloadJob): MediaDownloadJobStatus {
    return {
      id: job.id,
      status: job.status,
      progressPct: job.progressPct,
      stageMessage: job.stageMessage,
      fileName: job.fileName,
      mimeType: job.mimeType,
      fileSizeBytes: job.fileSizeBytes,
      codecSummary: job.codecSummary,
      errorMessage: job.errorMessage,
    };
  }

  // 4b. Staged Verified Media Download Job (yt-dlp + FFmpeg Universal H.264/AAC + ffprobe)
  app.post("/api/media/jobs", (req: Request, res: Response) => {
    const pageUrl = typeof req.body?.pageUrl === "string" ? req.body.pageUrl.trim() : "";
    const streamUrl = typeof req.body?.streamUrl === "string" ? req.body.streamUrl.trim() : undefined;
    const rawMode = req.body?.mode;
    const mode: "video" | "audio" | "image" =
      rawMode === "audio" || rawMode === "image" ? rawMode : "video";
    const title = typeof req.body?.title === "string" ? req.body.title.trim() : "atelier_video";
    const maxHeight =
      typeof req.body?.maxHeight === "number" && Number.isFinite(req.body.maxHeight)
        ? Math.max(144, Math.min(2160, Math.round(req.body.maxHeight)))
        : undefined;
    const cookiesTxt =
      typeof req.body?.cookiesTxt === "string" ? req.body.cookiesTxt.slice(0, 250_000) : undefined;
    const rawMirror = typeof req.body?.customMirrorUrl === "string" ? req.body.customMirrorUrl.trim() : "";
    const mirrorCheck = rawMirror ? isSafePublicUrl(rawMirror) : { valid: false as const };
    const customMirrorUrl = mirrorCheck.valid && mirrorCheck.parsed ? mirrorCheck.parsed.toString() : undefined;

    const pageCheck = isSafePublicUrl(pageUrl);
    if (!pageCheck.valid || !pageCheck.parsed) {
      res.status(400).json({ error: pageCheck.reason || "Invalid media page URL." });
      return;
    }

    let safeStreamUrl: string | undefined;
    if (streamUrl) {
      const streamCheck = isSafePublicUrl(streamUrl);
      if (streamCheck.valid && streamCheck.parsed) {
        safeStreamUrl = streamCheck.parsed.toString();
      }
    }

    const job = startMediaDownloadJob({
      pageUrl: pageCheck.parsed.toString(),
      streamUrl: safeStreamUrl,
      mode,
      title,
      maxHeight,
      cookiesTxt,
      customMirrorUrl,
    });
    res.status(202).json({ job: sanitizeMediaJob(job) });
  });

  app.get("/api/media/jobs/:jobId", (req: Request, res: Response) => {
    const job = getMediaJob(String(req.params.jobId || ""));
    if (!job) {
      res.status(404).json({ error: "Media job not found or expired." });
      return;
    }
    res.json({ job: sanitizeMediaJob(job) });
  });

  app.get("/api/media/jobs/:jobId/file", (req: Request, res: Response) => {
    const job = getMediaJob(String(req.params.jobId || ""));
    if (!job) {
      res.status(404).json({ error: "Media job not found or expired." });
      return;
    }
    if (job.status !== "ready" || !job.filePath || !fs.existsSync(job.filePath)) {
      res.status(409).json({
        error: job.errorMessage || "Media file is not ready yet.",
        status: job.status,
      });
      return;
    }

    const stat = fs.statSync(job.filePath);
    const total = stat.size;
    const isPreview = req.query.preview === "1";
    const safeFileName = job.fileName.replace(/[^a-zA-Z0-9._-]/g, "_");

    res.setHeader("Content-Type", job.mimeType || "video/mp4");
    res.setHeader("Accept-Ranges", "bytes");
    if (!isPreview) {
      res.setHeader("Content-Disposition", `attachment; filename="${safeFileName}"`);
    }

    const rangeHeader = req.headers.range;
    if (rangeHeader && rangeHeader.startsWith("bytes=")) {
      const parts = rangeHeader.replace("bytes=", "").split("-");
      const start = Math.max(0, Number.parseInt(parts[0] || "0", 10) || 0);
      const end = parts[1]
        ? Math.min(total - 1, Number.parseInt(parts[1], 10) || total - 1)
        : total - 1;
      if (start >= total || start > end) {
        res.status(416).setHeader("Content-Range", `bytes */${total}`).end();
        return;
      }
      const chunkSize = end - start + 1;
      res.status(206);
      res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
      res.setHeader("Content-Length", String(chunkSize));
      fs.createReadStream(job.filePath, { start, end }).pipe(res);
      return;
    }

    res.status(200);
    res.setHeader("Content-Length", String(total));
    fs.createReadStream(job.filePath).pipe(res);
  });

  // 5. Safe Stream Proxy Preview (for inline pre-download preview & cover thumbnails)
  app.get("/api/media/proxy-download", async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === "string" ? req.query.url.trim() : "";
    const filename =
      typeof req.query.filename === "string"
        ? req.query.filename.replace(/[^a-zA-Z0-9._-]/g, "_")
        : "atelier_media.mp4";
    const isPreview = req.query.preview === "1";
    const isHls = req.query.hls === "1" || rawUrl.toLowerCase().includes(".m3u8");

    const check = isSafePublicUrl(rawUrl);
    if (!check.valid || !check.parsed) {
      res.status(400).json({ error: check.reason });
      return;
    }

    if (isHls) {
      res.setHeader("Content-Type", "video/mp4");
      if (!isPreview) {
        res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      }
      const ff = spawn("ffmpeg", [
        "-y",
        "-i",
        check.parsed.toString(),
        "-c",
        "copy",
        "-bsf:a",
        "aac_adtstoasc",
        "-movflags",
        "frag_keyframe+empty_moov",
        "-f",
        "mp4",
        "pipe:1",
      ]);
      ff.stdout.pipe(res);
      ff.on("error", () => {
        if (!res.headersSent) res.status(502).json({ error: "HLS remux failed." });
      });
      req.on("close", () => {
        if (!ff.killed) ff.kill("SIGKILL");
      });
      return;
    }

    try {
      const targetHost = check.parsed.hostname.toLowerCase();
      const upstreamHeaders: Record<string, string> = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      };
      if (
        targetHost.includes("tiktok") ||
        targetHost.includes("muscdn") ||
        targetHost.includes("byteoversea") ||
        targetHost.includes("ibytedtos")
      ) {
        upstreamHeaders["Referer"] = "https://www.tiktok.com/";
        upstreamHeaders["Origin"] = "https://www.tiktok.com";
      } else if (targetHost.includes("instagram") || targetHost.includes("cdninstagram")) {
        upstreamHeaders["Referer"] = "https://www.instagram.com/";
      } else if (targetHost.includes("fbcdn") || targetHost.includes("facebook")) {
        upstreamHeaders["Referer"] = "https://www.facebook.com/";
      } else if (targetHost.includes("pinimg") || targetHost.includes("pinterest")) {
        upstreamHeaders["Referer"] = "https://www.pinterest.com/";
      }
      if (req.headers.range) {
        upstreamHeaders["Range"] = String(req.headers.range);
      }

      const upstream = await fetch(check.parsed.toString(), {
        headers: upstreamHeaders,
        redirect: "follow",
      });
      if (!upstream.ok || !upstream.body) {
        res.status(upstream.status || 502).json({ error: "Upstream stream unavailable." });
        return;
      }

      const contentType = upstream.headers.get("content-type") || "application/octet-stream";
      if (contentType.toLowerCase().includes("text/html")) {
        res.status(502).json({ error: "Upstream URL returned an HTML page instead of a media stream." });
        return;
      }
      const contentLength = upstream.headers.get("content-length");
      const contentRange = upstream.headers.get("content-range");
      const acceptRanges = upstream.headers.get("accept-ranges");

      res.status(upstream.status);
      res.setHeader("Content-Type", contentType);
      if (!isPreview) {
        res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      }
      if (contentLength) res.setHeader("Content-Length", contentLength);
      if (contentRange) res.setHeader("Content-Range", contentRange);
      if (acceptRanges) res.setHeader("Accept-Ranges", acceptRanges);

      const reader = upstream.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) res.write(Buffer.from(value));
      }
      res.end();
    } catch (err) {
      if (!res.headersSent) {
        res.status(502).json({ error: err instanceof Error ? err.message : "Download failed." });
      }
    }
  });

  app.post("/api/media/transcode", async (req: Request, res: Response) => {
    const base64Data = typeof req.body?.base64Data === "string" ? req.body.base64Data : "";
    const targetFormat = req.body?.targetFormat === "webm" ? "webm" : "mp4";
    const bitrateKbps = Math.min(35000, Math.max(500, Number(req.body?.bitrateKbps) || 7500));
    const fps = Number(req.body?.fps) === 60 ? 60 : 30;
    const rawExactDur = Number(req.body?.exactDurationSec);
    const exactDurationSec =
      Number.isFinite(rawExactDur) && rawExactDur > 0.1 && rawExactDur < 7200
        ? rawExactDur.toFixed(3)
        : null;

    if (!base64Data.trim()) {
      res.status(400).json({ error: "Missing video payload." });
      return;
    }

    const cleanB64 = base64Data.includes("base64,") ? base64Data.split("base64,").pop() || "" : base64Data;
    const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const inPath = path.join(os.tmpdir(), `atelier_in_${stamp}.webm`);
    const outPath = path.join(os.tmpdir(), `atelier_out_${stamp}.${targetFormat}`);

    try {
      fs.writeFileSync(inPath, Buffer.from(cleanB64, "base64"));
      const maxRateKbps = Math.round(bitrateKbps * 1.4);
      const bufSizeKbps = bitrateKbps * 2;
      const args =
        targetFormat === "mp4"
          ? [
              "-y",
              "-fflags",
              "+genpts",
              "-i",
              inPath,
              "-r",
              String(fps),
              "-vsync",
              "cfr",
              "-c:v",
              "libx264",
              "-preset",
              "veryfast",
              "-pix_fmt",
              "yuv420p",
              "-b:v",
              `${bitrateKbps}k`,
              "-maxrate",
              `${maxRateKbps}k`,
              "-bufsize",
              `${bufSizeKbps}k`,
              "-c:a",
              "aac",
              "-b:a",
              "192k",
              "-ar",
              "48000",
              ...(exactDurationSec ? ["-t", exactDurationSec] : []),
              "-shortest",
              "-movflags",
              "+faststart",
              outPath,
            ]
          : [
              "-y",
              "-fflags",
              "+genpts",
              "-i",
              inPath,
              "-r",
              String(fps),
              "-vsync",
              "cfr",
              "-b:v",
              `${bitrateKbps}k`,
              "-maxrate",
              `${maxRateKbps}k`,
              "-bufsize",
              `${bufSizeKbps}k`,
              ...(exactDurationSec ? ["-t", exactDurationSec] : []),
              "-shortest",
              outPath,
            ];

      await new Promise<void>((resolve, reject) => {
        const ff = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
        let errText = "";
        ff.stderr.on("data", (chunk: Buffer) => {
          errText += chunk.toString();
        });
        ff.on("error", (e) => reject(new Error(`FFmpeg unavailable on server: ${e.message}`)));
        ff.on("close", (code) => {
          if (code === 0 && fs.existsSync(outPath)) {
            resolve();
          } else {
            reject(new Error(errText.slice(-300) || `FFmpeg exited with code ${code}`));
          }
        });
      });

      const outBuf = fs.readFileSync(outPath);
      const mimeType = targetFormat === "mp4" ? "video/mp4" : "video/webm";
      res.json({
        dataUrl: `data:${mimeType};base64,${outBuf.toString("base64")}`,
        mimeType,
        fileSizeBytes: outBuf.length,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Server video transcode failed.",
      });
    } finally {
      try {
        if (fs.existsSync(inPath)) fs.unlinkSync(inPath);
      } catch {
        // ignore cleanup error
      }
      try {
        if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
      } catch {
        // ignore cleanup error
      }
    }
  });

  // Vite dev middleware or production static serving
  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("/{*path}", (_req, res) => {
      const indexFile = path.join(distDir, "index.html");
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send("Build not found. Run npm run build.");
      }
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Atelier Frame studio server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
