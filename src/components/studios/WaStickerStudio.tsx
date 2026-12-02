import React, { useEffect, useState } from "react";
import JSZip from "jszip";
import { Download, Plus, Trash2, Sparkles, Loader2, RefreshCw, Package } from "lucide-react";
import { MediaDropPrompt } from "../MediaDropPrompt";
import { matteWhiteBackdropToAlpha, renderBgEraserLocal, renderWaSticker } from "../../services/imageEngine";
import { formatBytes, requestAiImageEdit, triggerFileDownload } from "../../services/runtimeBridge";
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
  const [aiLoading, setAiLoading] = useState(false);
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
        if (!cancelled) setError(err instanceof Error ? err.message : "Sticker render failed.");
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
        title="WhatsApp Sticker Maker"
        description="Craft 512×512 WebP WhatsApp stickers with die-cut outlines, captions, and a live WhatsApp chat-bubble preview before exporting single stickers or ZIP packs."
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
      setError(err instanceof Error ? err.message : "AI sticker cutout failed.");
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

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0">
      {/* Live Canvas + WhatsApp Chat Mockup Preview */}
      <div className="flex-1 flex flex-col min-w-0 studio-dot-grid">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#2A2E35] bg-[#181A1E]">
          <span className="text-xs font-medium text-[#F2F0EB]">
            Live Sticker Preview · 512×512 WebP
          </span>
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#111214] border border-[#2A2E35]">
            <button
              type="button"
              onClick={() => setChatTheme("dark")}
              className={`px-2.5 py-1 rounded text-xs font-medium ${
                chatTheme === "dark" ? "bg-[#202328] text-[#F2F0EB]" : "text-[#8E939E]"
              }`}
            >
              Dark Chat
            </button>
            <button
              type="button"
              onClick={() => setChatTheme("light")}
              className={`px-2.5 py-1 rounded text-xs font-medium ${
                chatTheme === "light" ? "bg-[#202328] text-[#F2F0EB]" : "text-[#8E939E]"
              }`}
            >
              Light Chat
            </button>
          </div>
        </div>

        <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-6 p-6 items-center justify-items-center overflow-y-auto">
          {/* 512x512 Alpha Canvas */}
          <div className="w-full max-w-[320px] space-y-2">
            <div className="text-xs text-[#8E939E] text-center">Transparent Sticker Canvas</div>
            <div className="aspect-square rounded-xl border border-[#2A2E35] alpha-checkerboard p-4 flex items-center justify-center">
              {stickerPreviewUrl && (
                <img
                  src={stickerPreviewUrl}
                  alt="WhatsApp sticker preview"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              )}
            </div>
            <div className="text-center font-mono-tabular text-xs text-[#8E939E]">
              512 × 512 px · {formatBytes(stickerBytes)}{" "}
              {stickerBytes > 100_000 ? "(Over 100KB WA limit)" : "(WA Compliant)"}
            </div>
          </div>

          {/* WhatsApp Chat Bubble Preview */}
          <div className="w-full max-w-[340px] space-y-2">
            <div className="text-xs text-[#8E939E] text-center">In-Chat WhatsApp Preview</div>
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
                Send the new sticker pack!
              </div>

              <div className="flex justify-end">
                <div className="w-36 h-36 flex items-center justify-center">
                  {stickerPreviewUrl && (
                    <img
                      src={stickerPreviewUrl}
                      alt="Sticker in chat"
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
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-[#F2F0EB]">Sticker Studio</h2>
          <button
            type="button"
            onClick={() => onMediaChange(null)}
            className="min-h-[36px] px-2.5 rounded-md border border-[#2A2E35] text-xs text-[#8E939E] hover:text-[#F2F0EB] flex items-center gap-1"
          >
            <RefreshCw className="w-3 h-3" />
            New Image
          </button>
        </div>

        <button
          type="button"
          disabled={aiLoading}
          onClick={() => void handleAiStickerCutout()}
          className="w-full min-h-[42px] rounded-lg border border-[#E85D2A]/60 bg-[#E85D2A]/12 hover:bg-[#E85D2A]/20 text-xs font-semibold text-[#F2F0EB] flex items-center justify-center gap-2"
        >
          {aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E85D2A]" /> : <Sparkles className="w-3.5 h-3.5 text-[#E85D2A]" />}
          AI Clean Sticker Cutout
        </button>

        <label className="flex items-center justify-between text-xs text-[#F2F0EB] py-1">
          <span>Auto Remove Backdrop</span>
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
              <span className="text-[#8E939E]">Die-Cut Outline</span>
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
            <span className="text-xs text-[#8E939E]">Outline Color</span>
            <div className="flex items-center gap-1.5">
              {["#FFFFFF", "#111214", "#E85D2A", "#FACC15"].map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setStrokeColor(c)}
                  style={{ backgroundColor: c }}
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
              <span className="text-[#8E939E]">Canvas Margin</span>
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
              placeholder="Top sticker caption..."
              className="w-full min-h-[38px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB]"
            />
            <input
              type="text"
              value={bottomText}
              onChange={(e) => setBottomText(e.target.value)}
              placeholder="Bottom sticker caption..."
              className="w-full min-h-[38px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB]"
            />
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#8E939E]">Text Fill</span>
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

        {/* Actions */}
        <div className="space-y-2 border-t border-[#2A2E35] pt-3">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleAddToPack}
              className="min-h-[42px] rounded-lg bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] flex items-center justify-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5 text-[#E85D2A]" />
              Add to Pack
            </button>
            <button
              type="button"
              onClick={handleExportSingle}
              className="min-h-[42px] rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Save WebP
            </button>
          </div>

          {pack.length > 0 && (
            <div className="rounded-lg bg-[#111214] border border-[#2A2E35] p-3 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#F2F0EB]">Sticker Pack ({pack.length})</span>
                <button
                  type="button"
                  onClick={() => void handleExportPackZip()}
                  className="text-xs font-semibold text-[#E85D2A] flex items-center gap-1"
                >
                  <Package className="w-3.5 h-3.5" />
                  Export ZIP
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {pack.map((item) => (
                  <div key={item.id} className="relative group aspect-square rounded bg-[#181A1E] border border-[#2A2E35] p-1">
                    <img
                      src={item.previewDataUrl}
                      alt={item.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                    />
                    <button
                      type="button"
                      onClick={() => setPack((p) => p.filter((x) => x.id !== item.id))}
                      aria-label="Remove sticker"
                      className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-[#111214] border border-[#2A2E35] text-[#8E939E] hover:text-[#DC3E3E] flex items-center justify-center"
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
