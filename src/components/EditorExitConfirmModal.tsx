import React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { AlertTriangle, Loader2, Save } from "lucide-react";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { EditorExitGuard } from "../types/studio";

interface EditorExitConfirmModalProps {
  open: boolean;
  guard: EditorExitGuard | null;
  saving: boolean;
  error: string | null;
  onSaveAndLeave: () => void;
  onDiscardAndLeave: () => void;
  onCancel: () => void;
}

export const EditorExitConfirmModal: React.FC<EditorExitConfirmModalProps> = ({
  open,
  guard,
  saving,
  error,
  onSaveAndLeave,
  onDiscardAndLeave,
  onCancel,
}) => {
  const prefersReducedMotion = useReducedMotion();
  useBodyScrollLock(Boolean(open && guard));

  return (
    <AnimatePresence>
      {open && guard && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="editor-exit-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: prefersReducedMotion ? 0.08 : 0.16, ease: "easeOut" }}
          className="fixed inset-0 z-50 bg-[#111214]/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 touch-none overscroll-none"
          onClick={() => !saving && onCancel()}
        >
          <motion.div
            data-modal-scroll="true"
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: prefersReducedMotion ? 0.08 : 0.2, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm max-h-[90dvh] overflow-y-auto overscroll-contain touch-pan-y rounded-t-2xl sm:rounded-2xl border border-[#2A2E35] bg-[#181A1E] p-5 space-y-4 shadow-2xl"
            style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))" }}
          >
            <div className="space-y-1.5">
              <h3 id="editor-exit-title" className="font-display text-base font-semibold text-[#F2F0EB]">
                {guard.title || `Simpan atau Buang Perubahan?`}
              </h3>
              <p className="text-xs text-[#8E939E] leading-relaxed">
                {guard.description ||
                  `Anda memiliki hasil kerja yang belum disimpan di ${guard.editorName}. Simpan sebelum keluar atau buang perubahan?`}
              </p>
            </div>

            {error && (
              <div className="p-2.5 rounded-lg bg-[#DC3E3E]/15 border border-[#DC3E3E]/40 text-xs text-[#F2F0EB] flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-[#DC3E3E] shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="space-y-2">
              <button
                type="button"
                disabled={saving}
                onClick={onSaveAndLeave}
                className="w-full min-h-[46px] px-4 rounded-xl bg-[#E85D2A] hover:bg-[#D34E1E] text-[#111214] font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 disabled:opacity-60 active:scale-[0.99] transition-all"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                {saving ? "Menyimpan..." : guard.saveLabel}
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={onDiscardAndLeave}
                className="w-full min-h-[44px] px-4 rounded-xl bg-[#DC3E3E] hover:bg-[#C33232] text-white font-semibold text-xs sm:text-sm flex items-center justify-center disabled:opacity-60 active:scale-[0.99] transition-all"
              >
                {guard.discardLabel || "Buang Perubahan"}
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={onCancel}
                className="w-full min-h-[44px] px-4 rounded-xl border border-[#2A2E35] bg-[#111214] text-[#8E939E] hover:text-[#F2F0EB] text-xs font-medium disabled:opacity-60 transition-colors"
              >
                Batal
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
