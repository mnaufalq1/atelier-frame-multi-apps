import React, { useCallback, useEffect, useRef, useState } from "react";
import { Download, Plus, Trash2, Loader2, Package, Eye } from "lucide-react";
import { SAMPLE_IMAGES, loadSampleAsWorkspaceMedia } from "../../data/samples";
import { OptimizeCandidate, buildOptimizedZip, optimizeSingleAsset } from "../../services/optimizerEngine";
import { fileToWorkspaceMedia, formatBytes, triggerFileDownload } from "../../services/runtimeBridge";
import { EditorExitGuard, ExportJob, WorkspaceMedia } from "../../types/studio";

interface FileOptimizerStudioProps {
  initialMedia: WorkspaceMedia | null;
  onClearInitialMedia?: () => void;
  onExportComplete: (job: ExportJob) => void;
  registerExitGuard?: (guard: EditorExitGuard | null) => void;
}

export const FileOptimizerStudio: React.FC<FileOptimizerStudioProps> = ({
  initialMedia,
  onClearInitialMedia,
  onExportComplete,
  registerExitGuard,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [items, setItems] = useState<OptimizeCandidate[]>([]);
  const [imageFormat, setImageFormat] = useState<"webp" | "jpeg" | "png">("webp");
  const [quality, setQuality] = useState(78);
  const [maxWidth, setMaxWidth] = useState(1600);
  const [running, setRunning] = useState(false);
  const [selectedPreviewId, setSelectedPreviewId] = useState<string | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  useEffect(() => {
    if (!initialMedia || initialMedia.kind === "video") return;
    setItems((prev) => {
      if (prev.some((x) => x.id === initialMedia.id)) return prev;
      setHasUnsavedChanges(true);
      return [
        ...prev,
        {
          id: initialMedia.id,
          name: initialMedia.name,
          kind: initialMedia.kind === "pdf" ? "pdf" : "image",
          mimeType: initialMedia.mimeType,
          originalBytes: initialMedia.sizeBytes,
          dataUrl: initialMedia.dataUrl,
        },
      ];
    });
  }, [initialMedia]);

  const handleAddFiles = async (files: FileList | null) => {
    if (!files) return;
    const next: OptimizeCandidate[] = [];
    for (const file of Array.from(files)) {
      const m = await fileToWorkspaceMedia(file);
      if (m.kind === "video") continue;
      next.push({
        id: m.id,
        name: m.name,
        kind: m.kind === "pdf" ? "pdf" : "image",
        mimeType: m.mimeType,
        originalBytes: m.sizeBytes,
        dataUrl: m.dataUrl,
        rawBytes: m.kind === "pdf" ? await file.arrayBuffer() : undefined,
      });
    }
    if (next.length > 0) {
      setItems((prev) => [...prev, ...next]);
      setHasUnsavedChanges(true);
    }
  };

  const handleLoadSamples = async () => {
    const loaded = await Promise.all(SAMPLE_IMAGES.map((s) => loadSampleAsWorkspaceMedia(s)));
    setItems((prev) => [
      ...prev,
      ...loaded.map((m) => ({
        id: m.id,
        name: m.name,
        kind: "image" as const,
        mimeType: m.mimeType,
        originalBytes: m.sizeBytes,
        dataUrl: m.dataUrl,
      })),
    ]);
    setHasUnsavedChanges(true);
  };

  // Run live optimization preview whenever settings or items change
  useEffect(() => {
    if (items.length === 0) return;
    let cancelled = false;
    setRunning(true);
    const timer = setTimeout(() => {
      void Promise.all(
        items.map((item) => optimizeSingleAsset(item, { imageFormat, quality, maxWidth }))
      )
        .then((updated) => {
          if (!cancelled) setItems(updated);
        })
        .finally(() => {
          if (!cancelled) setRunning(false);
        });
    }, 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [items.length, imageFormat, quality, maxWidth]);

  const totalOrig = items.reduce((s, i) => s + i.originalBytes, 0);
  const totalOpt = items.reduce((s, i) => s + (i.optimizedBytes ?? i.originalBytes), 0);
  const savedPct = totalOrig > 0 ? Math.max(0, Math.round(((totalOrig - totalOpt) / totalOrig) * 100)) : 0;

  const previewItem = items.find((i) => i.id === selectedPreviewId) || items[0] || null;

  const handleDownloadBatchZip = useCallback(async (): Promise<boolean> => {
    if (items.length === 0) return false;
    const zipBlob = await buildOptimizedZip(items, imageFormat);
    const url = URL.createObjectURL(zipBlob);
    const fileName = `atelier_optimized_${items.length}_files.zip`;
    await triggerFileDownload(url, fileName);
    onExportComplete({
      id: `job-${Date.now()}`,
      toolId: "file-optimizer",
      toolName: "File Optimizer",
      fileName,
      mimeType: "application/zip",
      originalBytes: totalOrig,
      outputBytes: zipBlob.size,
      dataUrl: "",
      createdAt: Date.now(),
    });
    setHasUnsavedChanges(false);
    return true;
  }, [imageFormat, items, onExportComplete, totalOrig]);

  const handleDiscard = useCallback(() => {
    setItems([]);
    setSelectedPreviewId(null);
    setHasUnsavedChanges(false);
    onClearInitialMedia?.();
  }, [onClearInitialMedia]);

  const isDirty = Boolean(items.length > 0 && hasUnsavedChanges);

  useEffect(() => {
    if (!registerExitGuard) return;
    registerExitGuard(
      isDirty
        ? {
            isDirty: true,
            editorName: "Pengoptimal Berkas",
            title: "Simpan atau Buang Antrean Berkas?",
            description: `${items.length} berkas hasil kompresi belum disimpan ke perangkat.`,
            saveLabel: "Simpan Batch ZIP",
            discardLabel: "Buang Antrean",
            onSave: handleDownloadBatchZip,
            onDiscard: handleDiscard,
          }
        : null
    );
    return () => registerExitGuard(null);
  }, [registerExitGuard, isDirty, items.length, handleDownloadBatchZip, handleDiscard]);

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0">
      <div className="flex-1 flex flex-col min-w-0 p-4 sm:p-6 space-y-4 overflow-y-auto">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2A2E35] pb-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-[#F2F0EB]">Pengoptimal Berkas Massal</h1>
            <p className="text-xs text-[#8E939E] mt-0.5">
              Kompres gambar dan dokumen PDF dengan pratinjau penghematan ukuran langsung sebelum mengunduh ZIP.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={inputRef}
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
              onClick={() => inputRef.current?.click()}
              className="min-h-[44px] px-4 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Tambah Berkas
            </button>
          </div>
        </div>

        {items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#2A2E35] bg-[#181A1E] p-10 text-center space-y-4">
            <p className="text-sm text-[#8E939E]">Pilih beberapa gambar atau dokumen PDF untuk melihat hasil kompresi.</p>
            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="min-h-[44px] px-4 rounded-lg bg-[#E85D2A] text-[#111214] text-xs font-semibold whitespace-nowrap"
              >
                Pilih Berkas
              </button>
              <button
                type="button"
                onClick={() => void handleLoadSamples()}
                className="min-h-[44px] px-4 rounded-lg bg-[#202328] border border-[#2A2E35] text-xs text-[#F2F0EB] whitespace-nowrap"
              >
                Muat 4 Sampel Studio
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Live Preview Pane for Selected Item */}
            {previewItem && previewItem.kind === "image" && (
              <div className="rounded-xl border border-[#2A2E35] bg-[#181A1E] p-4 grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                <div className="space-y-1">
                  <div className="text-[11px] text-[#8E939E]">Asli ({formatBytes(previewItem.originalBytes)})</div>
                  <img
                    src={previewItem.dataUrl}
                    alt={previewItem.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-44 object-contain rounded bg-[#111214] border border-[#2A2E35]"
                  />
                </div>
                <div className="space-y-1">
                  <div className="text-[11px] text-[#2E9E66] font-mono-tabular">
                    Hasil Optimasi ({formatBytes(previewItem.optimizedBytes ?? previewItem.originalBytes)})
                  </div>
                  <img
                    src={previewItem.optimizedDataUrl || previewItem.dataUrl}
                    alt="Pratinjau hasil optimasi"
                    referrerPolicy="no-referrer"
                    className="w-full h-44 object-contain rounded bg-[#111214] border border-[#2A2E35]"
                  />
                </div>
              </div>
            )}

            {/* Batch Table */}
            <div className="rounded-xl border border-[#2A2E35] bg-[#181A1E] divide-y divide-[#2A2E35] overflow-hidden">
              {items.map((item) => {
                const pct =
                  item.optimizedBytes && item.originalBytes > 0
                    ? Math.round(((item.originalBytes - item.optimizedBytes) / item.originalBytes) * 100)
                    : 0;
                return (
                  <div key={item.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-[#F2F0EB] truncate">{item.name}</div>
                      <div className="text-xs text-[#8E939E] font-mono-tabular">
                        {formatBytes(item.originalBytes)} →{" "}
                        <span className="text-[#F2F0EB]">
                          {item.optimizedBytes ? formatBytes(item.optimizedBytes) : "..."}
                        </span>{" "}
                        {pct > 0 && <span className="text-[#2E9E66]">(-{pct}%)</span>}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {item.kind === "image" && (
                        <button
                          type="button"
                          onClick={() => setSelectedPreviewId(item.id)}
                          className="min-h-[40px] px-3 rounded border border-[#2A2E35] text-xs text-[#8E939E] hover:text-[#F2F0EB] flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Pratinjau
                        </button>
                      )}
                      {item.optimizedDataUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            const base = item.name.replace(/\.[^/.]+$/, "");
                            const ext = item.kind === "pdf" ? "pdf" : imageFormat;
                            const outName = `${base}_opt.${ext}`;
                            triggerFileDownload(item.optimizedDataUrl!, outName);
                            onExportComplete({
                              id: `job-${Date.now()}`,
                              toolId: "file-optimizer",
                              toolName: "File Optimizer",
                              fileName: outName,
                              mimeType: item.kind === "pdf" ? "application/pdf" : `image/${imageFormat}`,
                              originalBytes: item.originalBytes,
                              outputBytes: item.optimizedBytes ?? item.originalBytes,
                              dataUrl: item.optimizedDataUrl!,
                              createdAt: Date.now(),
                            });
                          }}
                          className="min-h-[40px] px-3 rounded bg-[#202328] text-xs text-[#F2F0EB] flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5 text-[#E85D2A]" />
                          Simpan
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setItems((prev) => prev.filter((x) => x.id !== item.id))}
                        aria-label="Hapus berkas"
                        className="min-w-[40px] min-h-[40px] rounded border border-[#2A2E35] text-[#8E939E] hover:text-[#DC3E3E] flex items-center justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Optimizer Inspector */}
      <aside className="w-full lg:w-[320px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#2A2E35] bg-[#181A1E] p-4 space-y-5">
        <h2 className="font-display text-base font-semibold text-[#F2F0EB]">Profil Kompresi</h2>

        <div className="space-y-1.5">
          <div className="text-xs font-medium text-[#F2F0EB]">Format Tujuan Gambar</div>
          <div className="grid grid-cols-3 gap-1.5">
            {(["webp", "jpeg", "png"] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => {
                  setImageFormat(fmt);
                  if (items.length > 0) setHasUnsavedChanges(true);
                }}
                className={`min-h-[40px] rounded-md border text-xs font-semibold uppercase ${
                  imageFormat === fmt
                    ? "border-[#E85D2A] bg-[#E85D2A]/20 text-[#F2F0EB]"
                    : "border-[#2A2E35] bg-[#111214] text-[#8E939E]"
                }`}
              >
                {fmt}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="flex justify-between text-xs mb-1">
            <span className="text-[#8E939E]">Target Kualitas</span>
            <span className="font-mono-tabular text-[#F2F0EB]">{quality}%</span>
          </div>
          <input
            type="range"
            min={30}
            max={98}
            value={quality}
            onChange={(e) => {
              setQuality(Number(e.target.value));
              if (items.length > 0) setHasUnsavedChanges(true);
            }}
            className="w-full accent-[#E85D2A] h-9"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-[#F2F0EB] mb-1">Lebar Maksimal Gambar</label>
          <select
            value={maxWidth}
            onChange={(e) => {
              setMaxWidth(Number(e.target.value));
              if (items.length > 0) setHasUnsavedChanges(true);
            }}
            className="w-full min-h-[42px] px-3 rounded-lg bg-[#111214] border border-[#2A2E35] text-xs font-mono-tabular text-[#F2F0EB]"
          >
            <option value={2560}>2560 px (QHD)</option>
            <option value={1600}>1600 px (Seimbang)</option>
            <option value={1080}>1080 px (Mobile/Sosial)</option>
          </select>
        </div>

        <div className="border-t border-[#2A2E35] pt-3 text-xs space-y-1.5">
          <div className="flex justify-between">
            <span className="text-[#8E939E]">Total Asli</span>
            <span className="font-mono-tabular text-[#F2F0EB]">{formatBytes(totalOrig)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#8E939E]">Total Terkompresi</span>
            <span className="font-mono-tabular text-[#F2F0EB]">{formatBytes(totalOpt)}</span>
          </div>
          <div className="flex justify-between pt-1.5 border-t border-[#2A2E35]">
            <span className="text-[#8E939E]">Penghematan</span>
            <span className="font-mono-tabular font-semibold text-[#2E9E66]">-{savedPct}%</span>
          </div>
        </div>

        <button
          type="button"
          disabled={running || items.length === 0}
          onClick={() => void handleDownloadBatchZip()}
          className="w-full min-h-[46px] rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] disabled:opacity-50 text-[#111214] font-semibold text-sm flex items-center justify-center gap-2 whitespace-nowrap"
        >
          {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Package className="w-4 h-4" />}
          Ekspor Batch ZIP
        </button>
      </aside>
    </div>
  );
};
