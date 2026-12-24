import { useState } from 'react';
import {
  CheckSquare,
  Square,
  Eye,
  Trash2,
  SlidersHorizontal,
  Sparkles,
  Image as ImageIcon,
  Clock,
} from 'lucide-react';
import type { PhotoItem, PhotoMatchMode, TimeBudgetInfo } from '../types/trail';
import { formatTimestamp } from '../utils/timelineEngine';

interface PhotoCuratorPanelProps {
  photos: PhotoItem[];
  budget: TimeBudgetInfo;
  timeOffsetMin: number;
  onTogglePhoto: (id: string) => void;
  onSelectAll: (included: boolean) => void;
  onAutoCurate: () => void;
  onTimeOffsetChange: (minutes: number) => void;
  onUpdatePhotoProgress: (id: string, progress: number) => void;
  onUpdatePhotoCaption: (id: string, caption: string) => void;
  onDeletePhoto: (id: string) => void;
  onPreviewPhoto: (photo: PhotoItem) => void;
}

const MATCH_MODE_LABELS: Record<PhotoMatchMode, string> = {
  'exif-time': 'EXIF 時間對應',
  'exif-gps': 'EXIF GPS 吸附',
  manual: '手動微調',
  'auto-spread': '自動分佈',
};

export function PhotoCuratorPanel({
  photos,
  budget,
  timeOffsetMin,
  onTogglePhoto,
  onSelectAll,
  onAutoCurate,
  onTimeOffsetChange,
  onUpdatePhotoProgress,
  onUpdatePhotoCaption,
  onDeletePhoto,
  onPreviewPhoto,
}: PhotoCuratorPanelProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  return (
    <div className="space-y-5">
      {/* Header & Quick Selection Controls */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#E6EDF3]">照片精選與定位</h2>
          <span className="text-xs font-mono tabular-nums text-[#8B9AA8]">
            已選 {budget.includedPhotoCount} / {budget.totalPhotoCount} 張 · 建議 ≤{' '}
            {budget.recommendedMaxPhotos} 張
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onAutoCurate}
            disabled={photos.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-amber-500/15 text-amber-300 border border-amber-500/35 hover:bg-amber-500/25 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            均勻精選 {Math.min(photos.length, budget.recommendedMaxPhotos)} 張
          </button>
          <button
            type="button"
            onClick={() => onSelectAll(true)}
            disabled={photos.length === 0}
            className="px-2.5 py-1.5 text-xs text-[#94A3B8] hover:text-[#E6EDF3] bg-[#12161B] border border-[#262E36] rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40"
          >
            全選
          </button>
          <button
            type="button"
            onClick={() => onSelectAll(false)}
            disabled={photos.length === 0}
            className="px-2.5 py-1.5 text-xs text-[#94A3B8] hover:text-[#E6EDF3] bg-[#12161B] border border-[#262E36] rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40"
          >
            全取消
          </button>
        </div>

        {/* Global Camera Clock Offset */}
        <div className="p-3 rounded-lg bg-[#12161B] border border-[#262E36] space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 text-[#94A3B8]">
              <Clock className="w-3.5 h-3.5 text-[#64748B]" />
              相機時鐘誤差修正
            </span>
            <span className="font-mono tabular-nums text-[#E6EDF3]">
              {timeOffsetMin > 0 ? `+${timeOffsetMin}` : timeOffsetMin} 分鐘
            </span>
          </div>
          <input
            type="range"
            min={-120}
            max={120}
            step={5}
            value={timeOffsetMin}
            onChange={(e) => onTimeOffsetChange(Number(e.target.value))}
            className="w-full studio-slider"
          />
          {timeOffsetMin !== 0 && (
            <button
              type="button"
              onClick={() => onTimeOffsetChange(0)}
              className="text-xs text-amber-400 hover:text-amber-300 cursor-pointer"
            >
              重設為 0 分鐘
            </button>
          )}
        </div>
      </section>

      <hr className="border-[#262E36]" />

      {/* Photo List */}
      {photos.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 py-10 px-4 text-center rounded-xl border border-dashed border-[#262E36] bg-[#12161B]">
          <ImageIcon className="w-6 h-6 text-[#4B5866]" />
          <div className="text-sm font-medium text-[#CBD5E1]">尚未匯入任何照片</div>
          <p className="text-xs text-[#7D8C9C]">
            請先回到「路線與素材」分頁拖入登山照片，系統會自動配對至軌跡點。
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {photos.map((photo, idx) => {
            const { timeStr } = formatTimestamp(photo.displayTimeMs);
            const isExpanded = expandedId === photo.id;

            return (
              <div
                key={photo.id}
                className={`rounded-xl border transition-colors ${
                  photo.included
                    ? 'bg-[#12161B] border-[#262E36]'
                    : 'bg-[#0E1114] border-[#1D242B] opacity-65'
                }`}
              >
                <div className="flex items-center gap-3 p-2.5">
                  {/* Selection Checkbox */}
                  <button
                    type="button"
                    onClick={() => onTogglePhoto(photo.id)}
                    aria-label={photo.included ? '從影片中移除此照片' : '於影片中顯示此照片'}
                    className="shrink-0 text-amber-500 hover:text-amber-400 transition-colors cursor-pointer"
                  >
                    {photo.included ? (
                      <CheckSquare className="w-4 h-4" />
                    ) : (
                      <Square className="w-4 h-4 text-[#4B5866]" />
                    )}
                  </button>

                  {/* Thumbnail */}
                  <div className="relative w-12 h-12 rounded-lg overflow-hidden bg-[#1C232A] shrink-0 border border-[#262E36]">
                    {photo.url ? (
                      <img
                        src={photo.url}
                        alt={photo.caption || photo.fileName}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[#64748B]">
                        <ImageIcon className="w-4 h-4" />
                      </div>
                    )}
                  </div>

                  {/* Metadata (Clean unboxed text separated by ·) */}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-xs font-semibold text-[#E6EDF3] truncate">
                      {idx + 1}. {photo.caption || photo.fileName}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] font-mono tabular-nums text-[#8B9AA8]">
                      <span>{timeStr}</span>
                      <span aria-hidden="true">·</span>
                      <span>{Math.round(photo.ele).toLocaleString()}m</span>
                      <span aria-hidden="true">·</span>
                      <span>{Math.round(photo.progress * 100)}%</span>
                    </div>
                    <div className="text-[11px] text-[#64748B]">
                      {MATCH_MODE_LABELS[photo.matchMode]}
                    </div>
                  </div>

                  {/* Row Actions */}
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onPreviewPhoto(photo)}
                      title="跳轉預覽此照片彈出畫面"
                      className="p-1.5 rounded-md text-[#94A3B8] hover:text-amber-400 hover:bg-[#1C232A] transition-colors cursor-pointer"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : photo.id)}
                      title="微調軌跡位置與說明"
                      className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                        isExpanded
                          ? 'text-amber-400 bg-[#1C232A]'
                          : 'text-[#94A3B8] hover:text-[#E6EDF3] hover:bg-[#1C232A]'
                      }`}
                    >
                      <SlidersHorizontal className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Expandable Manual Position & Caption Fine-Tuner */}
                {isExpanded && (
                  <div className="px-3 pb-3 pt-2 border-t border-[#202830] space-y-3">
                    <div className="space-y-1">
                      <label className="block text-[11px] text-[#8B9AA8]">
                        相片卡片標題（選填）
                      </label>
                      <input
                        type="text"
                        value={photo.caption}
                        placeholder="留空則影片只顯示時間與海拔"
                        onChange={(e) => onUpdatePhotoCaption(photo.id, e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-[#0E1114] border border-[#262E36] rounded-md text-[#E6EDF3] placeholder:text-[#556372] focus:outline-none focus:border-amber-500"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-[#8B9AA8]">
                        <span>手動微調軌跡位置</span>
                        <span className="font-mono tabular-nums text-amber-400">
                          {Math.round(photo.progress * 100)}% · {Math.round(photo.ele)}m
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.01}
                        max={0.99}
                        step={0.005}
                        value={photo.progress}
                        onChange={(e) =>
                          onUpdatePhotoProgress(photo.id, Number(e.target.value))
                        }
                        className="w-full studio-slider"
                      />
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[11px] font-mono tabular-nums text-[#64748B]">
                        {photo.lat.toFixed(4)}, {photo.lon.toFixed(4)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onDeletePhoto(photo.id)}
                        className="inline-flex items-center gap-1 text-xs text-red-400 hover:text-red-300 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        移除照片
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
