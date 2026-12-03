import React, { useEffect, useState } from "react";
import { Download, RotateCw, FlipHorizontal, FlipVertical, Wand2, Loader2, RefreshCw, RotateCcw } from "lucide-react";
import { MediaDropPrompt } from "../MediaDropPrompt";
import { SplitCompareCanvas } from "../SplitCompareCanvas";
import { DEFAULT_PHOTO_GRADE, renderPhotoStudioGrade } from "../../services/imageEngine";
import { formatBytes, requestAiAnalysis, triggerFileDownload } from "../../services/runtimeBridge";
import { ExportJob, PhotoGradeState, WorkspaceMedia } from "../../types/studio";

interface PhotoStudioProps {
  media: WorkspaceMedia | null;
  onMediaChange: (m: WorkspaceMedia | null) => void;
  onExportComplete: (job: ExportJob) => void;
}

const LUTS: Array<{ id: PhotoGradeState["lut"]; label: string }> = [
  { id: "none", label: "Natural" },
  { id: "portra", label: "Portra" },
  { id: "silver", label: "Monokrom" },
  { id: "cine", label: "Cine Teal" },
  { id: "fuji", label: "Fuji Matte" },
  { id: "editorial", label: "Editorial" },
];

const CROPS: PhotoGradeState["aspectCrop"][] = ["free", "1:1", "4:3", "16:9", "3:4", "9:16"];

