import { Ytdl, type VideoFormat } from "@distube/ytdl-core";
import type { InspectedVideoInfo, InspectedVideoStream, SocialPlatform } from "../src/types/studio.ts";

const ytdlClient = new Ytdl();

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MOBILE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1";

export function isSafePublicUrl(rawUrl: string): { valid: boolean; parsed?: URL; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: "Invalid URL format." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { valid: false, reason: "Only HTTP and HTTPS URLs are supported." };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.endsWith(".local") ||
    host.startsWith("127.") ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    host === "169.254.169.254"
  ) {
    return { valid: false, reason: "Private or local network addresses are not permitted." };
  }
  return { valid: true, parsed };
}

export function detectSocialPlatform(urlStr: string): SocialPlatform {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    if (host.includes("youtube.com") || host.includes("youtu.be")) return "youtube";
    if (host.includes("tiktok.com")) return "tiktok";
    if (host.includes("instagram.com") || host.includes("instagr.am")) return "instagram";
    if (host.includes("facebook.com") || host.includes("fb.watch") || host === "fb.com" || host.endsWith(".fb.com")) {
      return "facebook";
    }
    if (host.includes("pinterest.") || host === "pin.it") return "pinterest";
  } catch {
    // ignore
  }
  return "direct";
}

function unescapeJsonUrl(raw: string): string {
  return raw
    .replace(/\\u002F/gi, "/")
    .replace(/\\u0026/gi, "&")
    .replace(/\\\//g, "/")
    .replace(/&amp;/g, "&");
}

function getMetaTag(html: string, prop: string): string | null {
  const re1 = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`, "i");
  const m1 = html.match(re1);
  if (m1) return unescapeJsonUrl(m1[1]);
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`, "i");
  const m2 = html.match(re2);
  return m2 ? unescapeJsonUrl(m2[1]) : null;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 12000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal, redirect: "follow" });
  } finally {
    clearTimeout(timer);
  }
}

