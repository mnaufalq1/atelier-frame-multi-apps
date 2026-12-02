import React, { useEffect } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { X, Download, Trash2 } from "lucide-react";
import { ExportJob } from "../types/studio";
import { formatBytes, triggerFileDownload } from "../services/runtimeBridge";

interface ExportQueueDrawerProps {
  open: boolean;
  onClose: () => void;
  jobs: ExportJob[];
  onClear: () => void;
}

const EASE_TACTILE = [0.22, 1, 0.36, 1] as const;

export const ExportQueueDrawer: React.FC<ExportQueueDrawerProps> = ({ open, onClose, jobs, onClear }) => {
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Export Queue"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: prefersReducedMotion ? 0.08 : 0.22, ease: "easeOut" }}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex justify-end"
          onClick={onClose}
        >
          <motion.div
            initial={prefersReducedMotion ? { opacity: 0 } : { x: "100%" }}
            animate={prefersReducedMotion ? { opacity: 1 } : { x: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { x: "100%" }}
            transition={{ duration: prefersReducedMotion ? 0.1 : 0.3, ease: EASE_TACTILE }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md h-full bg-[#181A1E] border-l border-[#2A2E35] flex flex-col shadow-2xl"
            style={{
              paddingTop: "env(safe-area-inset-top, 0px)",
              paddingBottom: "env(safe-area-inset-bottom, 0px)",
            }}
          >
            <div className="px-5 py-4 border-b border-[#2A2E35] flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F2F0EB]">Export Queue</h2>
                <p className="text-xs text-[#8E939E] font-mono-tabular">{jobs.length} processed files</p>
              </div>
              <div className="flex items-center gap-2">
                {jobs.length > 0 && (
                  <button
                    type="button"
                    onClick={onClear}
                    className="min-h-[36px] px-2.5 rounded-md border border-[#2A2E35] text-xs text-[#8E939E] hover:text-[#DC3E3E] flex items-center gap-1 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close queue"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-md text-[#8E939E] hover:text-[#F2F0EB] transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[#2A2E35]">
              {jobs.length === 0 ? (
                <div className="p-8 text-center text-sm text-[#8E939E]">
                  Processed files from any studio appear here for quick re-download.
                </div>
              ) : (
                jobs.map((job) => (
                  <div key={job.id} className="p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#F2F0EB] truncate">{job.fileName}</div>
                      <div className="text-xs text-[#8E939E] flex items-center gap-2 mt-0.5">
                        <span>{job.toolName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular">{formatBytes(job.outputBytes)}</span>
                      </div>
                    </div>
                    {job.dataUrl ? (
                      <button
                        type="button"
                        onClick={() => triggerFileDownload(job.dataUrl, job.fileName)}
                        className="min-h-[40px] px-3.5 rounded-lg bg-[#E85D2A] hover:bg-[#D34E1E] active:scale-[0.98] text-[#111214] text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-all"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Save
                      </button>
                    ) : (
                      <span className="text-[11px] text-[#8E939E] shrink-0">Saved earlier</span>
                    )}
                  </div>
                ))
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
