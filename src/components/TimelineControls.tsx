import { Play, Pause, RotateCcw, Compass } from 'lucide-react';
import type { PreviewQuality, TimelineFrameState, TimelineSegment } from '../types/trail';
import { formatVideoClock } from '../utils/timelineEngine';

interface TimelineControlsProps {
  isPlaying: boolean;
  playbackSpeed: 1 | 2;
  previewQuality: PreviewQuality;
  frame: TimelineFrameState;
  segments: TimelineSegment[];
  effectiveTotalSec: number;
  disabled: boolean;
  onTogglePlay: () => void;
  onRestart: () => void;
  onSeek: (timeSec: number) => void;
  onToggleSpeed: () => void;
  onPreviewQualityChange: (q: PreviewQuality) => void;
}

export function TimelineControls({
  isPlaying,
  playbackSpeed,
  previewQuality,
  frame,
  segments,
  effectiveTotalSec,
  disabled,
  onTogglePlay,
  onRestart,
  onSeek,
  onToggleSpeed,
  onPreviewQualityChange,
}: TimelineControlsProps) {
  const safeTotal = Math.max(1, effectiveTotalSec);
  const progressPct = Math.min(100, Math.max(0, (frame.videoTimeSec / safeTotal) * 100));

  const photoSegments = segments.filter((s) => s.type === 'photo' && s.photo);

  const handleTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (disabled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    onSeek(ratio * safeTotal);
  };

  return (
    <div className="w-full max-w-[560px] mx-auto px-4 py-3 rounded-xl bg-[#161B20] border border-[#262E36] space-y-2.5">
      {/* Interactive Scrubber with Clickable Photo Hold Markers */}
      <div
        onClick={handleTrackClick}
        role="slider"
        aria-label="影片時間軸"
        aria-valuemin={0}
        aria-valuemax={Math.round(safeTotal)}
        aria-valuenow={Math.round(frame.videoTimeSec)}
        tabIndex={0}
        className="relative h-6 flex items-center cursor-pointer group select-none"
      >
        {/* Rail Background */}
        <div className="relative w-full h-2 rounded-full bg-[#0E1114] overflow-hidden">
          {/* Played Fill */}
          <div
            className="absolute inset-y-0 left-0 bg-amber-500/80"
            style={{ width: `${progressPct}%` }}
          />
          {/* Photo Hold Segments highlighted in Trail Cyan */}
          {photoSegments.map((seg) => {
            const leftPct = (seg.startSec / safeTotal) * 100;
            const widthPct = Math.max(1.2, ((seg.endSec - seg.startSec) / safeTotal) * 100);
            return (
              <button
                key={seg.photo!.id}
                type="button"
                title={`跳轉至照片：${seg.photo!.caption || seg.photo!.fileName}`}
                onClick={(ev) => {
                  ev.stopPropagation();
                  if (!disabled) {
                    onSeek(seg.startSec + (seg.endSec - seg.startSec) * 0.45);
                  }
                }}
                style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                className="absolute inset-y-0 bg-sky-400 hover:bg-sky-300 transition-colors cursor-pointer"
              />
            );
          })}
        </div>

        {/* Playhead Thumb */}
        <div
          className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-[#F8FAFC] border-2 border-amber-500 shadow pointer-events-none"
          style={{ left: `${progressPct}%` }}
        />
      </div>

      {/* Transport Buttons & Telemetry Readouts */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={disabled}
            onClick={onTogglePlay}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0E1114] transition-colors disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {isPlaying ? '暫停' : '預覽播放'}
          </button>

          <button
            type="button"
            disabled={disabled}
            onClick={onRestart}
            title="回到起點"
            className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#E6EDF3] hover:bg-[#232B34] transition-colors disabled:opacity-40 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          <button
            type="button"
            disabled={disabled}
            onClick={onToggleSpeed}
            title="切換預覽倍速"
            className="px-2 py-1 text-xs font-mono tabular-nums text-[#CBD5E1] bg-[#0E1114] border border-[#262E36] hover:border-[#3E4A56] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
          >
            {playbackSpeed}x
          </button>
        </div>

        {/* Time & Bearing Readout (Clean unboxed tabular-nums) */}
        <div className="hidden sm:flex items-center gap-2 text-xs font-mono tabular-nums text-[#94A3B8]">
          <span className="text-[#E6EDF3]">{formatVideoClock(frame.videoTimeSec)}</span>
          <span>/</span>
          <span>{formatVideoClock(safeTotal)}</span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1">
            <Compass className="w-3.5 h-3.5 text-[#64748B]" />
            {Math.round(frame.bearing)}°
          </span>
        </div>

        {/* Preview Quality Segmented Control */}
        <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#0E1114] border border-[#262E36] shrink-0">
          <button
            type="button"
            disabled={disabled}
            onClick={() => onPreviewQualityChange('fast')}
            className={`px-2 py-1 text-[11px] rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              previewQuality === 'fast'
                ? 'bg-[#232B34] text-[#F8FAFC] font-medium'
                : 'text-[#8B9AA8] hover:text-[#E6EDF3]'
            }`}
          >
            順暢預覽
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onPreviewQualityChange('sharp')}
            className={`px-2 py-1 text-[11px] rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              previewQuality === 'sharp'
                ? 'bg-[#232B34] text-[#F8FAFC] font-medium'
                : 'text-[#8B9AA8] hover:text-[#E6EDF3]'
            }`}
          >
            清晰預覽
          </button>
        </div>
      </div>
    </div>
  );
}