// 1. PINTEREST EXTRACTOR
async function extractPinterest(url: string): Promise<InspectedVideoInfo> {
  const res = await fetchWithTimeout(url, {
    headers: {
      "User-Agent": BROWSER_UA,
      "Accept-Language": "en-US,en;q=0.9",
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    },
  });
  const finalUrl = res.url || url;
  const html = await res.text();
  const host = new URL(finalUrl).hostname;

  const title =
    getMetaTag(html, "og:title") ||
    html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim() ||
    "Pinterest Pin Media";
  let thumbnail = getMetaTag(html, "og:image");
  const streams: InspectedVideoStream[] = [];
  const seenUrls = new Set<string>();

  const pushStream = (s: InspectedVideoStream) => {
    if (!s.downloadUrl || seenUrls.has(s.downloadUrl)) return;
    seenUrls.add(s.downloadUrl);
    streams.push(s);
  };

  // Strategy A: Parse __PWS_DATA__ or embedded JSON script tags for video_list
  const jsonBlocks = Array.from(
    html.matchAll(/<script[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi)
  ).map((m) => m[1]);

  const walkPinterestObj = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walkPinterestObj(item);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (obj.video_list && typeof obj.video_list === "object") {
      const vlist = obj.video_list as Record<string, { url?: string; width?: number; height?: number }>;
      for (const [key, val] of Object.entries(vlist)) {
        if (val?.url && typeof val.url === "string") {
          const isHls = val.url.includes(".m3u8");
          const quality = val.height ? `${val.height}p` : key.replace("V_", "");
          pushStream({
            label: isHls ? `Pinterest Video (${quality} HLS → MP4)` : `Pinterest Video (${quality} MP4)`,
            format: "MP4",
            quality,
            sizeBytes: null,
            downloadUrl: val.url,
            mimeType: "video/mp4",
            isHls,
          });
        }
      }
    }
    if (obj.images && typeof obj.images === "object") {
      const imgs = obj.images as Record<string, { url?: string }>;
      const origUrl = imgs.orig?.url || imgs["736x"]?.url;
      if (origUrl && !thumbnail) thumbnail = origUrl;
    }
    for (const v of Object.values(obj)) {
      if (v && typeof v === "object") walkPinterestObj(v);
    }
  };

  for (const block of jsonBlocks) {
    try {
      walkPinterestObj(JSON.parse(block));
    } catch {
      // skip invalid json
    }
  }

  // Strategy B: Regex scan for v.pinimg.com / v1.pinimg.com mp4 & m3u8
  const pinVideoMatches = Array.from(
    html.matchAll(/https?:\/\/v\d*\.pinimg\.com\/videos\/[^"'\\\s<>]+?\.(?:mp4|m3u8)(?:\?[^"'\\\s<>]*)?/gi)
  ).map((m) => unescapeJsonUrl(m[0]));

  for (const vUrl of pinVideoMatches) {
    const isHls = vUrl.includes(".m3u8");
    pushStream({
      label: isHls ? "Pinterest HLS Stream (Remux to MP4)" : "Pinterest Direct MP4",
      format: "MP4",
      quality: vUrl.includes("720p") ? "720p" : "HD",
      sizeBytes: null,
      downloadUrl: vUrl,
      mimeType: "video/mp4",
      isHls,
    });
  }

  const ogVideo = getMetaTag(html, "og:video:secure_url") || getMetaTag(html, "og:video");
  if (ogVideo) {
    pushStream({
      label: "Pinterest Pin Video",
      format: "MP4",
      quality: "HD",
      sizeBytes: null,
      downloadUrl: ogVideo,
      mimeType: "video/mp4",
      isHls: ogVideo.includes(".m3u8"),
    });
  }

  // Prioritize direct MP4 before HLS
  streams.sort((a, b) => Number(Boolean(a.isHls)) - Number(Boolean(b.isHls)));

  if (thumbnail) {
    pushStream({
      label: "Pin Cover Image (Original)",
      format: "JPG",
      quality: "Original",
      sizeBytes: null,
      downloadUrl: thumbnail,
      mimeType: "image/jpeg",
      isImage: true,
    });
  }

  return {
    platform: "pinterest",
    title,
    sourceHost: host,
    thumbnailUrl: thumbnail,
    isDirectStream: false,
    streams,
    note:
      streams.some((s) => !s.isImage)
        ? "Pinterest video pin extracted and ready for preview & MP4 download."
        : "This Pinterest link appears to be a static image pin or requires login; cover image extracted.",
  };
}

// 2. TIKTOK EXTRACTOR
async function extractTikTok(url: string): Promise<InspectedVideoInfo> {
  // Follow short links (vt.tiktok.com / vm.tiktok.com)
  let resolvedUrl = url;
  try {
    const head = await fetchWithTimeout(url, { method: "GET", headers: { "User-Agent": BROWSER_UA } }, 8000);
    if (head.url) resolvedUrl = head.url;
  } catch {
    // proceed with original url
  }

  const streams: InspectedVideoStream[] = [];
  let title = "TikTok Video";
  let author: string | undefined;
  let durationSec: number | undefined;
  let thumbnailUrl: string | null = null;

  // Strategy A: TikWM public extraction API
  try {
    const apiRes = await fetchWithTimeout(
      `https://www.tikwm.com/api/?url=${encodeURIComponent(resolvedUrl)}&hd=1`,
      { headers: { Accept: "application/json", "User-Agent": BROWSER_UA } },
      10000
    );
    const json = (await apiRes.json()) as {
      code?: number;
      data?: {
        title?: string;
        cover?: string;
        duration?: number;
        hdplay?: string;
        play?: string;
        wmplay?: string;
        music?: string;
        size?: number;
        hd_size?: number;
        author?: { nickname?: string; unique_id?: string };
      };
    };

    if (json.code === 0 && json.data) {
      const d = json.data;
      title = d.title?.trim() || title;
      author = d.author?.nickname || d.author?.unique_id;
      durationSec = d.duration;
      thumbnailUrl = d.cover || null;

      if (d.hdplay) {
        streams.push({
          label: "TikTok HD MP4 (No Watermark)",
          format: "MP4",
          quality: "HD",
          sizeBytes: d.hd_size || null,
          downloadUrl: d.hdplay,
          mimeType: "video/mp4",
        });
      }
      if (d.play && d.play !== d.hdplay) {
        streams.push({
          label: "TikTok Standard MP4 (No Watermark)",
          format: "MP4",
          quality: "SD",
          sizeBytes: d.size || null,
          downloadUrl: d.play,
          mimeType: "video/mp4",
        });
      }
      if (d.music) {
        streams.push({
          label: "TikTok Original Sound (MP3)",
          format: "MP3",
          quality: "Audio",
          sizeBytes: null,
          downloadUrl: d.music,
          mimeType: "audio/mpeg",
          isAudioOnly: true,
        });
      }
    }
  } catch {
    // Fallback to HTML + oEmbed
  }

  // Strategy B: Fallback to TikTok oEmbed + HTML hydration
  if (streams.length === 0) {
    try {
      const oembedRes = await fetchWithTimeout(
        `https://www.tiktok.com/oembed?url=${encodeURIComponent(resolvedUrl)}`,
        {},
        7000
      );
      if (oembedRes.ok) {
        const oe = (await oembedRes.json()) as { title?: string; author_name?: string; thumbnail_url?: string };
        title = oe.title || title;
        author = oe.author_name || author;
        thumbnailUrl = oe.thumbnail_url || thumbnailUrl;
      }
    } catch {
      // ignore
    }

    try {
      const pageRes = await fetchWithTimeout(resolvedUrl, { headers: { "User-Agent": BROWSER_UA } });
      const html = await pageRes.text();
      const playMatches = Array.from(
        html.matchAll(/"(?:playAddr|downloadAddr)"\s*:\s*"([^"]+)"/g)
      ).map((m) => unescapeJsonUrl(m[1]));

      if (playMatches[0]) {
        streams.push({
          label: "TikTok Direct MP4",
          format: "MP4",
          quality: "HD",
          sizeBytes: null,
          downloadUrl: playMatches[0],
          mimeType: "video/mp4",
        });
      }
    } catch {
      // ignore
    }
  }

  return {
    platform: "tiktok",
    title,
    author,
    durationSec,
    sourceHost: "tiktok.com",
    thumbnailUrl,
    isDirectStream: false,
    streams,
    note:
      streams.length > 0
        ? "TikTok video & audio streams ready without watermark."
        : "Could not load the TikTok video from this link. Try copying the full video URL directly.",
  };
}

// 3. YOUTUBE EXTRACTOR (Piped + Invidious + ytdl-core + oEmbed + Cover)
function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    if (u.hostname.includes("youtu.be")) {
      const seg = u.pathname.split("/").filter(Boolean)[0];
      return seg ? seg.slice(0, 16) : null;
    }
    const v = u.searchParams.get("v");
    if (v) return v.slice(0, 16);
    const m = u.pathname.match(/\/(?:shorts|embed|live|v)\/([a-zA-Z0-9_-]{6,16})/);
    if (m) return m[1];
  } catch {
    // ignore
  }
  return null;
}