export const PhotoStudio: React.FC<PhotoStudioProps> = ({ media, onMediaChange, onExportComplete }) => {
  const [grade, setGrade] = useState<PhotoGradeState>(DEFAULT_PHOTO_GRADE);
  const [format, setFormat] = useState<"png" | "jpeg" | "webp">("jpeg");
  const [quality, setQuality] = useState(92);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dims, setDims] = useState({ w: 0, h: 0, bytes: 0 });
  const [histogram, setHistogram] = useState<{ r: number[]; g: number[]; b: number[] }>({ r: [], g: [], b: [] });
  const [aiLoading, setAiLoading] = useState(false);
  const [aiNote, setAiNote] = useState<string | null>(null);

  useEffect(() => {
    if (!media || media.kind !== "image") return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void renderPhotoStudioGrade(media.dataUrl, grade, format, quality).then((res) => {
        if (cancelled) return;
        setPreviewUrl(res.dataUrl);
        setDims({ w: res.width, h: res.height, bytes: res.estimatedBytes });
        setHistogram(res.histogram);
      });
    }, 65);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [media, grade, format, quality]);

  if (!media || media.kind !== "image") {
    return (
      <MediaDropPrompt
        mode="image"
        title="Studio Foto & Koreksi Warna"
        description="Atur pencahayaan, kontras, preset film LUT, potong rasio, histogram RGB langsung, dan penyeimbang warna AI Gemini."
        onMediaLoaded={onMediaChange}
      />
    );
  }

  const handleAiAutoGrade = async () => {
    setAiLoading(true);
    setAiNote(null);
    try {
      const res = await requestAiAnalysis({
        prompt: "Analyze lighting and color balance of this photo and suggest optimal exposure, contrast, saturation, warmth, and sharpness values between -35 and +35.",
        contextTool: "photo-studio",
        imageBase64: media.dataUrl,
        mimeType: media.mimeType,
      });
      if (res.suggestedAdjustments) {
        setGrade((g) => ({
          ...g,
          exposure: Math.max(-50, Math.min(50, res.suggestedAdjustments?.exposure ?? g.exposure)),
          contrast: Math.max(-50, Math.min(50, res.suggestedAdjustments?.contrast ?? g.contrast)),
          saturation: Math.max(-50, Math.min(50, res.suggestedAdjustments?.saturation ?? g.saturation)),
          warmth: Math.max(-50, Math.min(50, res.suggestedAdjustments?.warmth ?? g.warmth)),
          sharpness: Math.max(0, Math.min(80, res.suggestedAdjustments?.sharpness ?? g.sharpness)),
        }));
      }
      setAiNote(res.summary || res.headline || "Keseimbangan warna AI diterapkan.");
    } catch (err) {
      setAiNote(err instanceof Error ? err.message : "Saran warna AI gagal.");
    } finally {
      setAiLoading(false);
    }
  };

  const handleExport = () => {
    if (!previewUrl) return;
    const base = media.name.replace(/\.[^/.]+$/, "");
    const ext = format === "jpeg" ? "jpg" : format;
    const fileName = `${base}_graded.${ext}`;
    triggerFileDownload(previewUrl, fileName);
    onExportComplete({
      id: `job-${Date.now()}`,
      toolId: "photo-studio",
      toolName: "Photo Studio",
      fileName,
      mimeType: `image/${format}`,
      originalBytes: media.sizeBytes,
      outputBytes: dims.bytes,
      dataUrl: previewUrl,
      createdAt: Date.now(),
    });
  };

  const maxHist = Math.max(1, ...histogram.r, ...histogram.g, ...histogram.b);

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0">
      <div className="flex-1 flex flex-col min-w-0 min-h-[380px]">
        <SplitCompareCanvas
          beforeSrc={media.dataUrl}
          afterSrc={previewUrl}
          beforeLabel="Asli"
          afterLabel={`Hasil (${grade.lut})`}
          aspectOverlay={grade.aspectCrop !== "free" ? `Potong ${grade.aspectCrop}` : null}
          footerMeta={`${dims.w}×${dims.h} px · ${format.toUpperCase()} · ~${formatBytes(dims.bytes)}`}
        />
      </div>

      <aside className="w-full lg:w-[340px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#2A2E35] bg-[#181A1E] p-4 space-y-4 overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-[#F2F0EB]">Studio Foto</h2>
            <p className="text-xs text-[#8E939E] truncate">{media.name}</p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setGrade(DEFAULT_PHOTO_GRADE)}
              title="Reset pengaturan"
              aria-label="Reset pengaturan"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-md border border-[#2A2E35] text-[#8E939E] hover:text-[#F2F0EB]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onMediaChange(null)}
              className="min-h-[40px] px-3 rounded-md border border-[#2A2E35] text-xs text-[#8E939E] hover:text-[#F2F0EB] flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Ganti
            </button>
          </div>
        </div>

        {/* Live RGB Histogram */}
        <div className="border-y border-[#2A2E35] py-3">
          <div className="flex justify-between text-[11px] text-[#8E939E] mb-1.5">
            <span>Histogram Warna RGB</span>
            <span className="font-mono-tabular">Langsung</span>
          </div>
          <svg viewBox="0 0 128 36" className="w-full h-10 overflow-visible">
            {histogram.r.map((_, idx) => {
              const x = idx * 4;
              const rh = (histogram.r[idx] / maxHist) * 34;
              const gh = (histogram.g[idx] / maxHist) * 34;
              const bh = (histogram.b[idx] / maxHist) * 34;
              return (
                <g key={idx}>
                  <rect x={x} y={36 - rh} width={3} height={rh} fill="rgba(232,93,42,0.55)" />
                  <rect x={x} y={36 - gh} width={3} height={gh} fill="rgba(46,158,102,0.45)" />
                  <rect x={x} y={36 - bh} width={3} height={bh} fill="rgba(110,168,254,0.45)" />
                </g>
              );
            })}
          </svg>
        </div>

        {/* AI Grade Advisor */}
        <button
          type="button"
          disabled={aiLoading}
          onClick={() => void handleAiAutoGrade()}
          className="w-full min-h-[44px] rounded-lg border border-[#E85D2A]/50 bg-[#E85D2A]/10 hover:bg-[#E85D2A]/20 text-xs font-semibold text-[#F2F0EB] flex items-center justify-center gap-2 whitespace-nowrap"
        >
          {aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E85D2A]" /> : <Wand2 className="w-3.5 h-3.5 text-[#E85D2A]" />}
          Penyeimbang Warna AI Otomatis
        </button>
        {aiNote && <p className="text-xs text-[#8E939E] leading-relaxed">{aiNote}</p>}

        {/* Film LUT Presets */}
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-[#F2F0EB]">Preset Film LUT</div>
          <div className="grid grid-cols-3 gap-1.5">
            {LUTS.map((l) => (
              <button
                key={l.id}
                type="button"
                onClick={() => setGrade((g) => ({ ...g, lut: l.id }))}
                className={`min-h-[38px] rounded-md border text-[11px] font-medium whitespace-nowrap transition-colors ${
                  grade.lut === l.id
                    ? "border-[#E85D2A] bg-[#E85D2A]/20 text-[#F2F0EB]"
                    : "border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB]"
                }`}
              >
                {l.label}
              </button>
            ))}
          </div>
        </div>

        {/* Tone & Color Sliders */}
        <div className="space-y-2.5 border-t border-[#2A2E35] pt-3">
          {(
            [
              { key: "exposure", label: "Pencahayaan", min: -80, max: 80 },
              { key: "contrast", label: "Kontras", min: -80, max: 80 },
              { key: "highlights", label: "Sorotan Terang", min: -80, max: 80 },
              { key: "shadows", label: "Bayangan", min: -80, max: 80 },
              { key: "saturation", label: "Saturasi", min: -100, max: 100 },
              { key: "warmth", label: "Kehangatan", min: -80, max: 80 },
              { key: "vignette", label: "Vinyet", min: 0, max: 100 },
              { key: "sharpness", label: "Ketajaman", min: 0, max: 100 },
            ] as const
          ).map((ctrl) => (
            <div key={ctrl.key}>
              <div className="flex justify-between text-xs">
                <span className="text-[#8E939E]">{ctrl.label}</span>
                <span className="font-mono-tabular text-[#F2F0EB]">{grade[ctrl.key]}</span>
              </div>
              <input
                type="range"
                min={ctrl.min}
                max={ctrl.max}
                value={grade[ctrl.key]}
                onChange={(e) => setGrade((g) => ({ ...g, [ctrl.key]: Number(e.target.value) }))}
                className="w-full accent-[#E85D2A] h-7"
              />
            </div>
          ))}
        </div>

        {/* Transform & Aspect */}
        <div className="space-y-2 border-t border-[#2A2E35] pt-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#F2F0EB]">Putar &amp; Rasio Potong</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setGrade((g) => ({ ...g, rotation: ((g.rotation + 90) % 360) as 0 | 90 | 180 | 270 }))}
                aria-label="Putar 90 derajat"
                className="min-w-[38px] min-h-[38px] rounded bg-[#111214] border border-[#2A2E35] flex items-center justify-center text-[#8E939E] hover:text-[#F2F0EB]"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setGrade((g) => ({ ...g, flipH: !g.flipH }))}
                aria-label="Balik horizontal"
                className={`min-w-[38px] min-h-[38px] rounded border flex items-center justify-center ${
                  grade.flipH ? "border-[#E85D2A] text-[#E85D2A]" : "border-[#2A2E35] bg-[#111214] text-[#8E939E]"
                }`}
              >
                <FlipHorizontal className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setGrade((g) => ({ ...g, flipV: !g.flipV }))}
                aria-label="Balik vertikal"
                className={`min-w-[38px] min-h-[38px] rounded border flex items-center justify-center ${
                  grade.flipV ? "border-[#E85D2A] text-[#E85D2A]" : "border-[#2A2E35] bg-[#111214] text-[#8E939E]"
                }`}
              >
                <FlipVertical className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-6 gap-1">
            {CROPS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setGrade((g) => ({ ...g, aspectCrop: c }))}
                className={`min-h-[36px] rounded border text-[11px] font-mono-tabular ${
                  grade.aspectCrop === c
                    ? "border-[#E85D2A] bg-[#E85D2A]/20 text-[#F2F0EB]"
                    : "border-[#2A2E35] bg-[#111214] text-[#8E939E]"
                }`}
              >
                {c === "free" ? "Bebas" : c}
              </button>
            ))}
          </div>
        </div>

        {/* Export Format */}
        <div className="grid grid-cols-2 gap-2 border-t border-[#2A2E35] pt-3">
          <select
            value={format}
            onChange={(e) => setFormat(e.target.value as "png" | "jpeg" | "webp")}
            className="min-h-[42px] px-2.5 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB]"
          >
            <option value="jpeg">JPG</option>
            <option value="png">PNG</option>
            <option value="webp">WebP</option>
          </select>
          <input
            type="number"
            min={30}
            max={100}
            value={quality}
            onChange={(e) => setQuality(Number(e.target.value))}
            className="min-h-[42px] px-2.5 rounded-lg bg-[#111214] border border-[#2A2E35] font-mono-tabular text-xs text-[#F2F0EB]"
          />
        </div>

        <button
          type="button"
          disabled={!previewUrl}
          onClick={handleExport}
          className="w-full min-h-[46px] rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 whitespace-nowrap"
        >
          <Download className="w-4 h-4" />
          Ekspor Foto
        </button>
      </aside>
    </div>
  );
};
