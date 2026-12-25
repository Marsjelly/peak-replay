import { useState } from 'react';
import {
  Eye,
  EyeOff,
  MapPinPlus,
  RefreshCw,
  Trash2,
  Mountain,
  Home,
  Navigation,
  X,
  RotateCcw,
  Check,
} from 'lucide-react';
import type {
  BasemapStyle,
  LandmarkCategory,
  LandmarkItem,
  ReplayConfig,
} from '../types/trail';

export interface PendingMapLandmark {
  lon: number;
  lat: number;
  ele: number | null;
}

interface MapCameraPanelProps {
  config: ReplayConfig;
  landmarks: LandmarkItem[];
  isLoadingOsm: boolean;
  osmError: string | null;
  isPickingLandmark: boolean;
  pendingLandmark: PendingMapLandmark | null;
  onConfigChange: (patch: Partial<ReplayConfig>) => void;
  onResetDefaults: () => void;
  onRefreshOsmLandmarks: () => void;
  onToggleLandmarkVisibility: (id: string) => void;
  onRenameLandmark: (id: string, name: string) => void;
  onDeleteLandmark: (id: string) => void;
  onTogglePickLandmark: () => void;
  onConfirmAddLandmark: (name: string, category: LandmarkCategory, ele: number | null) => void;
  onCancelAddLandmark: () => void;
}

const BASEMAP_OPTIONS: Array<{ value: BasemapStyle; label: string }> = [
  { value: 'satellite', label: '衛星 3D' },
  { value: 'hybrid', label: '混合等高線' },
  { value: 'topo', label: '山岳地形圖' },
];

const SOURCE_LABELS: Record<LandmarkItem['source'], string> = {
  osm: 'OSM',
  gpx: 'GPX',
  manual: '自訂',
  demo: '內建',
};