const DEFAULT_PIPED_APIS = [
  "https://pipedapi.kavin.rocks",
  "https://api.piped.private.coffee",
  "https://pipedapi.ducks.party",
  "https://pipedapi.syncpundit.io",
  "https://pipedapi-libre.kavin.rocks",
];

const DEFAULT_INVIDIOUS_APIS = [
  "https://inv.nadeko.net",
  "https://invidious.nerdvpn.de",
  "https://yewtu.be",
  "https://invidious.jing.rocks",
];

async function tryPipedVideo(
  apiBase: string,
  videoId: string
): Promise<{
  title?: string;
  author?: string;
  durationSec?: number;
  thumbnailUrl?: string;
  streams: InspectedVideoStream[];
} | null> {
  const clean = apiBase.replace(/\/$/, "");
  const res = await fetchWithTimeout(`${clean}/streams/${encodeURIComponent(videoId)}`, {
    headers: { Accept: "application/json", "User-Agent": BROWSER_UA },
  }, 4200);
  if (!res.ok) return null;
  const json = (await res.json()) as {
    title?: string;
    uploader?: string;
    duration?: number;
    thumbnailUrl?: string;
    videoStreams?: Array<{
      url?: string;
      format?: string;
      quality?: string;
      height?: number;
      videoOnly?: boolean;
      mimeType?: string;
      contentLength?: number;
    }>;
    audioStreams?: Array<{
      url?: string;
      format?: string;
      bitrate?: number;
      mimeType?: string;
      contentLength?: number;
    }>;
  };
  const vList = (json.videoStreams || []).filter((v) => v.url && v.videoOnly === false);
  const vAdapt = (json.videoStreams || []).filter((v) => v.url && v.height);
  const chosenVideos = vList.length > 0 ? vList : vAdapt;
  const streams: InspectedVideoStream[] = [];
  const seenQ = new Set<string>();

  for (const v of chosenVideos.sort((a, b) => (b.height || 0) - (a.height || 0))) {
    const q = v.quality || (v.height ? `${v.height}p` : "HD");
    if (seenQ.has(q) || !v.url) continue;
    seenQ.add(q);
    streams.push({
      label: `Universal MP4 (${q} · H.264 + AAC)`,
      format: "MP4",
      quality: q,
      maxHeight: v.height || undefined,
      mode: "video",
      sizeBytes: v.contentLength || null,
      downloadUrl: v.url,
      mimeType: "video/mp4",
    });
    if (streams.length >= 3) break;
  }

  const bestAudio = (json.audioStreams || [])
    .filter((a) => a.url)
    .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
  if (bestAudio?.url) {
    streams.push({
      label: "Audio Only (MP3 192kbps)",
      format: "MP3",
      quality: "192k",
      mode: "audio",
      sizeBytes: bestAudio.contentLength || null,
      downloadUrl: bestAudio.url,
      mimeType: "audio/mpeg",
      isAudioOnly: true,
    });
  }

  if (streams.length === 0) return null;
  return {
    title: json.title,
    author: json.uploader,
    durationSec: json.duration,
    thumbnailUrl: json.thumbnailUrl,
    streams,
  };
}

