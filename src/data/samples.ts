import { StudioToolMeta, WorkspaceMedia } from "../types/studio";

export const STUDIO_TOOLS: StudioToolMeta[] = [
  {
    id: "video-downloader",
    name: "Pengunduh Video",
    shortDesc: "Unduh video YouTube, TikTok, Instagram, Facebook & Pinterest",
    category: "video",
    accepts: "url",
    supportsPreview: true,
  },
  {
    id: "photo-hd",
    name: "Foto HD",
    shortDesc: "Perbesar foto 2x / 4x, kurangi noise & tajamkan detail",
    category: "photo",
    accepts: "image/*",
    supportsPreview: true,
  },
  {
    id: "bg-eraser",
    name: "Penghapus Latar",
    shortDesc: "Potong latar belakang rapi dengan kuas sentuh manual",
    category: "photo",
    accepts: "image/*",
    supportsPreview: true,
  },
  {
    id: "photo-studio",
    name: "Studio Foto",
    shortDesc: "Atur warna, filter film LUT, potong rasio & histogram",
    category: "photo",
    accepts: "image/*",
    supportsPreview: true,
  },
  {
    id: "photo-convert",
    name: "Konverter Foto",
    shortDesc: "Ubah format PNG, JPG, WebP, BMP & ICO dengan pratinjau ukuran",
    category: "photo",
    accepts: "image/*",
    supportsPreview: true,
  },
  {
    id: "wa-sticker",
    name: "Pembuat Stiker WA",
    shortDesc: "Stiker foto, GIF animasi & klip video bersuara 512×512 siap WhatsApp",
    category: "photo",
    accepts: "image/*,video/*,.gif",
    supportsPreview: true,
  },
  {
    id: "video-studio",
    name: "Studio Video",
    shortDesc: "Potong klip, ubah kecepatan, rasio layar, filter & teks",
    category: "video",
    accepts: "video/*",
    supportsPreview: true,
  },
  {
    id: "video-convert",
    name: "Konverter Video",
    shortDesc: "Ubah video ke MP4, WebM, GIF animasi atau audio WAV",
    category: "video",
    accepts: "video/*",
    supportsPreview: true,
  },
  {
    id: "pdf-maker",
    name: "Pembuat PDF",
    shortDesc: "Gabung gambar, catatan Markdown & PDF dalam satu dokumen",
    category: "docs",
    accepts: "image/*,.pdf",
    supportsPreview: true,
  },
  {
    id: "file-optimizer",
    name: "Pengoptimal Berkas",
    shortDesc: "Kompres gambar & PDF sekaligus lalu unduh sebagai ZIP",
    category: "docs",
    accepts: "image/*,.pdf",
    supportsPreview: true,
  },
];

export interface SampleAsset {
  id: string;
  label: string;
  subtitle: string;
  url: string;
  kind: "image";
  mimeType: string;
}

export const SAMPLE_IMAGES: SampleAsset[] = [
  {
    id: "portrait",
    label: "Potret Pengrajin",
    subtitle: "3:4 · Potret editorial",
    url: "/src/assets/images/sample_portrait_editorial_1796184249617.jpg",
    kind: "image",
    mimeType: "image/jpeg",
  },
  {
    id: "headphones",
    label: "Headphone Studio",
    subtitle: "1:1 · Produk bersih",
    url: "/src/assets/images/sample_product_headphones_1796184250604.jpg",
    kind: "image",
    mimeType: "image/jpeg",
  },
  {
    id: "architecture",
    label: "Galeri Senja",
    subtitle: "16:9 · Koreksi warna",
    url: "/src/assets/images/sample_architecture_tokyo_1796184250715.jpg",
    kind: "image",
    mimeType: "image/jpeg",
  },
  {
    id: "botanical",
    label: "Monstera & Keramik",
    subtitle: "4:3 · Detail & kompresi",
    url: "/src/assets/images/sample_botanical_print_1796184250627.jpg",
    kind: "image",
    mimeType: "image/jpeg",
  },
];

export async function loadSampleAsWorkspaceMedia(sample: SampleAsset): Promise<WorkspaceMedia> {
  const res = await fetch(sample.url);
  const blob = await res.blob();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Failed to read sample asset."));
    reader.readAsDataURL(blob);
  });

  const dims = await new Promise<{ width: number; height: number }>((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve({ width: 1024, height: 1024 });
    img.src = dataUrl;
  });

  return {
    id: `sample-${sample.id}-${Date.now()}`,
    name: `${sample.id}_studio.jpg`,
    mimeType: sample.mimeType,
    sizeBytes: blob.size,
    dataUrl,
    width: dims.width,
    height: dims.height,
    kind: "image",
  };
}

export async function generateSampleVideoMedia(): Promise<WorkspaceMedia> {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 360;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D unavailable.");

  const stream = canvas.captureStream(30);
  const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
    ? "video/webm;codecs=vp9"
    : "video/webm";
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 1_500_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  recorder.start();
  const totalFrames = 90; // 3 seconds @ 30fps
  for (let i = 0; i < totalFrames; i++) {
    const t = i / totalFrames;
    ctx.fillStyle = "#111214";
    ctx.fillRect(0, 0, 640, 360);

    // Warm darkroom sweep
    const grad = ctx.createRadialGradient(
      320 + Math.cos(t * Math.PI * 2) * 120,
      180 + Math.sin(t * Math.PI * 2) * 50,
      20,
      320,
      180,
      280
    );
    grad.addColorStop(0, "rgba(232, 93, 42, 0.55)");
    grad.addColorStop(0.6, "rgba(42, 46, 53, 0.25)");
    grad.addColorStop(1, "rgba(17, 18, 20, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 640, 360);

    // Registration frame lines
    ctx.strokeStyle = "#2A2E35";
    ctx.lineWidth = 2;
    ctx.strokeRect(24, 24, 592, 312);

    ctx.strokeStyle = "#E85D2A";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(320, 180, 64, -Math.PI / 2, -Math.PI / 2 + t * Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = "#F2F0EB";
    ctx.font = "600 22px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("ATELIER FRAME TEST REEL", 320, 174);

    ctx.fillStyle = "#8E939E";
    ctx.font = "500 14px monospace";
    ctx.fillText(`00:0${Math.floor(t * 3)}.${String(Math.floor((t * 300) % 100)).padStart(2, "0")} · 640×360`, 320, 204);

    await new Promise((r) => setTimeout(r, 33));
  }
  recorder.stop();

  const blob = await new Promise<Blob>((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
  });

  const dataUrl = await new Promise<string>((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.readAsDataURL(blob);
  });

  return {
    id: `sample-video-${Date.now()}`,
    name: "atelier_test_reel.webm",
    mimeType: "video/webm",
    sizeBytes: blob.size,
    dataUrl,
    width: 640,
    height: 360,
    durationSec: 3,
    kind: "video",
  };
}