export function MapCameraPanel({
  config,
  landmarks,
  isLoadingOsm,
  osmError,
  isPickingLandmark,
  pendingLandmark,
  onConfigChange,
  onResetDefaults,
  onRefreshOsmLandmarks,
  onToggleLandmarkVisibility,
  onRenameLandmark,
  onDeleteLandmark,
  onTogglePickLandmark,
  onConfirmAddLandmark,
  onCancelAddLandmark,
}: MapCameraPanelProps) {
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState<LandmarkCategory>('peak');
  const [newEleText, setNewEleText] = useState('');
  const [justReset, setJustReset] = useState(false);

  const handleResetClick = () => {
    onResetDefaults();
    setJustReset(true);
    window.setTimeout(() => setJustReset(false), 1600);
  };

  const handleSavePending = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    const parsedEle = newEleText.trim()
      ? Number.parseInt(newEleText.trim(), 10)
      : pendingLandmark?.ele ?? null;
    onConfirmAddLandmark(trimmed, newCategory, Number.isFinite(parsedEle) ? parsedEle : null);
    setNewName('');
    setNewEleText('');
    setNewCategory('peak');
  };

  return (
    <div className="space-y-6">
      {/* Basemap Selector */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#E6EDF3]">3D 免費開源底圖</h2>
            <span className="text-[11px] text-[#7D8C9C]">AWS DEM · Esri</span>
          </div>
          <button
            type="button"
            onClick={handleResetClick}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              justReset
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                : 'bg-[#12161B] text-[#CBD5E1] border-[#262E36] hover:border-amber-500/60 hover:text-[#F8FAFC]'
            }`}
          >
            {justReset ? (
              <>
                <Check className="w-3.5 h-3.5" />
                已恢復預設
              </>
            ) : (
              <>
                <RotateCcw className="w-3.5 h-3.5" />
                鏡頭與地圖重設預設值
              </>
            )}
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#0E1114] border border-[#262E36]">
          {BASEMAP_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => onConfigChange({ basemap: opt.value })}
              className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                config.basemap === opt.value
                  ? 'bg-[#232B34] text-[#F8FAFC]'
                  : 'text-[#8B9AA8] hover:text-[#E6EDF3]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="space-y-1.5 pt-1">
          <div className="flex items-center justify-between text-xs text-[#94A3B8]">
            <span>3D 地形起伏倍率</span>
            <span className="font-mono tabular-nums text-[#E6EDF3]">
              {config.terrainExaggeration.toFixed(1)}x
            </span>
          </div>
          <input
            type="range"
            min={1.0}
            max={2.2}
            step={0.1}
            value={config.terrainExaggeration}
            onChange={(e) => onConfigChange({ terrainExaggeration: Number(e.target.value) })}
            className="w-full studio-slider"
          />
        </div>
      </section>

      <hr className="border-[#262E36]" />

      {/* Camera Orbit & Framing */}
      <section className="space-y-3.5">
        <h2 className="text-sm font-semibold text-[#E6EDF3]">環繞鏡頭與視角</h2>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[#94A3B8]">
            <span>全程環繞圈數（預設剛好 1 圈）</span>
            <span className="font-mono tabular-nums text-amber-400">
              {config.orbitTurns.toFixed(2)} 圈 ({Math.round(config.orbitTurns * 360)}°)
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={2}
            step={0.25}
            value={config.orbitTurns}
            onChange={(e) => onConfigChange({ orbitTurns: Number(e.target.value) })}
            className="w-full studio-slider"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[#94A3B8]">
            <span>起始鏡頭方位角</span>
            <span className="font-mono tabular-nums text-[#E6EDF3]">
              {Math.round(config.startBearing)}°
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={355}
            step={5}
            value={config.startBearing}
            onChange={(e) => onConfigChange({ startBearing: Number(e.target.value) })}
            className="w-full studio-slider"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[#94A3B8]">
            <span>鏡頭俯仰傾角</span>
            <span className="font-mono tabular-nums text-[#E6EDF3]">
              {Math.round(config.cameraPitch)}°
            </span>
          </div>
          <input
            type="range"
            min={35}
            max={70}
            step={1}
            value={config.cameraPitch}
            onChange={(e) => onConfigChange({ cameraPitch: Number(e.target.value) })}
            className="w-full studio-slider"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[#94A3B8]">
            <span>鏡頭距離（縮放等級）</span>
            <span className="font-mono tabular-nums text-[#E6EDF3]">
              Z{config.cameraZoom.toFixed(1)}
            </span>
          </div>
          <input
            type="range"
            min={11.0}
            max={15.8}
            step={0.1}
            value={config.cameraZoom}
            onChange={(e) => onConfigChange({ cameraZoom: Number(e.target.value) })}
            className="w-full studio-slider"
          />
        </div>
      </section>

      <hr className="border-[#262E36]" />

      {/* Video HUD Toggles */}
      <section className="space-y-2.5">
        <h2 className="text-sm font-semibold text-[#E6EDF3]">影片疊加資訊 (HUD)</h2>
        <label className="flex items-center justify-between py-1 text-xs text-[#CBD5E1] cursor-pointer">
          <span>路線標題與即時時間戳記</span>
          <input
            type="checkbox"
            checked={config.showTitleHud}
            onChange={(e) => onConfigChange({ showTitleHud: e.target.checked })}
            className="accent-amber-500 w-4 h-4 rounded cursor-pointer"
          />
        </label>
        <label className="flex items-center justify-between py-1 text-xs text-[#CBD5E1] cursor-pointer">
          <span>累計距離與總爬升統計</span>
          <input
            type="checkbox"
            checked={config.showStatsHud}
            onChange={(e) => onConfigChange({ showStatsHud: e.target.checked })}
            className="accent-amber-500 w-4 h-4 rounded cursor-pointer"
          />
        </label>
        <label className="flex items-center justify-between py-1 text-xs text-[#CBD5E1] cursor-pointer">
          <span>顯示山頭與山屋地標</span>
          <input
            type="checkbox"
            checked={config.showLandmarks}
            onChange={(e) => onConfigChange({ showLandmarks: e.target.checked })}
            className="accent-amber-500 w-4 h-4 rounded cursor-pointer"
          />
        </label>
      </section>

      <hr className="border-[#262E36]" />

      {/* Landmarks Manager */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#E6EDF3]">
            山頭與山屋地標 ({landmarks.filter((l) => l.visible).length}/{landmarks.length})
          </h2>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRefreshOsmLandmarks}
            disabled={isLoadingOsm}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-[#E6EDF3] bg-[#12161B] border border-[#262E36] hover:border-[#3E4A56] rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingOsm ? 'animate-spin' : ''}`} />
            {isLoadingOsm ? '查詢 OSM 中…' : '自動抓取周邊地標'}
          </button>

          <button
            type="button"
            onClick={onTogglePickLandmark}
            className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
              isPickingLandmark
                ? 'bg-amber-500 text-[#0E1114] border-amber-500'
                : 'bg-[#12161B] text-[#E6EDF3] border-[#262E36] hover:border-[#3E4A56]'
            }`}
          >
            <MapPinPlus className="w-3.5 h-3.5" />
            {isPickingLandmark ? '取消點選' : '點地圖新增'}
          </button>
        </div>

        {osmError && (
          <div className="text-xs text-amber-300/90 bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-2">
            {osmError}
          </div>
        )}

        {/* Inline Add Landmark Form after clicking map */}
        {pendingLandmark && (
          <form
            onSubmit={handleSavePending}
            className="p-3 rounded-xl bg-[#12161B] border border-amber-500/50 space-y-2.5"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-amber-400">新增自訂地標</span>
              <button
                type="button"
                onClick={onCancelAddLandmark}
                className="text-[#8B9AA8] hover:text-[#E6EDF3] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <input
              type="text"
              autoFocus
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="例如：玉山主峰、排雲山莊"
              className="w-full px-2.5 py-1.5 text-xs bg-[#0E1114] border border-[#262E36] rounded-md text-[#E6EDF3] focus:outline-none focus:border-amber-500"
            />

            <div className="grid grid-cols-2 gap-2">
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as LandmarkCategory)}
                className="px-2.5 py-1.5 text-xs bg-[#0E1114] border border-[#262E36] rounded-md text-[#E6EDF3] focus:outline-none focus:border-amber-500"
              >
                <option value="peak">山頭 / 三角點</option>
                <option value="hut">山屋 / 營地</option>
                <option value="saddle">鞍部 / 岔路</option>
                <option value="waypoint">一般航點</option>
              </select>
              <input
                type="number"
                value={newEleText}
                onChange={(e) => setNewEleText(e.target.value)}
                placeholder={
                  pendingLandmark.ele !== null
                    ? `自動海拔 ${pendingLandmark.ele}m`
                    : '海拔 (選填)'
                }
                className="px-2.5 py-1.5 text-xs font-mono bg-[#0E1114] border border-[#262E36] rounded-md text-[#E6EDF3] focus:outline-none focus:border-amber-500"
              />
            </div>

            <button
              type="submit"
              className="w-full py-1.5 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-[#0E1114] rounded-md transition-colors cursor-pointer"
            >
              加入地圖標示
            </button>
          </form>
        )}

        {/* Landmarks List */}
        <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
          {landmarks.length === 0 ? (
            <div className="text-xs text-[#64748B] py-4 text-center">
              尚無地標，可點擊上方「自動抓取」或「點地圖新增」。
            </div>
          ) : (
            landmarks.map((lm) => (
              <div
                key={lm.id}
                className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border transition-colors ${
                  lm.visible
                    ? 'bg-[#12161B] border-[#262E36]'
                    : 'bg-[#0E1114] border-[#1B222A] opacity-55'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onToggleLandmarkVisibility(lm.id)}
                  aria-label={lm.visible ? '隱藏此地標' : '顯示此地標'}
                  className="text-[#94A3B8] hover:text-amber-400 transition-colors shrink-0 cursor-pointer"
                >
                  {lm.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                </button>

                {lm.category === 'hut' ? (
                  <Home className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                ) : lm.category === 'peak' ? (
                  <Mountain className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                ) : (
                  <Navigation className="w-3.5 h-3.5 text-[#94A3B8] shrink-0" />
                )}

                <input
                  type="text"
                  value={lm.name}
                  onChange={(e) => onRenameLandmark(lm.id, e.target.value)}
                  className="flex-1 min-w-0 bg-transparent text-xs font-medium text-[#E6EDF3] focus:outline-none focus:bg-[#0E1114] focus:px-1.5 rounded"
                />

                <span className="text-[11px] font-mono tabular-nums text-[#7D8C9C] shrink-0">
                  {lm.ele ? `${lm.ele}m` : '—'} · {SOURCE_LABELS[lm.source]}
                </span>

                <button
                  type="button"
                  onClick={() => onDeleteLandmark(lm.id)}
                  aria-label="刪除此地標"
                  className="text-[#64748B] hover:text-red-400 transition-colors shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