async function tryInvidiousVideo(
  apiBase: string,
  videoId: string
): Promise<{
  title?: string;
  author?: string;
  durationSec?: number;
  thumbnailUrl?: string;
  streams: InspectedVideoStream[];
} | null> {
  const clean = apiBase.replace(/\/$/, "");
  const res = await fetchWithTimeout(`${clean}/api/v1/videos/${encodeURIComponent(videoId)}`, {
    headers: { Accept: "application/json", "User-Agent": BROWSER_UA },
  }, 4200);
  if (!res.ok) return null;
  const json = (await res.json()) as {
    title?: string;
    author?: string;
    lengthSeconds?: number;
    videoThumbnails?: Array<{ url?: string; quality?: string }>;
    formatStreams?: Array<{
      url?: string;
      qualityLabel?: string;
      container?: string;
      size?: string;
      type?: string;
    }>;
    adaptiveFormats?: Array<{
      url?: string;
      type?: string;
      bitrate?: string;
      clen?: string;
    }>;
  };

  const streams: InspectedVideoStream[] = [];
  for (const f of json.formatStreams || []) {
    if (!f.url) continue;
    const hMatch = (f.qualityLabel || "").match(/(\d+)p/);
    const maxHeight = hMatch ? Number(hMatch[1]) : undefined;
    streams.push({
      label: `Universal MP4 (${f.qualityLabel || "HD"} · H.264 + AAC)`,
      format: "MP4",
      quality: f.qualityLabel || "HD",
      maxHeight,
      mode: "video",
      sizeBytes: null,
      downloadUrl: f.url,
      mimeType: "video/mp4",
    });
  }

  const audioFormat = (json.adaptiveFormats || []).find(
    (a) => a.url && (a.type || "").startsWith("audio/")
  );
  if (audioFormat?.url) {
    streams.push({
      label: "Audio Only (MP3 192kbps)",
      format: "MP3",
      quality: "192k",
      mode: "audio",
      sizeBytes: audioFormat.clen ? Number(audioFormat.clen) : null,
      downloadUrl: audioFormat.url,
      mimeType: "audio/mpeg",
      isAudioOnly: true,
    });
  }

  if (streams.length === 0) return null;
  const thumb = json.videoThumbnails?.[0]?.url;
  return {
    title: json.title,
    author: json.author,
    durationSec: json.lengthSeconds,
    thumbnailUrl: thumb,
    streams,
  };
}

