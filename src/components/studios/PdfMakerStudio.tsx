import React, { useCallback, useEffect, useRef, useState } from "react";
import { Download, Plus, RotateCw, Trash2, ArrowUp, ArrowDown, ScanText, Loader2, FileText } from "lucide-react";
import { SAMPLE_IMAGES, loadSampleAsWorkspaceMedia } from "../../data/samples";
import { generatePdfDocument } from "../../services/pdfEngine";
import { AiErrorBanner } from "../AiErrorBanner";
import {
  fileToWorkspaceMedia,
  isAiSettingsError,
  requestAiAnalysis,
  triggerFileDownload,
} from "../../services/runtimeBridge";
import { EditorExitGuard, ExportJob, PdfPageDraft, WorkspaceMedia } from "../../types/studio";

interface PdfMakerStudioProps {
  initialMedia: WorkspaceMedia | null;
  onClearInitialMedia?: () => void;
  onExportComplete: (job: ExportJob) => void;
  onOpenAiSettings?: () => void;
  registerExitGuard?: (guard: EditorExitGuard | null) => void;
}

export const PdfMakerStudio: React.FC<PdfMakerStudioProps> = ({
  initialMedia,
  onClearInitialMedia,
  onExportComplete,
  onOpenAiSettings,
  registerExitGuard,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pages, setPages] = useState<PdfPageDraft[]>([]);
  const [docTitle, setDocTitle] = useState("Dokumen Atelier Frame");
  const [textContent, setTextContent] = useState("");
  const [pageSize, setPageSize] = useState<"A4" | "Letter" | "Fit">("A4");
  const [marginPx, setMarginPx] = useState(28);
  const [building, setBuilding] = useState(false);
  const [aiOcrLoading, setAiOcrLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorNeedsSettings, setErrorNeedsSettings] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  useEffect(() => {
    if (!initialMedia) return;
    if (initialMedia.kind === "image") {
      setPages((prev) => {
        if (prev.some((p) => p.id === initialMedia.id)) return prev;
        setHasUnsavedChanges(true);
        return [
          ...prev,
          {
            id: initialMedia.id,
            name: initialMedia.name,
            kind: "image",
            dataUrl: initialMedia.dataUrl,
            rotation: 0,
            width: initialMedia.width,
            height: initialMedia.height,
          },
        ];
      });
    } else if (initialMedia.kind === "pdf") {
      void fetch(initialMedia.dataUrl)
        .then((r) => r.arrayBuffer())
        .then((buf) => {
          setPages((prev) => {
            if (prev.some((p) => p.id === initialMedia.id)) return prev;
            setHasUnsavedChanges(true);
            return [
              ...prev,
              {
                id: initialMedia.id,
                name: initialMedia.name,
                kind: "pdf",
                dataUrl: initialMedia.dataUrl,
                rotation: 0,
                pdfBytes: buf,
              },
            ];
          });
        });
    }
  }, [initialMedia]);

  const handleAddFiles = async (files: FileList | null) => {
    if (!files) return;
    setError(null);
    for (const file of Array.from(files)) {
      const m = await fileToWorkspaceMedia(file);
      if (m.kind === "image") {
        setPages((prev) => [
          ...prev,
          {
            id: m.id,
            name: m.name,
            kind: "image",
            dataUrl: m.dataUrl,
            rotation: 0,
            width: m.width,
            height: m.height,
          },
        ]);
        setHasUnsavedChanges(true);
      } else if (m.kind === "pdf") {
        const buf = await file.arrayBuffer();
        setPages((prev) => [
          ...prev,
          {
            id: m.id,
            name: m.name,
            kind: "pdf",
            dataUrl: m.dataUrl,
            rotation: 0,
            pdfBytes: buf,
          },
        ]);
        setHasUnsavedChanges(true);
      }
    }
  };

  const handleLoadSamples = async () => {
    const loaded = await Promise.all(SAMPLE_IMAGES.slice(0, 2).map((s) => loadSampleAsWorkspaceMedia(s)));
    setPages((prev) => [
      ...prev,
      ...loaded.map((m) => ({
        id: m.id,
        name: m.name,
        kind: "image" as const,
        dataUrl: m.dataUrl,
        rotation: 0 as const,
        width: m.width,
        height: m.height,
      })),
    ]);
    setHasUnsavedChanges(true);
  };

  const movePage = (idx: number, dir: -1 | 1) => {
    setPages((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      [copy[idx], copy[target]] = [copy[target], copy[idx]];
      return copy;
    });
    setHasUnsavedChanges(true);
  };

  const handleAiOcrExtract = async () => {
    const firstImg = pages.find((p) => p.kind === "image");
    if (!firstImg) {
      setErrorNeedsSettings(false);
      setError("Tambahkan minimal satu halaman gambar untuk menjalankan OCR teks AI.");
      return;
    }
    setAiOcrLoading(true);
    setError(null);
    setErrorNeedsSettings(false);
    try {
      const res = await requestAiAnalysis({
        prompt: "Extract any visible text from this image and summarize the key visual subject cleanly as Markdown notes for a PDF page.",
        contextTool: "pdf-maker",
        imageBase64: firstImg.dataUrl,
        mimeType: "image/jpeg",
      });
      const block = `# ${res.headline || "Catatan Dokumen"}\n\n${res.extractedText || res.summary || ""}`;
      setTextContent((prev) => (prev.trim() ? `${prev}\n\n${block}` : block));
      setHasUnsavedChanges(true);
    } catch (err) {
      setErrorNeedsSettings(isAiSettingsError(err));
      setError(err instanceof Error ? err.message : "OCR AI gagal.");
    } finally {
      setAiOcrLoading(false);
    }
  };

  const handleBuildPdf = useCallback(async (): Promise<boolean> => {
    if (pages.length === 0 && !textContent.trim()) {
      setError("Tambahkan minimal satu gambar, PDF, atau catatan teks sebelum membuat PDF.");
      return false;
    }
    setBuilding(true);
    setError(null);
    try {
      const res = await generatePdfDocument({
        pages,
        textContent,
        documentTitle: docTitle,
        pageSize,
        marginPx,
      });
      const safeName = `${docTitle.replace(/[^a-zA-Z0-9._-]/g, "_").toLowerCase() || "atelier_doc"}.pdf`;
      await triggerFileDownload(res.dataUrl, safeName);
      onExportComplete({
        id: `job-${Date.now()}`,
        toolId: "pdf-maker",
        toolName: "PDF Maker",
        fileName: safeName,
        mimeType: "application/pdf",
        originalBytes: res.sizeBytes,
        outputBytes: res.sizeBytes,
        dataUrl: res.dataUrl,
        createdAt: Date.now(),
      });
      setHasUnsavedChanges(false);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membuat berkas PDF.");
      return false;
    } finally {
      setBuilding(false);
    }
  }, [docTitle, marginPx, onExportComplete, pageSize, pages, textContent]);

  const handleDiscard = useCallback(() => {
    setPages([]);
    setTextContent("");
    setError(null);
    setHasUnsavedChanges(false);
    onClearInitialMedia?.();
  }, [onClearInitialMedia]);

  const isDirty = Boolean((pages.length > 0 || textContent.trim().length > 0) && hasUnsavedChanges);

  useEffect(() => {
    if (!registerExitGuard) return;
    registerExitGuard(
      isDirty
        ? {
            isDirty: true,
            editorName: "Pembuat PDF",
            title: "Simpan atau Buang Dokumen PDF?",
            description: `Susunan ${pages.length > 0 ? `${pages.length} halaman` : "catatan teks"} pada "${docTitle}" belum diekspor menjadi PDF.`,
            saveLabel: "Simpan PDF",
            discardLabel: "Buang Dokumen",
            onSave: handleBuildPdf,
            onDiscard: handleDiscard,
          }
        : null
    );
    return () => registerExitGuard(null);
  }, [registerExitGuard, isDirty, pages.length, docTitle, handleBuildPdf, handleDiscard]);

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0">
      {/* Live PDF Page Sheet Preview */}
      <div className="flex-1 flex flex-col min-w-0 studio-dot-grid">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[#2A2E35] bg-[#181A1E]">
          <div className="text-xs font-medium text-[#F2F0EB]">
            Pratinjau Tata Letak Dokumen · {pages.length} item media
            {textContent.trim() ? " + Halaman Catatan" : ""}
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,.pdf,application/pdf"
              multiple
              className="hidden"
              onChange={(e) => {
                void handleAddFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[40px] px-3 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Foto / PDF
            </button>
          </div>
        </div>

        <div className="flex-1 p-5 overflow-y-auto">
          {pages.length === 0 ? (
            <div className="h-full min-h-[320px] flex flex-col items-center justify-center text-center space-y-4">
              <div className="w-12 h-12 rounded-lg bg-[#181A1E] border border-[#2A2E35] flex items-center justify-center text-[#E85D2A]">
                <FileText className="w-6 h-6" />
              </div>
              <div className="space-y-1 max-w-md">
                <h3 className="font-display text-lg font-semibold text-[#F2F0EB]">Susun &amp; Gabung PDF</h3>
                <p className="text-xs text-[#8E939E]">
                  Gabungkan foto, dokumen PDF, dan catatan teks. Urutkan, putar halaman, dan atur margin sebelum diekspor.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] px-4 rounded-lg bg-[#E85D2A] text-[#111214] text-xs font-semibold whitespace-nowrap"
                >
                  Pilih Berkas
                </button>
                <button
                  type="button"
                  onClick={() => void handleLoadSamples()}
                  className="min-h-[44px] px-4 rounded-lg bg-[#181A1E] border border-[#2A2E35] text-xs text-[#F2F0EB] whitespace-nowrap"
                >
                  Muat 2 Sampel Halaman
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
              {pages.map((p, idx) => (
                <div key={p.id} className="rounded-xl bg-[#181A1E] border border-[#2A2E35] p-3 space-y-2.5">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="font-mono-tabular text-[#8E939E] shrink-0">Hal. {idx + 1}</span>
                    <span className="text-[#F2F0EB] truncate">{p.name}</span>
                  </div>

                  {/* Simulated White Paper Sheet Preview */}
                  <div
                    className="aspect-[210/297] rounded bg-white flex items-center justify-center overflow-hidden border border-[#2A2E35]"
                    style={{ padding: `${Math.min(24, marginPx / 2)}px` }}
                  >
                    {p.kind === "image" ? (
                      <img
                        src={p.dataUrl}
                        alt={p.name}
                        referrerPolicy="no-referrer"
                        style={{ transform: `rotate(${p.rotation}deg)` }}
                        className="max-w-full max-h-full object-contain transition-transform"
                      />
                    ) : (
                      <div className="text-center text-[#111214] p-4 space-y-1">
                        <FileText className="w-8 h-8 mx-auto text-[#E85D2A]" />
                        <div className="text-xs font-semibold">Dokumen PDF</div>
                        <div className="text-[11px] text-neutral-500 break-all">{p.name}</div>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => movePage(idx, -1)}
                        aria-label="Naikkan halaman"
                        className="min-w-[40px] min-h-[40px] rounded bg-[#111214] border border-[#2A2E35] flex items-center justify-center text-[#8E939E] disabled:opacity-40"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === pages.length - 1}
                        onClick={() => movePage(idx, 1)}
                        aria-label="Turunkan halaman"
                        className="min-w-[40px] min-h-[40px] rounded bg-[#111214] border border-[#2A2E35] flex items-center justify-center text-[#8E939E] disabled:opacity-40"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPages((prev) =>
                            prev.map((x) =>
                              x.id === p.id ? { ...x, rotation: ((x.rotation + 90) % 360) as 0 | 90 | 180 | 270 } : x
                            )
                          );
                          setHasUnsavedChanges(true);
                        }}
                        aria-label="Putar halaman"
                        className="min-w-[40px] min-h-[40px] rounded bg-[#111214] border border-[#2A2E35] flex items-center justify-center text-[#8E939E] hover:text-[#F2F0EB]"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPages((prev) => prev.filter((x) => x.id !== p.id));
                        setHasUnsavedChanges(true);
                      }}
                      aria-label="Hapus halaman"
                      className="min-w-[40px] min-h-[40px] rounded bg-[#111214] border border-[#2A2E35] flex items-center justify-center text-[#8E939E] hover:text-[#DC3E3E]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Inspector Rail */}
      <aside className="w-full lg:w-[340px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#2A2E35] bg-[#181A1E] p-4 space-y-4 overflow-y-auto">
        <h2 className="font-display text-base font-semibold text-[#F2F0EB]">Pengaturan PDF</h2>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-[#F2F0EB]">Judul Dokumen</label>
          <input
            type="text"
            value={docTitle}
            onChange={(e) => {
              setDocTitle(e.target.value);
              if (pages.length > 0 || textContent.trim()) setHasUnsavedChanges(true);
            }}
            className="w-full min-h-[42px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB]"
          />
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {(["A4", "Letter", "Fit"] as const).map((sz) => (
            <button
              key={sz}
              type="button"
              onClick={() => {
                setPageSize(sz);
                if (pages.length > 0 || textContent.trim()) setHasUnsavedChanges(true);
              }}
              className={`min-h-[40px] rounded-md border text-xs font-medium whitespace-nowrap ${
                pageSize === sz
                  ? "border-[#E85D2A] bg-[#E85D2A]/20 text-[#F2F0EB]"
                  : "border-[#2A2E35] bg-[#111214] text-[#8E939E]"
              }`}
            >
              {sz === "Fit" ? "Sesuai Foto" : sz}
            </button>
          ))}
        </div>

        <div>
          <div className="flex justify-between text-xs mb-1">
            <span className="text-[#8E939E]">Margin Halaman</span>
            <span className="font-mono-tabular text-[#F2F0EB]">{marginPx} pt</span>
          </div>
          <input
            type="range"
            min={0}
            max={64}
            value={marginPx}
            onChange={(e) => {
              setMarginPx(Number(e.target.value));
              if (pages.length > 0 || textContent.trim()) setHasUnsavedChanges(true);
            }}
            className="w-full accent-[#E85D2A] h-8"
          />
        </div>

        <div className="space-y-2 border-t border-[#2A2E35] pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#F2F0EB]">Halaman Catatan / Teks</span>
            <button
              type="button"
              disabled={aiOcrLoading}
              onClick={() => void handleAiOcrExtract()}
              className="text-xs text-[#E85D2A] hover:underline flex items-center gap-1 whitespace-nowrap"
            >
              {aiOcrLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <ScanText className="w-3 h-3" />}
              OCR AI Hal. 1
            </button>
          </div>
          <textarea
            rows={5}
            value={textContent}
            onChange={(e) => {
              setTextContent(e.target.value);
              setHasUnsavedChanges(true);
            }}
            placeholder="# Catatan atau teks hasil OCR yang ditambahkan ke PDF..."
            className="w-full p-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs text-[#F2F0EB] placeholder-[#8E939E]/50"
          />
        </div>

        {error && (
          <AiErrorBanner
            message={error}
            showSettingsAction={errorNeedsSettings}
            onOpenAiSettings={onOpenAiSettings}
          />
        )}

        <button
          type="button"
          disabled={building}
          onClick={() => void handleBuildPdf()}
          className="w-full min-h-[46px] rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] disabled:opacity-50 text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 whitespace-nowrap"
        >
          {building ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          Buat &amp; Ekspor PDF
        </button>
      </aside>
    </div>
  );
};
