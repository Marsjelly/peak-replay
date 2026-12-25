/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Film } from 'lucide-react';
import type {
  LandmarkCategory,
  LandmarkItem,
  PhotoItem,
  ReplayConfig,
  TrackData,
} from './types/trail';
import { createDemoPhotos, createDemoTrack, DEMO_LANDMARKS } from './data/demoTrail';
import { computeIdealZoom, parseGpxXml, sampleTrackAtProgress } from './utils/gpxParser';
import { autoCuratePhotos, parseUploadedPhotos, rematchPhotosToTrack } from './utils/exifParser';
import { fetchOsmMountainLandmarks } from './utils/overpass';
import {
  buildTimelineSegments,
  computeTimeBudget,
  evaluateTimelineFrame,
} from './utils/timelineEngine';
import { acquireScreenWakeLock } from './utils/wakeLock';
import {
  clearWorkspaceFromDb,
  loadWorkspaceFromDb,
  saveWorkspaceToDb,
} from './utils/workspaceStorage';
import {
  ReplayStage,
  type ExportProgressInfo,
  type ExportResult,
  type ReplayStageHandle,
} from './components/ReplayStage';
import { ImportPanel } from './components/ImportPanel';
import { PhotoCuratorPanel } from './components/PhotoCuratorPanel';
import { MapCameraPanel, type PendingMapLandmark } from './components/MapCameraPanel';
import { TimelineControls } from './components/TimelineControls';
import { ExportModal } from './components/ExportModal';

type StudioTab = 'import' | 'photos' | 'map';

const STORAGE_KEY = 'trailreel3d_prefs_v1';

const DEFAULT_CONFIG: ReplayConfig = {
  totalDurationSec: 60,
  photoHoldSec: 2.6,
  basemap: 'satellite',
  terrainExaggeration: 1.4,
  cameraPitch: 58,
  cameraZoom: 13.1,
  orbitTurns: 1.0,
  startBearing: 215,
  photoTimeOffsetMin: 0,
  previewQuality: 'fast',
  exportResolution: '720p',
  showTitleHud: true,
  showStatsHud: true,
  showLandmarks: true,
};