export async function extractYouTube(
  url: string,
  options?: { customMirrorUrl?: string }
): Promise<InspectedVideoInfo> {
  const streams: InspectedVideoStream[] = [];
  const videoId = extractYouTubeVideoId(url);
  let title = "YouTube Video";
  let author: string | undefined;
  let durationSec: number | undefined;
  let thumbnailUrl: string | null = videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : null;
  let usedEngine: InspectedVideoInfo["engine"] = "extractor";

  // Try oEmbed metadata early so title/author/thumb are always accurate
  try {
    const oeRes = await fetchWithTimeout(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`,
      {},
      5000
    );
    if (oeRes.ok) {
      const oe = (await oeRes.json()) as { title?: string; author_name?: string; thumbnail_url?: string };
      title = oe.title || title;
      author = oe.author_name || author;
      thumbnailUrl = oe.thumbnail_url || thumbnailUrl;
    }
  } catch {
    // ignore oEmbed failure
  }

  // Strategy A: Race custom mirror + Piped & Invidious instances
  if (videoId) {
    const pipedCandidates = [
      ...(options?.customMirrorUrl ? [options.customMirrorUrl] : []),
      ...DEFAULT_PIPED_APIS,
    ];
    const invCandidates = [
      ...(options?.customMirrorUrl ? [options.customMirrorUrl] : []),
      ...DEFAULT_INVIDIOUS_APIS,
    ];

    try {
      const winner = await Promise.any([
        ...pipedCandidates.map(async (host) => {
          const res = await tryPipedVideo(host, videoId);
          if (!res) throw new Error("no-piped");
          return { ...res, engine: "piped" as const };
        }),
        ...invCandidates.map(async (host) => {
          const res = await tryInvidiousVideo(host, videoId);
          if (!res) throw new Error("no-inv");
          return { ...res, engine: "invidious" as const };
        }),
      ]);

      title = winner.title || title;
      author = winner.author || author;
      durationSec = winner.durationSec || durationSec;
      thumbnailUrl = winner.thumbnailUrl || thumbnailUrl;
      usedEngine = winner.engine;
      streams.push(...winner.streams);
    } catch {
      // All Piped/Invidious mirrors blocked or unavailable
    }
  }

  // Strategy B: Fallback to @distube/ytdl-core
  if (streams.length === 0) {
    try {
      const info = await ytdlClient.getInfo(url);
      title = info.videoDetails.title || title;
      author = info.videoDetails.author?.name || author;
      durationSec = Number(info.videoDetails.lengthSeconds) || durationSec;
      const thumbs = info.videoDetails.thumbnails;
      thumbnailUrl = thumbs?.[thumbs.length - 1]?.url || thumbnailUrl;

      const combined = info.formats
        .filter((f: VideoFormat) => f.hasVideo && f.hasAudio && f.url)
        .sort((a: VideoFormat, b: VideoFormat) => (b.height || 0) - (a.height || 0));

      for (const f of combined.slice(0, 3)) {
        if (!f.url) continue;
        streams.push({
          label: `Universal MP4 (${f.qualityLabel || `${f.height || 720}p`} · All Devices)`,
          format: "MP4",
          quality: f.qualityLabel || `${f.height || 720}p`,
          maxHeight: f.height || undefined,
          mode: "video",
          sizeBytes: f.contentLength ? Number(f.contentLength) : null,
          downloadUrl: f.url,
          mimeType: "video/mp4",
        });
      }

      const audioOnly = info.formats
        .filter((f: VideoFormat) => !f.hasVideo && f.hasAudio && f.url)
        .sort((a: VideoFormat, b: VideoFormat) => (b.audioBitrate || 0) - (a.audioBitrate || 0))[0];

      if (audioOnly?.url) {
        streams.push({
          label: "Audio Only (MP3 192kbps)",
          format: "MP3",
          quality: `${audioOnly.audioBitrate || 128}k`,
          mode: "audio",
          sizeBytes: audioOnly.contentLength ? Number(audioOnly.contentLength) : null,
          downloadUrl: audioOnly.url,
          mimeType: "audio/mpeg",
          isAudioOnly: true,
        });
      }
    } catch {
      // Blocked by YouTube signature / bot challenge
    }
  }

  // Always offer the Cover JPG stream so thumbnail download works reliably
  if (thumbnailUrl) {
    streams.push({
      label: "Video Cover Thumbnail (JPG)",
      format: "JPG",
      quality: "Cover",
      mode: "image",
      sizeBytes: null,
      downloadUrl: thumbnailUrl,
      mimeType: "image/jpeg",
      isImage: true,
    });
  }

  const hasPlayableMedia = streams.some((s) => !s.isImage);
  return {
    platform: "youtube",
    title,
    author,
    durationSec,
    sourceHost: "youtube.com",
    thumbnailUrl,
    isDirectStream: false,
    engine: usedEngine,
    streams,
    blockedReason: hasPlayableMedia
      ? undefined
      : "YouTube temporarily restricted automatic server access for this video. Unlock MP4 & MP3 downloads using a cookies file or an alternate link below.",
    note: hasPlayableMedia
      ? "YouTube video & audio ready in universal MP4 & MP3 format."
      : "Cover image ready. Unlock full MP4/MP3 video options below with a cookies file or alternate link.",
  };
}

// 4. INSTAGRAM EXTRACTOR
async function extractInstagram(url: string): Promise<InspectedVideoInfo> {
  const parsed = new URL(url);
  const cleanPath = parsed.pathname.replace(/\/$/, "");
  const embedUrl = `https://www.instagram.com${cleanPath}/embed/captioned/`;

  const streams: InspectedVideoStream[] = [];
  let title = "Instagram Reel / Post";
  let thumbnailUrl: string | null = null;
  let author: string | undefined;

  for (const target of [embedUrl, url]) {
    try {
      const res = await fetchWithTimeout(target, {
        headers: {
          "User-Agent": target === embedUrl ? BROWSER_UA : MOBILE_UA,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
        },
      });
      const html = await res.text();
      title = getMetaTag(html, "og:title") || title;
      thumbnailUrl = getMetaTag(html, "og:image") || thumbnailUrl;

      const authorMatch = html.match(/"username"\s*:\s*"([^"]+)"/);
      if (authorMatch) author = authorMatch[1];

      const videoMatches = Array.from(
        html.matchAll(/"video_url"\s*:\s*"([^"]+)"/g)
      ).map((m) => unescapeJsonUrl(m[1]));

      const cdnMatches = Array.from(
        html.matchAll(/https?:\/\/[^"'\\\s<>]+?\.cdninstagram\.com\/[^"'\\\s<>]+?\.mp4[^"'\\\s<>]*/gi)
      ).map((m) => unescapeJsonUrl(m[0]));

      const ogVid = getMetaTag(html, "og:video:secure_url") || getMetaTag(html, "og:video");
      const candidates = Array.from(new Set([...(ogVid ? [ogVid] : []), ...videoMatches, ...cdnMatches]));

      for (let i = 0; i < candidates.length && i < 3; i++) {
        streams.push({
          label: i === 0 ? "Instagram HD MP4" : `Instagram MP4 Stream ${i + 1}`,
          format: "MP4",
          quality: i === 0 ? "HD" : "Alt",
          sizeBytes: null,
          downloadUrl: candidates[i],
          mimeType: "video/mp4",
        });
      }
      if (streams.length > 0) break;
    } catch {
      // try next strategy
    }
  }

  return {
    platform: "instagram",
    title,
    author,
    sourceHost: "instagram.com",
    thumbnailUrl,
    isDirectStream: false,
    streams,
    note:
      streams.length > 0
        ? "Instagram video ready for preview & download."
        : "This Instagram reel appears private or requires login, so only public clips can be downloaded directly.",
  };
}

