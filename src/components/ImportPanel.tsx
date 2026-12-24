import { useRef, useState } from 'react';
import { Upload, ImagePlus, RotateCcw, AlertCircle, Sparkles } from 'lucide-react';
import type { ReplayConfig, TimeBudgetInfo, TrackData } from '../types/trail';

interface ImportPanelProps {
  track: TrackData;
  config: ReplayConfig;
  budget: TimeBudgetInfo;
  isUploadingPhotos: boolean;
  uploadError: string | null;
  onTrackNameChange: (name: string) => void;
  onGpxUpload: (file: File) => void;
  onPhotosUpload: (files: File[]) => void;
  onLoadDemo: () => void;
  onConfigChange: (patch: Partial<ReplayConfig>) => void;
  onAutoCurate: () => void;
  onOpenPhotosTab: () => void;
}

const DURATION_PRESETS = [30, 45, 60, 90, 120];

export function ImportPanel({
  track,
  config,
  budget,
  isUploadingPhotos,
  uploadError,
  onTrackNameChange,
  onGpxUpload,
  onPhotosUpload,
  onLoadDemo,
  onConfigChange,
  onAutoCurate,
  onOpenPhotosTab,
}: ImportPanelProps) {
  const gpxInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const [draggingGpx, setDraggingGpx] = useState(false);
  const [draggingPhotos, setDraggingPhotos] = useState(false);

  const handleGpxDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDraggingGpx(false);
    const file = Array.from(e.dataTransfer.files).find((f) =>
      f.name.toLowerCase().endsWith('.gpx')
    );
    if (file) onGpxUpload(file);
  };

  const handlePhotoDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDraggingPhotos(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) onPhotosUpload(files);
  };

  const movePct = Math.round(budget.moveRatio * 100);
  const photoPct = Math.max(0, 100 - movePct);

  return (
    <div className="space-y-6">
      {/* Section 1: GPX Route */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#E6EDF3]">GPX 登山軌跡</h2>
          {!track.isDemo && (
            <button
              type="button"
              onClick={onLoadDemo}
              className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8] hover:text-[#E6EDF3] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              載入示範路線
            </button>
          )}
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDraggingGpx(true);
          }}
          onDragLeave={() => setDraggingGpx(false)}
          onDrop={handleGpxDrop}
          onClick={() => gpxInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              gpxInputRef.current?.click();
            }
          }}
          className={`flex flex-col items-center justify-center gap-2 px-4 py-5 rounded-xl border border-dashed transition-colors cursor-pointer ${
            draggingGpx
              ? 'border-amber-500 bg-amber-500/10'
              : 'border-[#2E3842] bg-[#12161B] hover:border-[#475569]'
          }`}
        >
          <Upload className="w-5 h-5 text-amber-500" />
          <div className="text-sm font-medium text-[#E6EDF3]">
            拖放或點擊選擇 `.gpx` 軌跡檔
          </div>
          <div className="text-xs text-[#7D8C9C] text-center">
            {track.isDemo
              ? '目前載入：內建玉山主峰示範路線（可直接替換）'
              : `已載入：${track.fileName}`}
          </div>
          <input
            ref={gpxInputRef}
            type="file"
            accept=".gpx,application/gpx+xml,application/xml,text/xml"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onGpxUpload(file);
              e.target.value = '';
            }}
          />
        </div>

        {/* Route Title Input + Clean Unboxed Metadata */}
        <div className="space-y-2 pt-1">
          <label htmlFor="route-title-input" className="block text-xs text-[#94A3B8]">
            影片顯示標題
          </label>
          <input
            id="route-title-input"
            type="text"
            value={track.name}
            onChange={(e) => onTrackNameChange(e.target.value)}
            placeholder="輸入登山路線名稱"
            className="w-full px-3 py-2 text-sm bg-[#0E1114] border border-[#262E36] rounded-lg text-[#E6EDF3] placeholder:text-[#4B5866] focus:outline-none focus:border-amber-500 transition-colors"
          />
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono tabular-nums text-[#8B9AA8]">
            <span>{track.totalDistKm.toFixed(1)} km</span>
            <span aria-hidden="true">·</span>
            <span>爬升 +{track.totalElevGainM.toLocaleString()} m</span>
            <span aria-hidden="true">·</span>
            <span>
              海拔 {track.minEleM.toLocaleString()}–{track.maxEleM.toLocaleString()} m
            </span>
          </div>
        </div>
      </section>

      <hr className="border-[#262E36]" />

      {/* Section 2: Photos Upload */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#E6EDF3]">沿途照片</h2>
          <button
            type="button"
            onClick={onOpenPhotosTab}
            className="text-xs text-amber-400 hover:text-amber-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            管理與精選 ({budget.includedPhotoCount}/{budget.totalPhotoCount})
          </button>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDraggingPhotos(true);
          }}
          onDragLeave={() => setDraggingPhotos(false)}
          onDrop={handlePhotoDrop}
          onClick={() => photoInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              photoInputRef.current?.click();
            }
          }}
          className={`flex flex-col items-center justify-center gap-2 px-4 py-5 rounded-xl border border-dashed transition-colors cursor-pointer ${
            draggingPhotos
              ? 'border-sky-400 bg-sky-400/10'
              : 'border-[#2E3842] bg-[#12161B] hover:border-[#475569]'
          }`}
        >
          <ImagePlus className="w-5 h-5 text-sky-400" />
          <div className="text-sm font-medium text-[#E6EDF3]">
            {isUploadingPhotos ? '正在解析照片 EXIF 時間與 GPS…' : '拖放或批次匯入登山照片'}
          </div>
          <div className="text-xs text-[#7D8C9C] text-center">
            自動讀取拍攝時間與 GPS 定位，所有相片皆於瀏覽器本機處理
          </div>
          <input
            ref={photoInputRef}
            type="file"
            multiple
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files || []);
              if (files.length > 0) onPhotosUpload(files);
              e.target.value = '';
            }}
          />
        </div>

        {uploadError && (
          <div className="flex items-start gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{uploadError}</span>
          </div>
        )}
      </section>

      <hr className="border-[#262E36]" />

      {/* Section 3: Duration & Photo Time Budget */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#E6EDF3]">影片長度與時間分配</h2>
          <span className="text-xs font-mono tabular-nums text-amber-400">
            {config.totalDurationSec} 秒
          </span>
        </div>

        {/* Preset Duration Buttons */}
        <div className="grid grid-cols-5 gap-1 p-1 rounded-lg bg-[#0E1114] border border-[#262E36]">
          {DURATION_PRESETS.map((sec) => (
            <button
              key={sec}
              type="button"
              onClick={() => onConfigChange({ totalDurationSec: sec })}
              className={`py-1.5 text-xs font-mono tabular-nums rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                config.totalDurationSec === sec
                  ? 'bg-[#232B34] text-[#F8FAFC] font-semibold'
                  : 'text-[#8B9AA8] hover:text-[#E6EDF3]'
              }`}
            >
              {sec}s
            </button>
          ))}
        </div>

        {/* Fine Duration Slider */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[#94A3B8]">
            <span>自訂總片長</span>
            <span className="font-mono tabular-nums text-[#E6EDF3]">
              {config.totalDurationSec} 秒
            </span>
          </div>
          <input
            type="range"
            min={15}
            max={180}
            step={5}
            value={config.totalDurationSec}
            onChange={(e) => onConfigChange({ totalDurationSec: Number(e.target.value) })}
            className="w-full studio-slider"
          />
        </div>

        {/* Per-photo hold duration */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[#94A3B8]">
            <span>單張照片停留時間</span>
            <span className="font-mono tabular-nums text-[#E6EDF3]">
              {config.photoHoldSec.toFixed(1)} 秒
            </span>
          </div>
          <input
            type="range"
            min={1.4}
            max={5.0}
            step={0.2}
            value={config.photoHoldSec}
            onChange={(e) => onConfigChange({ photoHoldSec: Number(e.target.value) })}
            className="w-full studio-slider"
          />
        </div>

        {/* Time Budget Breakdown Bar */}
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between text-xs text-[#94A3B8]">
            <span>路線行進 {budget.moveTotalSec.toFixed(1)}s</span>
            <span>
              照片展示 {budget.photoTotalSec.toFixed(1)}s ({budget.includedPhotoCount} 張)
            </span>
          </div>
          <div className="w-full h-2 rounded-full bg-[#0E1114] overflow-hidden flex">
            <div
              className="h-full bg-amber-500 transition-all duration-200"
              style={{ width: `${Math.max(4, movePct)}%` }}
            />
            <div
              className="h-full bg-sky-400 transition-all duration-200"
              style={{ width: `${photoPct}%` }}
            />
          </div>

          {(budget.isTight || budget.isOverBudget) && (
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 space-y-2.5">
              <div className="flex items-start gap-2 text-xs text-amber-200 leading-relaxed">
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  {budget.isOverBudget
                    ? `目前已選 ${budget.includedPhotoCount} 張照片已佔滿片長，系統將自動保留 5 秒行進時間。建議精選至多 ${budget.recommendedMaxPhotos} 張或拉長影片。`
                    : `照片展示佔比偏高（行進時間僅剩 ${budget.moveTotalSec.toFixed(0)} 秒），建議精選至約 ${budget.recommendedMaxPhotos} 張以保持運鏡流暢。`}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onAutoCurate}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0E1114] bg-amber-500 hover:bg-amber-400 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  依片長自動均勻精選 {budget.recommendedMaxPhotos} 張
                </button>
                <button
                  type="button"
                  onClick={onOpenPhotosTab}
                  className="px-3 py-1.5 text-xs font-medium text-[#E6EDF3] hover:bg-[#232B34] rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  手動勾選
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
