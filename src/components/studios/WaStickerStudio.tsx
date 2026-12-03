import React, { useEffect, useState } from "react";
import JSZip from "jszip";
import { Download, Plus, Trash2, Wand2, Loader2, RefreshCw, Package, Send, CheckCircle2 } from "lucide-react";
import { MediaDropPrompt } from "../MediaDropPrompt";
import {
  matteWhiteBackdropToAlpha,
  renderBgEraserLocal,
  renderWaSticker,
  renderWaTrayIcon,
} from "../../services/imageEngine";
import {
  addWhatsAppStickerPack,
  formatBytes,
  requestAiImageEdit,
  triggerFileDownload,
} from "../../services/runtimeBridge";
import { ExportJob, StickerItem, WorkspaceMedia } from "../../types/studio";

interface WaStickerStudioProps {
  media: WorkspaceMedia | null;
  onMediaChange: (m: WorkspaceMedia | null) => void;
  onExportComplete: (job: ExportJob) => void;
}

export const WaStickerStudio: React.FC<WaStickerStudioProps> = ({
  media,
  onMediaChange,
  onExportComplete,
}) => {
  const [autoCutout, setAutoCutout] = useState(true);
  const [strokeWidth, setStrokeWidth] = useState(14);
  const [strokeColor, setStrokeColor] = useState("#FFFFFF");
  const [topText, setTopText] = useState("");
  const [bottomText, setBottomText] = useState("");
  const [textColor, setTextColor] = useState("#F2F0EB");
  const [padding, setPadding] = useState(32);
  const [chatTheme, setChatTheme] = useState<"dark" | "light">("dark");

  const [cutoutSource, setCutoutSource] = useState<string | null>(null);
  const [stickerPreviewUrl, setStickerPreviewUrl] = useState<string | null>(null);
  const [stickerBlob, setStickerBlob] = useState<Blob | null>(null);
  const [stickerBytes, setStickerBytes] = useState(0);
  const [pack, setPack] = useState<StickerItem[]>([]);
  const [packName, setPackName] = useState("Atelier Frame Stickers");
  const [aiLoading, setAiLoading] = useState(false);
  const [waLoading, setWaLoading] = useState(false);
  const [waNotice, setWaNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCutoutSource(null);
    setError(null);
  }, [media?.id]);

  useEffect(() => {
    if (!media || media.kind !== "image") return;
    let cancelled = false;

    const run = async () => {
      let baseSrc = cutoutSource || media.dataUrl;
      if (autoCutout && !cutoutSource) {
        const res = await renderBgEraserLocal({
          src: media.dataUrl,
          tolerance: 28,
          feather: 2,
          edgeContrast: 50,
          backdrop: "transparent",
        });
        baseSrc = res.cutoutPngDataUrl;
      }

      const st = await renderWaSticker({
        src: baseSrc,
        strokeWidth,
        strokeColor,
        topText,
        bottomText,
        textColor,
        padding,
      });

      if (!cancelled) {
        setStickerPreviewUrl(st.dataUrl);
        setStickerBlob(st.webpBlob);
        setStickerBytes(st.sizeBytes);
      }
    };

    const timer = setTimeout(() => {
      void run().catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Gagal membuat pratinjau stiker.");
      });
    }, 90);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [media, autoCutout, cutoutSource, strokeWidth, strokeColor, topText, bottomText, textColor, padding]);

  if (!media || media.kind !== "image") {
    return (
      <MediaDropPrompt
        mode="image"
        title="Pembuat Stiker WhatsApp"
        description="Buat stiker WhatsApp WebP 512×512 dengan garis tepi putih, teks tambahan, dan pratinjau langsung di gelembung chat sebelum dikirim ke WhatsApp."
        onMediaLoaded={onMediaChange}
      />
    );
  }

  const handleAiStickerCutout = async () => {
    setAiLoading(true);
    setError(null);
    try {
      const res = await requestAiImageEdit({
        mode: "wa-sticker",
        imageBase64: media.dataUrl,
        mimeType: media.mimeType,
      });
      const alpha = await matteWhiteBackdropToAlpha(res.imageDataUrl);
      setCutoutSource(alpha);
      setAutoCutout(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pemotongan stiker AI gagal.");
    } finally {
      setAiLoading(false);
    }
  };

  const handleExportSingle = () => {
    if (!stickerPreviewUrl || !stickerBlob) return;
    const base = media.name.replace(/\.[^/.]+$/, "");
    const fileName = `${base}_wa_sticker.webp`;
    triggerFileDownload(stickerPreviewUrl, fileName);
    onExportComplete({
      id: `job-${Date.now()}`,
      toolId: "wa-sticker",
      toolName: "WA Sticker Maker",
      fileName,
      mimeType: "image/webp",
      originalBytes: media.sizeBytes,
      outputBytes: stickerBytes,
      dataUrl: stickerPreviewUrl,
      createdAt: Date.now(),
    });
  };

  const handleAddToPack = () => {
    if (!stickerPreviewUrl || !stickerBlob) return;
    const idx = pack.length + 1;
    setPack((prev) => [
      ...prev,
      {
        id: `stk-${Date.now()}`,
        name: `sticker_${String(idx).padStart(2, "0")}.webp`,
        previewDataUrl: stickerPreviewUrl,
        blob: stickerBlob,
        sizeBytes: stickerBytes,
      },
    ]);
  };

  const handleExportPackZip = async () => {
    if (pack.length === 0) return;
    const zip = new JSZip();
    for (const item of pack) {
      zip.file(item.name, item.blob);
    }
    const zipBlob = await zip.generateAsync({ type: "blob" });
    const url = URL.createObjectURL(zipBlob);
    const fileName = `atelier_wa_sticker_pack_${pack.length}.zip`;
    triggerFileDownload(url, fileName);
    onExportComplete({
      id: `job-${Date.now()}`,
      toolId: "wa-sticker",
      toolName: "WA Sticker Pack",
      fileName,
      mimeType: "application/zip",
      originalBytes: pack.reduce((s, p) => s + p.sizeBytes, 0),
      outputBytes: zipBlob.size,
      dataUrl: "",
      createdAt: Date.now(),
    });
  };

  const handleAddToWhatsApp = async () => {
    setError(null);
    setWaNotice(null);

    const sourceDataUrls: string[] =
      pack.length > 0
        ? pack.map((item) => item.previewDataUrl)
        : stickerPreviewUrl
          ? [stickerPreviewUrl]
          : [];

    if (sourceDataUrls.length === 0) {
      setError("Stiker masih diproses, coba sebentar lagi.");
      return;
    }

    setWaLoading(true);
    try {
      const paddedUrls = [...sourceDataUrls];
      let padIdx = 0;
      while (paddedUrls.length < 3) {
        paddedUrls.push(sourceDataUrls[padIdx % sourceDataUrls.length]);
        padIdx++;
      }

      const trayBase64Png = await renderWaTrayIcon(paddedUrls[0]);
      const res = await addWhatsAppStickerPack({
        packName: packName.trim() || "Atelier Frame Stickers",
        publisher: "Atelier Frame",
        trayBase64Png,
        stickers: paddedUrls.slice(0, 30).map((url) => ({
          base64Webp: url,
          emojis: ["😄", "✨"],
        })),
      });

      setWaNotice(
        `Membuka WhatsApp untuk menambahkan ${res.stickerCount} stiker ke paket "${res.packName}".`
      );
      onExportComplete({
        id: `job-${Date.now()}`,
        toolId: "wa-sticker",
        toolName: "WA Sticker Direct",
        fileName: `${(packName.trim() || "atelier_stickers").replace(/\s+/g, "_")}.wastickers`,
        mimeType: "image/webp",
        originalBytes: media.sizeBytes,
        outputBytes: stickerBytes,
        dataUrl: paddedUrls[0],
        createdAt: Date.now(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menambahkan stiker ke WhatsApp.");
    } finally {
      setWaLoading(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0">
      {/* Live Canvas + WhatsApp Chat Mockup Preview */}
      <div className="flex-1 flex flex-col min-w-0 studio-dot-grid">
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-[#2A2E35] bg-[#181A1E]">
          <span className="text-xs font-medium text-[#F2F0EB]">
            Pratinjau Stiker · 512×512 WebP
          </span>
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#111214] border border-[#2A2E35]">
            <button
              type="button"
              onClick={() => setChatTheme("dark")}
              className={`min-h-[34px] px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap ${
                chatTheme === "dark" ? "bg-[#202328] text-[#F2F0EB]" : "text-[#8E939E]"
              }`}
            >
              Chat Gelap
            </button>
            <button
              type="button"
              onClick={() => setChatTheme("light")}
              className={`min-h-[34px] px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap ${
                chatTheme === "light" ? "bg-[#202328] text-[#F2F0EB]" : "text-[#8E939E]"
              }`}
            >
              Chat Terang
            </button>
          </div>
        </div>

        <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-6 p-6 items-center justify-items-center overflow-y-auto">
          {/* 512x512 Alpha Canvas */}
          <div className="w-full max-w-[320px] space-y-2">
            <div className="text-xs text-[#8E939E] text-center">Kanvas Stiker Transparan</div>
            <div className="aspect-square rounded-xl border border-[#2A2E35] alpha-checkerboard p-4 flex items-center justify-center">
              {stickerPreviewUrl && (
                <img
                  src={stickerPreviewUrl}
                  alt="Pratinjau stiker WhatsApp"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              )}
            </div>
            <div className="text-center font-mono-tabular text-xs text-[#8E939E]">
              512 × 512 px · {formatBytes(stickerBytes)}{" "}
              {stickerBytes > 100_000 ? "(Melebihi batas 100KB WA)" : "(Sesuai syarat WA)"}
            </div>
          </div>

          {/* WhatsApp Chat Bubble Preview */}
          <div className="w-full max-w-[340px] space-y-2">
            <div className="text-xs text-[#8E939E] text-center">Pratinjau di Chat WhatsApp</div>
            <div
              className={`rounded-2xl border border-[#2A2E35] p-4 space-y-3 ${
                chatTheme === "dark" ? "bg-[#0B141A]" : "bg-[#EFEAE2]"
              }`}
            >
              <div
                className={`max-w-[78%] rounded-xl px-3 py-2 text-xs ${
                  chatTheme === "dark" ? "bg-[#202C33] text-[#E9EDEF]" : "bg-white text-[#111B21]"
                }`}
              >
                Kirim paket stiker barunya!
              </div>

              <div className="flex justify-end">
                <div className="w-36 h-36 flex items-center justify-center">
                  {stickerPreviewUrl && (
                    <img
                      src={stickerPreviewUrl}
                      alt="Stiker dalam obrolan"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain drop-shadow-md"
                    />
                  )}
                </div>
              </div>

              <div className="flex justify-end">
                <span
                  className={`text-[10px] font-mono-tabular ${
                    chatTheme === "dark" ? "text-[#8696A0]" : "text-[#667781]"
                  }`}
                >
                  20:14 ✓✓
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Controls & Pack Builder */}
      <aside className="w-full lg:w-[330px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#2A2E35] bg-[#181A1E] p-4 space-y-4 overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-[#F2F0EB]">Studio Stiker</h2>
          <button
            type="button"
            onClick={() => onMediaChange(null)}
            className="min-h-[40px] px-3 rounded-md border border-[#2A2E35] text-xs text-[#8E939E] hover:text-[#F2F0EB] flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Ganti Foto
          </button>
        </div>

        <button
          type="button"
          disabled={aiLoading}
          onClick={() => void handleAiStickerCutout()}
          className="w-full min-h-[44px] rounded-lg border border-[#E85D2A]/60 bg-[#E85D2A]/12 hover:bg-[#E85D2A]/20 text-xs font-semibold text-[#F2F0EB] flex items-center justify-center gap-2 whitespace-nowrap"
        >
          {aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E85D2A]" /> : <Wand2 className="w-3.5 h-3.5 text-[#E85D2A]" />}
          Potong Stiker Bersih (AI)
        </button>

        <label className="flex items-center justify-between text-xs text-[#F2F0EB] py-1">
          <span>Hapus Latar Otomatis</span>
          <input
            type="checkbox"
            checked={autoCutout}
            onChange={(e) => {
              setCutoutSource(null);
              setAutoCutout(e.target.checked);
            }}
            className="w-4 h-4 accent-[#E85D2A]"
          />
        </label>

        <div className="space-y-3 border-t border-[#2A2E35] pt-3">
          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-[#8E939E]">Tebal Garis Tepi</span>
              <span className="font-mono-tabular text-[#F2F0EB]">{strokeWidth} px</span>
            </div>
            <input
              type="range"
              min={0}
              max={28}
              value={strokeWidth}
              onChange={(e) => setStrokeWidth(Number(e.target.value))}
              className="w-full accent-[#E85D2A] h-8"
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-[#8E939E]">Warna Garis</span>
            <div className="flex items-center gap-1.5">
              {["#FFFFFF", "#111214", "#E85D2A", "#FACC15"].map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setStrokeColor(c)}
                  style={{ backgroundColor: c }}
                  aria-label={`Pilih warna ${c}`}
                  className={`w-6 h-6 rounded-full border ${
                    strokeColor === c ? "border-[#E85D2A] scale-110" : "border-[#2A2E35]"
                  }`}
                />
              ))}
              <input
                type="color"
                value={strokeColor}
                onChange={(e) => setStrokeColor(e.target.value)}
                className="w-7 h-7 rounded bg-transparent border border-[#2A2E35]"
              />
            </div>
          </div>

          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="text-[#8E939E]">Jarak Tepi Kanvas</span>
              <span className="font-mono-tabular text-[#F2F0EB]">{padding} px</span>
            </div>
            <input
              type="range"
              min={16}
              max={72}
              value={padding}
              onChange={(e) => setPadding(Number(e.target.value))}
              className="w-full accent-[#E85D2A] h-8"
            />
          </div>

          <div className="space-y-2">
            <input
              type="text"
              value={topText}
              onChange={(e) => setTopText(e.target.value)}
              placeholder="Teks atas stiker..."
              className="w-full min-h-[40px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB]"
            />
            <input
              type="text"
              value={bottomText}
              onChange={(e) => setBottomText(e.target.value)}
              placeholder="Teks bawah stiker..."
              className="w-full min-h-[40px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB]"
            />
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#8E939E]">Warna Teks</span>
              <input
                type="color"
                value={textColor}
                onChange={(e) => setTextColor(e.target.value)}
                className="w-8 h-7 rounded bg-transparent border border-[#2A2E35]"
              />
            </div>
          </div>
        </div>

        {error && <div className="p-2.5 rounded-lg bg-[#DC3E3E]/15 border border-[#DC3E3E]/40 text-xs text-[#F2F0EB]">{error}</div>}
        {waNotice && (
          <div className="p-2.5 rounded-lg bg-[#2E9E66]/15 border border-[#2E9E66]/40 text-xs text-[#F2F0EB] flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#2E9E66] shrink-0 mt-0.5" />
            <span>{waNotice}</span>
          </div>
        )}

        {/* Actions */}
        <div className="space-y-2.5 border-t border-[#2A2E35] pt-3">
          <div className="space-y-1.5">
            <label htmlFor="wa-pack-name" className="block text-[11px] text-[#8E939E]">
              Nama Paket Stiker WhatsApp
            </label>
            <input
              id="wa-pack-name"
              type="text"
              value={packName}
              onChange={(e) => setPackName(e.target.value)}
              placeholder="Atelier Frame Stickers"
              className="w-full min-h-[38px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB] focus:outline-none focus:border-[#2E9E66]"
            />
          </div>

          <button
            type="button"
            disabled={waLoading || (!stickerPreviewUrl && pack.length === 0)}
            onClick={() => void handleAddToWhatsApp()}
            className="w-full min-h-[46px] px-4 rounded-xl bg-[#2E9E66] hover:bg-[#268756] disabled:opacity-50 text-[#111214] text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
          >
            {waLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {waLoading ? "Menyiapkan Paket WA..." : "Tambah ke WhatsApp"}
          </button>

          <p className="text-[11px] text-[#8E939E] leading-relaxed">
            {pack.length === 0
              ? "1 stiker aktif otomatis digenapkan ke 3 agar bisa langsung masuk ke koleksi WhatsApp."
              : pack.length < 3
                ? `${pack.length} stiker di paket akan otomatis digenapkan ke 3 untuk syarat WhatsApp.`
                : `${pack.length} stiker siap ditambahkan langsung ke WhatsApp.`}
          </p>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleAddToPack}
              className="min-h-[44px] rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 text-[#E85D2A]" />
              Tambah ke Paket
            </button>
            <button
              type="button"
              onClick={handleExportSingle}
              className="min-h-[44px] rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Simpan WebP
            </button>
          </div>

          {pack.length > 0 && (
            <div className="border-t border-[#2A2E35] pt-3 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#F2F0EB]">Paket Stiker ({pack.length})</span>
                <button
                  type="button"
                  onClick={() => void handleExportPackZip()}
                  className="text-xs font-semibold text-[#E85D2A] flex items-center gap-1 whitespace-nowrap"
                >
                  <Package className="w-3.5 h-3.5" />
                  Ekspor ZIP
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {pack.map((item) => (
                  <div key={item.id} className="relative group aspect-square rounded bg-[#111214] border border-[#2A2E35] p-1">
                    <img
                      src={item.previewDataUrl}
                      alt={item.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                    />
                    <button
                      type="button"
                      onClick={() => setPack((p) => p.filter((x) => x.id !== item.id))}
                      aria-label="Hapus stiker"
                      className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-[#111214] border border-[#2A2E35] text-[#8E939E] hover:text-[#DC3E3E] flex items-center justify-center"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