// 5. FACEBOOK EXTRACTOR
async function extractFacebook(url: string): Promise<InspectedVideoInfo> {
  const streams: InspectedVideoStream[] = [];
  let title = "Facebook Video";
  let thumbnailUrl: string | null = null;

  try {
    const res = await fetchWithTimeout(url, {
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Sec-Fetch-Mode": "navigate",
      },
    });
    const html = await res.text();
    title =
      getMetaTag(html, "og:title") ||
      html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim() ||
      title;
    thumbnailUrl = getMetaTag(html, "og:image");

    const hdMatches = Array.from(
      html.matchAll(/"(?:browser_native_hd_url|playable_url_quality_hd|hd_src)"\s*:\s*"([^"]+)"/g)
    ).map((m) => unescapeJsonUrl(m[1]));

    const sdMatches = Array.from(
      html.matchAll(/"(?:browser_native_sd_url|playable_url|sd_src)"\s*:\s*"([^"]+)"/g)
    ).map((m) => unescapeJsonUrl(m[1]));

    const ogVid = getMetaTag(html, "og:video:secure_url") || getMetaTag(html, "og:video");

    const seen = new Set<string>();
    const addFb = (u: string | undefined, label: string, quality: string) => {
      if (!u || seen.has(u) || !u.startsWith("http")) return;
      seen.add(u);
      streams.push({
        label,
        format: "MP4",
        quality,
        sizeBytes: null,
        downloadUrl: u,
        mimeType: "video/mp4",
      });
    };

    addFb(hdMatches[0], "Facebook HD MP4", "HD");
    addFb(sdMatches[0], "Facebook SD MP4", "SD");
    addFb(ogVid || undefined, "Facebook Video Stream", "Auto");
  } catch {
    // ignore
  }

  return {
    platform: "facebook",
    title,
    sourceHost: "facebook.com",
    thumbnailUrl,
    isDirectStream: false,
    streams,
    note:
      streams.length > 0
        ? "Facebook video ready for preview & download."
        : "Facebook restricted direct access for this post because it may be private or require sign-in.",
  };
}

