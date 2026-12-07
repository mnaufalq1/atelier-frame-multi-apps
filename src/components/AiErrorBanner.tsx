import React from "react";
import { AlertCircle, KeyRound } from "lucide-react";

interface AiErrorBannerProps {
  message: string;
  showSettingsAction?: boolean;
  onOpenAiSettings?: () => void;
  className?: string;
}

export const AiErrorBanner: React.FC<AiErrorBannerProps> = ({
  message,
  showSettingsAction = false,
  onOpenAiSettings,
  className = "",
}) => {
  return (
    <div
      role="alert"
      className={`p-3 rounded-lg bg-[#DC3E3E]/15 border border-[#DC3E3E]/40 text-xs text-[#F2F0EB] space-y-2 ${className}`}
    >
      <div className="flex items-start gap-2">
        <AlertCircle className="w-4 h-4 text-[#DC3E3E] shrink-0 mt-0.5" />
        <span className="leading-relaxed">{message}</span>
      </div>
      {showSettingsAction && onOpenAiSettings && (
        <button
          type="button"
          onClick={onOpenAiSettings}
          className="min-h-[40px] px-3 rounded-md bg-[#202328] hover:bg-[#2A2E35] border border-[#2A2E35] text-xs font-semibold text-[#F2F0EB] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
        >
          <KeyRound className="w-3.5 h-3.5 text-[#E85D2A] shrink-0" />
          Buka Pengaturan AI
        </button>
      )}
    </div>
  );
};