function loadSavedConfig(): ReplayConfig {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<ReplayConfig>;
    return {
      ...DEFAULT_CONFIG,
      ...parsed,
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<StudioTab>('import');
  const [track, setTrack] = useState<TrackData>(() => createDemoTrack());
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [landmarks, setLandmarks] = useState<LandmarkItem[]>(DEMO_LANDMARKS);
  const [config, setConfig] = useState<ReplayConfig>(() => loadSavedConfig());

  // Playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<1 | 2>(1);
  const [videoTimeSec, setVideoTimeSec] = useState(0);

  // Upload & OSM state
  const [isUploadingPhotos, setIsUploadingPhotos] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isLoadingOsm, setIsLoadingOsm] = useState(false);
  const [osmError, setOsmError] = useState<string | null>(null);

  // Add landmark on map click state
  const [isPickingLandmark, setIsPickingLandmark] = useState(false);
  const [pendingLandmark, setPendingLandmark] = useState<PendingMapLandmark | null>(null);

  // Export modal state
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgressInfo | null>(null);
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const stageRef = useRef<ReplayStageHandle | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const workspaceHydratedRef = useRef(false);

  // Restore saved GPX + uploaded photos + landmarks from IndexedDB on mount (fallback to built-in Yushan demo)
  useEffect(() => {
    let active = true;
    (async () => {
      const saved = await loadWorkspaceFromDb();
      if (!active) return;

      if (saved) {
        setTrack(saved.track);
        setLandmarks(saved.landmarks);
        setPhotos(saved.photos);
      } else {
        const demoPhotos = await createDemoPhotos(track);
        if (active) {
          setPhotos(demoPhotos);
        }
      }
      if (active) {
        workspaceHydratedRef.current = true;
      }
    })();

    return () => {
      active = false;
    };
    // Run only once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-persist imported GPX track, uploaded photos, and landmarks to IndexedDB whenever edited
  useEffect(() => {
    if (!workspaceHydratedRef.current) return;
    const hasCustomData = !track.isDemo || photos.some((p) => !p.id.startsWith('demo-photo-'));

    const timer = window.setTimeout(() => {
      if (hasCustomData) {
        void saveWorkspaceToDb(track, photos, landmarks);
      } else {
        void clearWorkspaceFromDb();
      }
    }, 350);

    return () => window.clearTimeout(timer);
  }, [track, photos, landmarks]);

  // Persist user preferences to localStorage
  useEffect(() => {
    try {
      const toStore: Partial<ReplayConfig> = {
        totalDurationSec: config.totalDurationSec,
        photoHoldSec: config.photoHoldSec,
        basemap: config.basemap,
        terrainExaggeration: config.terrainExaggeration,
        cameraPitch: config.cameraPitch,
        cameraZoom: config.cameraZoom,
        orbitTurns: config.orbitTurns,
        startBearing: config.startBearing,
        previewQuality: config.previewQuality,
        exportResolution: config.exportResolution,
        showTitleHud: config.showTitleHud,
        showStatsHud: config.showStatsHud,
        showLandmarks: config.showLandmarks,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(toStore));
    } catch {
      // Ignore storage quota errors
    }
  }, [config]);

  const includedPhotos = useMemo(() => photos.filter((p) => p.included), [photos]);
  const budget = useMemo(() => computeTimeBudget(photos, config), [photos, config]);
  const { segments, effectiveTotalSec } = useMemo(
    () => buildTimelineSegments(includedPhotos, config),
    [includedPhotos, config]
  );

  // Clamp playback time when duration shrinks
  useEffect(() => {
    if (videoTimeSec > effectiveTotalSec) {
      setVideoTimeSec(effectiveTotalSec);
    }
  }, [effectiveTotalSec, videoTimeSec]);

  const currentFrame = useMemo(
    () => evaluateTimelineFrame(videoTimeSec, track, includedPhotos, config),
    [videoTimeSec, track, includedPhotos, config]
  );

  // Smooth requestAnimationFrame preview playback loop
  useEffect(() => {
    if (!isPlaying || isExporting) return;
    let rafId = 0;
    let lastPerf = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastPerf) / 1000) * playbackSpeed;
      lastPerf = now;
      setVideoTimeSec((prev) => {
        const next = prev + dt;
        if (next >= effectiveTotalSec) {
          setIsPlaying(false);
          return effectiveTotalSec;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, isExporting, playbackSpeed, effectiveTotalSec]);

  // Keyboard shortcut: Space toggles preview playback
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || exportModalOpen) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      setIsPlaying((prev) => {
        if (!prev && videoTimeSec >= effectiveTotalSec - 0.05) {
          setVideoTimeSec(0);
        }
        return !prev;
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [exportModalOpen, videoTimeSec, effectiveTotalSec]);

  const updateConfig = useCallback((patch: Partial<ReplayConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleResetMapCameraDefaults = useCallback(() => {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage access errors
    }
    const idealZoom = track.isDemo ? DEFAULT_CONFIG.cameraZoom : computeIdealZoom(track);
    setConfig((prev) => ({
      ...prev,
      basemap: DEFAULT_CONFIG.basemap,
      terrainExaggeration: DEFAULT_CONFIG.terrainExaggeration,
      orbitTurns: DEFAULT_CONFIG.orbitTurns,
      startBearing: DEFAULT_CONFIG.startBearing,
      cameraPitch: DEFAULT_CONFIG.cameraPitch,
      cameraZoom: idealZoom,
      showTitleHud: DEFAULT_CONFIG.showTitleHud,
      showStatsHud: DEFAULT_CONFIG.showStatsHud,
      showLandmarks: DEFAULT_CONFIG.showLandmarks,
      previewQuality: DEFAULT_CONFIG.previewQuality,
    }));
  }, [track]);

  const loadOsmLandmarksForTrack = useCallback(
    async (targetTrack: TrackData, baseWaypoints: LandmarkItem[] = []) => {
      setIsLoadingOsm(true);
      setOsmError(null);
      try {
        const osmItems = await fetchOsmMountainLandmarks(targetTrack.bounds, baseWaypoints);
        setLandmarks((prev) => {
          const manualItems = prev.filter((l) => l.source === 'manual');
          return [...manualItems, ...baseWaypoints, ...osmItems];
        });
      } catch (err) {
        setOsmError(
          err instanceof Error
            ? `OSM 地標查詢暫時忙碌（${err.message}），您仍可點地圖手動新增山頭或稍後重試。`
            : '無法取得 OSM 地標，請稍後重試或手動點地圖新增。'
        );
      } finally {
        setIsLoadingOsm(false);
      }
    },
    []
  );

  const handleGpxUpload = useCallback(
    async (file: File) => {
      setUploadError(null);
      setIsPlaying(false);
      try {
        const text = await file.text();
        const { track: parsedTrack, waypoints } = parseGpxXml(text, file.name);
        setTrack(parsedTrack);
        setVideoTimeSec(0);
        updateConfig({ cameraZoom: computeIdealZoom(parsedTrack) });

        // Replace demo photos if switching away from demo, or re-match user photos to new track
        setPhotos((prev) => {
          const userPhotos = prev.filter((p) => !p.id.startsWith('demo-photo-'));
          if (userPhotos.length === 0) return [];
          return rematchPhotosToTrack(userPhotos, parsedTrack, config.photoTimeOffsetMin);
        });

        setLandmarks(waypoints);
        void loadOsmLandmarksForTrack(parsedTrack, waypoints);
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : 'GPX 讀取失敗');
      }
    },
    [config.photoTimeOffsetMin, loadOsmLandmarksForTrack, updateConfig]
  );

  const handlePhotosUpload = useCallback(
    async (files: File[]) => {
      setUploadError(null);
      setIsUploadingPhotos(true);
      try {
        const parsed = await parseUploadedPhotos(files, track, config.photoTimeOffsetMin);
        if (parsed.length === 0) {
          setUploadError('未偵測到支援的圖片檔案（支援 JPG / PNG / WebP）。');
          return;
        }
        setPhotos((prev) => {
          // Automatically clear built-in demo photos once user imports their own photos
          const existingUserPhotos = prev.filter((p) => !p.id.startsWith('demo-photo-'));
          return [...existingUserPhotos, ...parsed].sort((a, b) => a.progress - b.progress);
        });
        setActiveTab('photos');
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : '照片解析失敗');
      } finally {
        setIsUploadingPhotos(false);
      }
    },
    [track, config.photoTimeOffsetMin]
  );

  const handleLoadDemo = useCallback(async () => {
    setIsPlaying(false);
    setUploadError(null);
    setOsmError(null);
    await clearWorkspaceFromDb();
    const demoTrack = createDemoTrack();
    setTrack(demoTrack);
    setLandmarks(DEMO_LANDMARKS);
    setVideoTimeSec(0);
    updateConfig({ cameraZoom: 13.1, photoTimeOffsetMin: 0 });
    const demoPhotos = await createDemoPhotos(demoTrack);
    setPhotos(demoPhotos);
  }, [updateConfig]);

  const handleTogglePhoto = useCallback((id: string) => {
    setPhotos((prev) => prev.map((p) => (p.id === id ? { ...p, included: !p.included } : p)));
  }, []);

  const handleSelectAllPhotos = useCallback((included: boolean) => {
    setPhotos((prev) => prev.map((p) => ({ ...p, included })));
  }, []);

  const handleAutoCurate = useCallback(() => {
    setPhotos((prev) => autoCuratePhotos(prev, budget.recommendedMaxPhotos));
  }, [budget.recommendedMaxPhotos]);

  const handleTimeOffsetChange = useCallback(
    (minutes: number) => {
      updateConfig({ photoTimeOffsetMin: minutes });
      setPhotos((prev) => rematchPhotosToTrack(prev, track, minutes));
    },
    [track, updateConfig]
  );

  const handleUpdatePhotoProgress = useCallback(
    (id: string, progress: number) => {
      const pt = sampleTrackAtProgress(track, progress);
      setPhotos((prev) =>
        prev
          .map((p) =>
            p.id === id
              ? {
                  ...p,
                  progress: pt.progress,
                  lon: pt.lon,
                  lat: pt.lat,
                  ele: Math.round(pt.ele),
                  displayTimeMs: p.exifTimeMs
                    ? p.exifTimeMs + config.photoTimeOffsetMin * 60 * 1000
                    : pt.timeMs,
                  matchMode: 'manual' as const,
                }
              : p
          )
          .sort((a, b) => a.progress - b.progress)
      );
    },
    [track, config.photoTimeOffsetMin]
  );

  const handleUpdatePhotoCaption = useCallback((id: string, caption: string) => {
    setPhotos((prev) => prev.map((p) => (p.id === id ? { ...p, caption } : p)));
  }, []);

  const handleDeletePhoto = useCallback((id: string) => {
    setPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target && target.url.startsWith('blob:')) {
        URL.revokeObjectURL(target.url);
      }
      return prev.filter((p) => p.id !== id);
    });
  }, []);

  const handlePreviewPhoto = useCallback(
    (photo: PhotoItem) => {
      setIsPlaying(false);
      // Ensure photo is included if user explicitly previews it
      if (!photo.included) {
        setPhotos((prev) => prev.map((p) => (p.id === photo.id ? { ...p, included: true } : p)));
        const nextIncluded = [...includedPhotos, { ...photo, included: true }];
        const { segments: nextSegs } = buildTimelineSegments(nextIncluded, config);
        const match = nextSegs.find((s) => s.type === 'photo' && s.photo?.id === photo.id);
        if (match) {
          setVideoTimeSec(match.startSec + (match.endSec - match.startSec) * 0.45);
        }
        return;
      }
      const match = segments.find((s) => s.type === 'photo' && s.photo?.id === photo.id);
      if (match) {
        setVideoTimeSec(match.startSec + (match.endSec - match.startSec) * 0.45);
      }
    },
    [segments, includedPhotos, config]
  );

  const handleMapClickForLandmark = useCallback((lon: number, lat: number, ele: number | null) => {
    setIsPickingLandmark(false);
    setPendingLandmark({ lon, lat, ele });
    setActiveTab('map');
  }, []);

  const handleConfirmAddLandmark = useCallback(
    (name: string, category: LandmarkCategory, ele: number | null) => {
      if (!pendingLandmark) return;
      const newItem: LandmarkItem = {
        id: `manual-lm-${Date.now()}`,
        name,
        category,
        lon: pendingLandmark.lon,
        lat: pendingLandmark.lat,
        ele,
        source: 'manual',
        visible: true,
      };
      setLandmarks((prev) => [newItem, ...prev]);
      setPendingLandmark(null);
    },
    [pendingLandmark]
  );

  const handleOpenExportModal = useCallback(() => {
    setIsPlaying(false);
    setExportError(null);
    setExportResult(null);
    setExportProgress(null);
    setExportModalOpen(true);
  }, []);

  const handleStartExport = useCallback(async () => {
    if (!stageRef.current) return;
    // Keep iPhone / mobile screens awake during export (must be called within the click gesture)
    const wakeLock = acquireScreenWakeLock();

    setIsPlaying(false);
    setIsExporting(true);
    setExportError(null);
    setExportResult(null);
    setExportProgress({ phase: 'warming', progress: 0, detail: '初始化錄製畫布…' });

    const controller = new AbortController();
    exportAbortRef.current = controller;

    try {
      const result = await stageRef.current.exportVideo((info) => {
        setExportProgress(info);
      }, controller.signal);

      setExportResult(result);

      // Immediately trigger download so user gets the video file right away
      const url = URL.createObjectURL(result.blob);
      const safeName = track.name.replace(/[^\w\u4e00-\u9fff-]+/g, '_').slice(0, 40) || 'trail_3d';
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeName}_3d_replay_${config.exportResolution}.${result.extension}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setExportError('已取消錄製輸出。');
      } else {
        setExportError(err instanceof Error ? err.message : '影片錄製失敗，請重試。');
      }
    } finally {
      await wakeLock.release();
      setIsExporting(false);
      exportAbortRef.current = null;
    }
  }, [track.name, config.exportResolution]);

  const handleCancelExport = useCallback(() => {
    exportAbortRef.current?.abort();
  }, []);

  const handleTogglePlay = useCallback(() => {
    setIsPlaying((prev) => {
      if (!prev && videoTimeSec >= effectiveTotalSec - 0.05) {
        setVideoTimeSec(0);
      }
      return !prev;
    });
  }, [videoTimeSec, effectiveTotalSec]);

  return (
    <div className="min-h-screen lg:h-screen flex flex-col bg-[#0E1114] text-[#E6EDF3] lg:overflow-hidden">
      {/* Top Bar Contract: Single Row, 3 Zones separated by gap-8 */}
      <header className="h-14 shrink-0 flex items-center justify-between gap-8 px-5 border-b border-[#262E36] bg-[#12161B]">
        {/* Zone 1: Single-line Brand Wordmark */}
        <span className="text-base font-bold tracking-tight text-[#F8FAFC] whitespace-nowrap shrink-0">
          山跡 TrailReel 3D
        </span>

        {/* Zone 2: Clean Single-Line Text Navigation Links */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
          <button
            type="button"
            onClick={() => setActiveTab('import')}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'import'
                ? 'border-amber-500 text-[#F8FAFC]'
                : 'border-transparent text-[#8B9AA8] hover:text-[#E6EDF3]'
            }`}
          >
            路線與素材
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('photos')}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'photos'
                ? 'border-amber-500 text-[#F8FAFC]'
                : 'border-transparent text-[#8B9AA8] hover:text-[#E6EDF3]'
            }`}
          >
            照片精選 ({budget.includedPhotoCount})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('map')}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'map'
                ? 'border-amber-500 text-[#F8FAFC]'
                : 'border-transparent text-[#8B9AA8] hover:text-[#E6EDF3]'
            }`}
          >
            地形與鏡頭
          </button>
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            disabled={isExporting}
            onClick={handleOpenExportModal}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#0E1114] bg-amber-500 hover:bg-amber-400 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Film className="w-3.5 h-3.5" />
            輸出影片
          </button>
        </div>
      </header>

      {/* Mobile Tab Switcher (only shown on < md viewports) */}
      <div className="md:hidden flex items-center border-b border-[#262E36] bg-[#161B20] px-3">
        {(
          [
            { id: 'import', label: '路線與素材' },
            { id: 'photos', label: `照片 (${budget.includedPhotoCount})` },
            { id: 'map', label: '地形與鏡頭' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`flex-1 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === tab.id
                ? 'border-amber-500 text-[#F8FAFC]'
                : 'border-transparent text-[#8B9AA8]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Main Two-Column Alpine Cartography Studio */}
      <main className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Left Studio Inspector Panel */}
        <aside className="w-full lg:w-[400px] xl:w-[420px] shrink-0 bg-[#161B20] border-b lg:border-b-0 lg:border-r border-[#262E36] lg:overflow-y-auto p-5">
          {activeTab === 'import' && (
            <ImportPanel
              track={track}
              config={config}
              budget={budget}
              isUploadingPhotos={isUploadingPhotos}
              uploadError={uploadError}
              onTrackNameChange={(name) => setTrack((prev) => ({ ...prev, name }))}
              onGpxUpload={handleGpxUpload}
              onPhotosUpload={handlePhotosUpload}
              onLoadDemo={handleLoadDemo}
              onConfigChange={updateConfig}
              onAutoCurate={handleAutoCurate}
              onOpenPhotosTab={() => setActiveTab('photos')}
            />
          )}

          {activeTab === 'photos' && (
            <PhotoCuratorPanel
              photos={photos}
              budget={budget}
              timeOffsetMin={config.photoTimeOffsetMin}
              onTogglePhoto={handleTogglePhoto}
              onSelectAll={handleSelectAllPhotos}
              onAutoCurate={handleAutoCurate}
              onTimeOffsetChange={handleTimeOffsetChange}
              onUpdatePhotoProgress={handleUpdatePhotoProgress}
              onUpdatePhotoCaption={handleUpdatePhotoCaption}
              onDeletePhoto={handleDeletePhoto}
              onPreviewPhoto={handlePreviewPhoto}
            />
          )}

          {activeTab === 'map' && (
            <MapCameraPanel
              config={config}
              landmarks={landmarks}
              isLoadingOsm={isLoadingOsm}
              osmError={osmError}
              isPickingLandmark={isPickingLandmark}
              pendingLandmark={pendingLandmark}
              onConfigChange={updateConfig}
              onResetDefaults={handleResetMapCameraDefaults}
              onRefreshOsmLandmarks={() =>
                void loadOsmLandmarksForTrack(
                  track,
                  landmarks.filter((l) => l.source === 'gpx' || l.source === 'demo')
                )
              }
              onToggleLandmarkVisibility={(id) =>
                setLandmarks((prev) =>
                  prev.map((l) => (l.id === id ? { ...l, visible: !l.visible } : l))
                )
              }
              onRenameLandmark={(id, name) =>
                setLandmarks((prev) => prev.map((l) => (l.id === id ? { ...l, name } : l)))
              }
              onDeleteLandmark={(id) =>
                setLandmarks((prev) => prev.filter((l) => l.id !== id))
              }
              onTogglePickLandmark={() => {
                setIsPlaying(false);
                setPendingLandmark(null);
                setIsPickingLandmark((prev) => !prev);
              }}
              onConfirmAddLandmark={handleConfirmAddLandmark}
              onCancelAddLandmark={() => setPendingLandmark(null)}
            />
          )}
        </aside>

        {/* Right Immersive 9:16 Portrait 3D Stage */}
        <section className="flex-1 min-w-0 min-h-[560px] lg:min-h-0 flex flex-col items-center justify-between gap-3 p-4 lg:p-5 bg-[#0E1114] lg:overflow-hidden">
          {/* Quiet Unboxed Stage Metadata Bar */}
          <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-xs text-[#8B9AA8] font-mono tabular-nums shrink-0">
            <span className="font-sans text-[#CBD5E1] font-medium">{track.name}</span>
            <span aria-hidden="true">·</span>
            <span>9:16 直式預覽</span>
            <span aria-hidden="true">·</span>
            <span>環繞 {Math.round(config.orbitTurns * 360)}°</span>
            <span aria-hidden="true">·</span>
            <span>片長 {Math.round(effectiveTotalSec)}s</span>
          </div>

          {/* 9:16 Live 3D Map + WYSIWYG Compositor */}
          <div className="flex-1 min-h-0 w-full flex items-center justify-center">
            <ReplayStage
              ref={stageRef}
              track={track}
              photos={photos}
              landmarks={landmarks}
              config={config}
              frame={currentFrame}
              isExporting={isExporting}
              isPickingLandmark={isPickingLandmark}
              onMapClickForLandmark={handleMapClickForLandmark}
            />
          </div>

          {/* Bottom Timeline Transport Bar */}
          <div className="w-full shrink-0">
            <TimelineControls
              isPlaying={isPlaying}
              playbackSpeed={playbackSpeed}
              previewQuality={config.previewQuality}
              frame={currentFrame}
              segments={segments}
              effectiveTotalSec={effectiveTotalSec}
              disabled={isExporting}
              onTogglePlay={handleTogglePlay}
              onRestart={() => {
                setIsPlaying(false);
                setVideoTimeSec(0);
              }}
              onSeek={(t) => {
                setIsPlaying(false);
                setVideoTimeSec(t);
              }}
              onToggleSpeed={() => setPlaybackSpeed((s) => (s === 1 ? 2 : 1))}
              onPreviewQualityChange={(q) => updateConfig({ previewQuality: q })}
            />
          </div>
        </section>
      </main>

      {/* High-Res Video Export Dialog */}
      <ExportModal
        isOpen={exportModalOpen}
        track={track}
        config={config}
        budget={budget}
        effectiveTotalSec={effectiveTotalSec}
        isExporting={isExporting}
        exportProgress={exportProgress}
        exportResult={exportResult}
        exportError={exportError}
        onResolutionChange={(res) => updateConfig({ exportResolution: res })}
        onStartExport={handleStartExport}
        onCancelExport={handleCancelExport}
        onClose={() => {
          if (!isExporting) setExportModalOpen(false);
        }}
      />
    </div>
  );
}
