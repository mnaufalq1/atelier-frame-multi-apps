import React, { useRef } from "react";
import { Music, Pencil, Type, VolumeX } from "lucide-react";
import { getClipEffectiveDuration } from "../../services/videoProjectStore";
import { VideoTimelineClip } from "../../types/studio";

interface VideoTimelineTrackProps {
  clips: VideoTimelineClip[];
  selectedClipId: string;
  onSelectClip: (clipId: string) => void;
  playheadSec: number;
  totalDuration: number;
  onSeekGlobal: (sec: number) => void;
  onTrimClipDraft: (clipId: string, startTime: number, endTime: number) => void;
  onTrimClipCommit: () => void;
  coverDataUrl: string | null;
  onCaptureCover: () => void;
  audioLabel: string;
  audioMuted: boolean;
  textLabel: string;
  onJumpTab: (tab: "audio" | "text") => void;
}

export function formatTimecode(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export const VideoTimelineTrack: React.FC<VideoTimelineTrackProps> = ({
  clips,
  selectedClipId,
  onSelectClip,
  playheadSec,
  totalDuration,
  onSeekGlobal,
  onTrimClipDraft,
  onTrimClipCommit,
  coverDataUrl,
  onCaptureCover,
  audioLabel,
  audioMuted,
  textLabel,
  onJumpTab,
}) => {
  const trackAreaRef = useRef<HTMLDivElement | null>(null);
  const scrubbingRef = useRef(false);
  const trimDragRef = useRef<{
    clipId: string;
    side: "left" | "right";
    startX: number;
    initStart: number;
    initEnd: number;
    sourceDur: number;
    speed: number;
    trackWidth: number;
  } | null>(null);

  const safeTotal = Math.max(0.2, totalDuration);

  const seekFromClientX = (clientX: number) => {
    const el = trackAreaRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onSeekGlobal(Number((ratio * safeTotal).toFixed(2)));
  };

  const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    scrubbingRef.current = true;
    seekFromClientX(e.clientX);
  };

  const handleRulerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return;
    seekFromClientX(e.clientX);
  };

  const handleRulerPointerUp = () => {
    scrubbingRef.current = false;
  };

  const startTrimDrag = (
    clip: VideoTimelineClip,
    side: "left" | "right",
    e: React.PointerEvent<HTMLButtonElement>
  ) => {
    e.stopPropagation();
    e.preventDefault();
    onSelectClip(clip.id);
    const trackW = trackAreaRef.current?.getBoundingClientRect().width || 280;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    trimDragRef.current = {
      clipId: clip.id,
      side,
      startX: e.clientX,
      initStart: clip.startTime,
      initEnd: clip.endTime,
      sourceDur: Math.max(0.5, clip.sourceDuration),
      speed: Math.max(0.25, clip.speed || 1),
      trackWidth: Math.max(100, trackW),
    };
  };

  const handleTrimMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = trimDragRef.current;
    if (!d) return;
    e.stopPropagation();
    const dx = e.clientX - d.startX;
    const deltaSec = (dx / d.trackWidth) * safeTotal * d.speed;
    if (d.side === "left") {
      const nextStart = Math.max(0, Math.min(d.initEnd - 0.3, d.initStart + deltaSec));
      onTrimClipDraft(d.clipId, Number(nextStart.toFixed(2)), d.initEnd);
    } else {
      const nextEnd = Math.min(d.sourceDur, Math.max(d.initStart + 0.3, d.initEnd + deltaSec));
      onTrimClipDraft(d.clipId, d.initStart, Number(nextEnd.toFixed(2)));
    }
  };

  const handleTrimEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!trimDragRef.current) return;
    e.stopPropagation();
    trimDragRef.current = null;
    onTrimClipCommit();
  };

  const playheadPct = Math.max(0, Math.min(100, (playheadSec / safeTotal) * 100));
  const rulerMarks = [0, 0.25, 0.5, 0.75, 1];
  const fallbackThumb = clips[0]?.thumbnails?.[0] || null;
  const coverSrc = coverDataUrl || fallbackThumb;

  return (
    <div className="bg-[#111214] border-t border-[#2A2E35] px-2.5 sm:px-4 py-2 select-none">
      <div className="flex items-stretch gap-2">
        {/* Left Sampul (Cover) Tile */}
        <div className="w-[50px] sm:w-[58px] shrink-0 flex flex-col items-center justify-center pt-3.5">
          <button
            type="button"
            onClick={onCaptureCover}
            title="Setel frame saat ini sebagai Sampul proyek"
            className="relative w-11 h-11 sm:w-12 sm:h-12 rounded-lg overflow-hidden border border-[#2A2E35] hover:border-[#E85D2A] bg-[#181A1E] flex items-center justify-center group transition-colors"
          >
            {coverSrc ? (
              <img
                src={coverSrc}
                alt="Sampul video"
                draggable={false}
                className="w-full h-full object-cover"
              />
            ) : (
              <span className="text-[10px] text-[#8E939E]">Sampul</span>
            )}
            <span className="absolute inset-0 bg-[#111214]/45 group-hover:bg-[#111214]/25 flex items-center justify-center transition-colors">
              <Pencil className="w-3 h-3 text-[#F2F0EB]" />
            </span>
          </button>
          <span className="text-[10px] font-medium text-[#8E939E] mt-0.5">Sampul</span>
        </div>

        {/* Right Interactive Multi-Track Scrubber Area */}
        <div ref={trackAreaRef} className="relative flex-1 min-w-0 space-y-1">
          {/* Time Ruler (Draggable Playhead Scrubber) */}
          <div
            role="slider"
            aria-label="Penunjuk waktu timeline"
            aria-valuemin={0}
            aria-valuemax={Math.round(safeTotal)}
            aria-valuenow={Math.round(playheadSec)}
            tabIndex={0}
            onPointerDown={handleRulerPointerDown}
            onPointerMove={handleRulerPointerMove}
            onPointerUp={handleRulerPointerUp}
            onPointerCancel={handleRulerPointerUp}
            className="h-4 flex items-center justify-between text-[10px] font-mono-tabular text-[#8E939E] cursor-ew-resize touch-none"
          >
            {rulerMarks.map((frac, idx) => (
              <span key={idx} className={idx === 0 ? "text-left" : idx === 4 ? "text-right" : "text-center"}>
                {formatTimecode(frac * safeTotal)}
              </span>
            ))}
          </div>

          {/* Track 1: Filmstrip Video Clips */}
          <div className="h-[40px] flex items-stretch gap-1 rounded-lg bg-[#181A1E] p-0.5 border border-[#2A2E35]">
            {clips.map((clip, idx) => {
              const effDur = getClipEffectiveDuration(clip);
              const widthPct = Math.max(10, (effDur / safeTotal) * 100);
              const isSelected = clip.id === selectedClipId;
              const thumbs = clip.thumbnails && clip.thumbnails.length > 0 ? clip.thumbnails : [];

              return (
                <div
                  key={clip.id}
                  onClick={() => onSelectClip(clip.id)}
                  style={{ width: `${widthPct}%` }}
                  className={`relative h-full rounded-md overflow-hidden cursor-pointer flex items-stretch bg-[#202328] transition-colors ${
                    isSelected
                      ? "ring-2 ring-[#E85D2A] z-10"
                      : "opacity-85 hover:opacity-100 border border-[#2A2E35]"
                  }`}
                >
                  {/* Filmstrip Thumbnail Sequence */}
                  {thumbs.length > 0 ? (
                    <div className="flex-1 flex h-full w-full overflow-hidden pointer-events-none">
                      {thumbs.map((src, tIdx) => (
                        <img
                          key={tIdx}
                          src={src}
                          alt=""
                          draggable={false}
                          className="h-full flex-1 min-w-0 object-cover"
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="flex-1 flex items-center justify-center text-[10px] text-[#8E939E] font-mono-tabular">
                      Klip {idx + 1}
                    </div>
                  )}

                  {/* Subtle Speed / Reverse / Clip Number Overlay */}
                  {(clips.length > 1 || clip.speed !== 1 || clip.reversed) && (
                    <span className="absolute top-0.5 left-2 px-1 py-px rounded bg-[#111214]/80 text-[9px] font-mono-tabular text-[#F2F0EB] pointer-events-none">
                      {clips.length > 1 ? `#${idx + 1}` : ""}
                      {clip.speed !== 1 ? `${clips.length > 1 ? " · " : ""}${clip.speed}x` : ""}
                      {clip.reversed ? " · Balik" : ""}
                    </span>
                  )}

                  {/* Interactive Left / Right Trim Handles on Selected Clip */}
                  {isSelected && (
                    <>
                      <button
                        type="button"
                        aria-label="Tarik batas awal klip"
                        onPointerDown={(e) => startTrimDrag(clip, "left", e)}
                        onPointerMove={handleTrimMove}
                        onPointerUp={handleTrimEnd}
                        onPointerCancel={handleTrimEnd}
                        className="absolute left-0 top-0 bottom-0 w-3.5 bg-[#E85D2A] hover:bg-[#F27446] flex items-center justify-center cursor-ew-resize touch-none z-20"
                      >
                        <span className="w-[2px] h-3.5 rounded-full bg-[#111214]" />
                      </button>
                      <button
                        type="button"
                        aria-label="Tarik batas akhir klip"
                        onPointerDown={(e) => startTrimDrag(clip, "right", e)}
                        onPointerMove={handleTrimMove}
                        onPointerUp={handleTrimEnd}
                        onPointerCancel={handleTrimEnd}
                        className="absolute right-0 top-0 bottom-0 w-3.5 bg-[#E85D2A] hover:bg-[#F27446] flex items-center justify-center cursor-ew-resize touch-none z-20"
                      >
                        <span className="w-[2px] h-3.5 rounded-full bg-[#111214]" />
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>

          {/* Track 2: Audio Track Strip */}
          <button
            type="button"
            onClick={() => onJumpTab("audio")}
            className={`w-full h-5 rounded px-2 flex items-center gap-1.5 text-[10px] font-medium truncate border transition-colors ${
              audioMuted
                ? "bg-[#181A1E] border-[#2A2E35] text-[#8E939E]"
                : "bg-[#1D3557]/75 border-[#3B82F6]/45 text-[#DBEAFE] hover:bg-[#1D3557]"
            }`}
          >
            {audioMuted ? <VolumeX className="w-3 h-3 shrink-0" /> : <Music className="w-3 h-3 shrink-0" />}
            <span className="truncate">{audioLabel}</span>
          </button>

          {/* Track 3: Text Caption Track Strip */}
          <button
            type="button"
            onClick={() => onJumpTab("text")}
            className={`w-full h-5 rounded px-2 flex items-center gap-1.5 text-[10px] font-medium truncate border transition-colors ${
              textLabel
                ? "bg-[#E85D2A]/20 border-[#E85D2A]/50 text-[#F2F0EB]"
                : "bg-[#181A1E] border-[#2A2E35] text-[#8E939E] hover:text-[#F2F0EB]"
            }`}
          >
            <Type className="w-3 h-3 shrink-0 text-[#E85D2A]" />
            <span className="truncate">{textLabel || "Ketuk untuk tambah teks di video"}</span>
          </button>

          {/* Global Playhead Needle */}
          <div
            style={{ left: `${playheadPct}%` }}
            className="pointer-events-none absolute top-0 bottom-0 -translate-x-1/2 flex flex-col items-center z-30"
          >
            <div className="w-2.5 h-2.5 rounded-full bg-[#E85D2A] border border-[#111214] shadow" />
            <div className="w-[2px] flex-1 bg-[#F2F0EB] shadow-[0_0_0_1px_rgba(17,18,20,0.85)]" />
          </div>
        </div>
      </div>
    </div>
  );
};