// 6. GENERIC DIRECT / PAGE EXTRACTOR
async function extractDirectOrPage(url: string): Promise<InspectedVideoInfo> {
  const parsed = new URL(url);
  const res = await fetchWithTimeout(url, { headers: { "User-Agent": BROWSER_UA } });
  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  const lenHeader = res.headers.get("content-length");
  const contentLength = lenHeader ? Number(lenHeader) : null;

  if (
    contentType.startsWith("video/") ||
    contentType.startsWith("audio/") ||
    /\.(mp4|webm|mov|m4v|mp3|wav)(\?|$)/i.test(parsed.pathname)
  ) {
    const extMatch = parsed.pathname.match(/\.([a-z0-9]+)$/i);
    const ext = extMatch ? extMatch[1].toUpperCase() : "MP4";
    const filename = parsed.pathname.split("/").pop() || `media_stream.${ext.toLowerCase()}`;
    return {
      platform: "direct",
      title: filename,
      sourceHost: parsed.hostname,
      thumbnailUrl: null,
      isDirectStream: true,
      streams: [
        {
          label: `Original Direct Stream (${ext})`,
          format: ext,
          quality: "Source",
          sizeBytes: contentLength,
          downloadUrl: parsed.toString(),
          mimeType: contentType || "video/mp4",
          isAudioOnly: contentType.startsWith("audio/"),
        },
      ],
      note: "Direct media stream verified and ready for preview & download.",
    };
  }

  const html = (await res.text()).slice(0, 350000);
  const title = getMetaTag(html, "og:title") || html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim() || parsed.hostname;
  const thumbnailUrl = getMetaTag(html, "og:image");
  const ogVideo = getMetaTag(html, "og:video:secure_url") || getMetaTag(html, "og:video");
  const matches = Array.from(
    html.matchAll(/https?:\/\/[^"'\\\s<>]+\.(?:mp4|webm|m4v)(?:\?[^"'\\\s<>]*)?/gi)
  ).map((m) => unescapeJsonUrl(m[0]));

  const unique = Array.from(new Set([...(ogVideo ? [ogVideo] : []), ...matches])).slice(0, 5);
  return {
    platform: "direct",
    title,
    sourceHost: parsed.hostname,
    thumbnailUrl,
    isDirectStream: false,
    streams: unique.map((u, idx) => ({
      label: idx === 0 ? "Detected Media Stream" : `Stream Variant ${idx + 1}`,
      format: u.toLowerCase().includes(".webm") ? "WEBM" : "MP4",
      quality: "Auto",
      sizeBytes: null,
      downloadUrl: u,
      mimeType: u.toLowerCase().includes(".webm") ? "video/webm" : "video/mp4",
    })),
    note:
      unique.length > 0
        ? "Extracted playable media streams from page."
        : "No unencrypted direct video stream exposed on this page.",
  };
}

export async function inspectSocialMediaUrl(
  rawUrl: string,
  platformHint?: SocialPlatform
): Promise<InspectedVideoInfo> {
  const detected = detectSocialPlatform(rawUrl);
  const platform = platformHint && platformHint !== "auto" ? platformHint : detected;

  switch (platform) {
    case "pinterest":
      return extractPinterest(rawUrl);
    case "tiktok":
      return extractTikTok(rawUrl);
    case "youtube":
      return extractYouTube(rawUrl);
    case "instagram":
      return extractInstagram(rawUrl);
    case "facebook":
      return extractFacebook(rawUrl);
    default:
      return extractDirectOrPage(rawUrl);
  }
}
