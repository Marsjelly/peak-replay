import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  Map as MapLibreMap,
  setWorkerUrl,
  type GeoJSONSource,
  type MapMouseEvent,
} from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { Mountain, AlertTriangle, Crosshair } from 'lucide-react';
import type {
  LandmarkItem,
  PhotoItem,
  ReplayConfig,
  TimelineFrameState,
  TrackData,
} from '../types/trail';
import { createTerrainStyle } from '../utils/mapStyle';
import { buildTrackLineSlice } from '../utils/gpxParser';
import { drawVideoOverlays, type ProjectedLandmark } from '../utils/canvasCompositor';
import { evaluateTimelineFrame } from '../utils/timelineEngine';
import { createDeterministicMp4Encoder } from '../utils/videoEncoder';

// Register explicit self-contained worker URL for MapLibre GL v6 + Vite bundler compatibility
if (typeof window !== 'undefined' && maplibreWorkerUrl) {
  setWorkerUrl(new URL(maplibreWorkerUrl, window.location.href).href);
}

export interface ExportResult {
  blob: Blob;
  mimeType: string;
  extension: 'mp4' | 'webm';
}

export interface ExportProgressInfo {
  phase: 'warming' | 'recording' | 'finalizing';
  progress: number; // 0..1
  detail: string;
}

export interface ReplayStageHandle {
  exportVideo: (
    onProgress: (info: ExportProgressInfo) => void,
    signal: AbortSignal
  ) => Promise<ExportResult>;
}

interface ReplayStageProps {
  track: TrackData;
  photos: PhotoItem[];
  landmarks: LandmarkItem[];
  config: ReplayConfig;
  frame: TimelineFrameState;
  isExporting: boolean;
  isPickingLandmark: boolean;
  onMapClickForLandmark: (lon: number, lat: number, ele: number | null) => void;
}

function makeActiveRouteGeoJson(track: TrackData, progress: number) {
  const coords = buildTrackLineSlice(track, progress);
  return {
    type: 'FeatureCollection' as const,
    features:
      coords.length >= 2 && progress > 0.0002
        ? [
            {
              type: 'Feature' as const,
              properties: {},
              geometry: { type: 'LineString' as const, coordinates: coords },
            },
          ]
        : [],
  };
}

/**
 * Textbook MapLibre offline synchronization:
 * Must be armed BEFORE calling jumpTo/setData + triggerRepaint, and NEVER short-circuits on
 * stale `areTilesLoaded()` from the previous frame. Fires `onIdlePainted` synchronously inside
 * MapLibre's `idle` event—guaranteed right after `_render()` completes with ALL DEM tiles,
 * satellite/topo tiles, 3D RTT draped textures (`needsFollowUpFrame === false`), and GeoJSON
 * trail updates 100% finished.
 */
function armTrueIdleCapture<T>(
  map: MapLibreMap,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  onIdlePainted: () => T
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Export cancelled', 'AbortError'));
      return;
    }
    let done = false;
    const finish = (capturedViaIdle: boolean) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      map.off('idle', onIdle);
      signal?.removeEventListener('abort', onAbort);
      if (capturedViaIdle) {
        resolve(onIdlePainted());
      } else {
        // Fallback timeout: ensure one fresh synchronous render capture so canvas is never blank
        let fallbackDone = false;
        const captureFallback = () => {
          if (fallbackDone) return;
          fallbackDone = true;
          map.off('render', captureFallback);
          resolve(onIdlePainted());
        };
        map.once('render', captureFallback);
        map.triggerRepaint();
        window.setTimeout(captureFallback, 120);
      }
    };
    const onIdle = () => finish(true);
    const onAbort = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      map.off('idle', onIdle);
      reject(new DOMException('Export cancelled', 'AbortError'));
    };
    const timer = window.setTimeout(() => finish(false), timeoutMs);
    map.once('idle', onIdle);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function chooseSupportedVideoMime(): { mimeType: string; extension: 'mp4' | 'webm' } {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('您的瀏覽器不支援影片錄製功能，建議使用新版 Chrome、Edge 或 Safari。');
  }
  const candidates: Array<{ mimeType: string; extension: 'mp4' | 'webm' }> = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E', extension: 'mp4' },
    { mimeType: 'video/mp4', extension: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp8', extension: 'webm' },
    { mimeType: 'video/webm', extension: 'webm' },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return { mimeType: '', extension: 'webm' };
}

function waitMs(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Export cancelled', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Export cancelled', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isIosOrSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isSafari = /^((?!chrome|android).)*safari/i.test(ua);
  return isIOS || isSafari;
}

// Exact default MapLibre vertical FOV (2 * atan(1/3) = 36.8698976°)
const DEFAULT_VERTICAL_FOV_RAD = 0.6435011087932844;

function getOverscanFactor(): number {
  // Desktop renders 1.6x width & height (2.56x area) so surrounding mountains are pre-loaded & baked
  // outside the 9:16 crop window; iOS Safari uses 1.36x to stay safely within mobile WebGL VRAM limits.
  return isIosOrSafari() ? 1.36 : 1.6;
}

/**
 * Compute expanded vertical FOV (degrees) for an overscan factor `S` so that the inner 1/S
 * center crop has the EXACT same 3D perspective, cameraToCenterDistance, and pixel scale as normal 9:16.
 */
function getOverscannedFovDeg(overscan: number): number {
  const expandedRad = 2 * Math.atan(overscan * Math.tan(DEFAULT_VERTICAL_FOV_RAD / 2));
  return (expandedRad * 180) / Math.PI;
}

/** Wait for MapLibre to paint the current WebGL frame and optionally invoke a synchronous capture callback before buffer swap */
function waitForNextRender(
  map: MapLibreMap,
  signal?: AbortSignal,
  onPainted?: () => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Export cancelled', 'AbortError'));
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      map.off('render', onRender);
      signal?.removeEventListener('abort', onAbort);
      if (onPainted) {
        onPainted();
      }
      resolve();
    };
    const onRender = () => finish();
    const onAbort = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      map.off('render', onRender);
      reject(new DOMException('Export cancelled', 'AbortError'));
    };
    const timer = window.setTimeout(finish, 140);
    map.once('render', onRender);
    map.triggerRepaint();
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export const ReplayStage = forwardRef<ReplayStageHandle, ReplayStageProps>(
  function ReplayStage(
    {
      track,
      photos,
      landmarks,
      config,
      frame,
      isExporting,
      isPickingLandmark,
      onMapClickForLandmark,
    },
    ref
  ) {
    const viewportRef = useRef<HTMLDivElement | null>(null);
    const mapContainerRef = useRef<HTMLDivElement | null>(null);
    const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const mapRef = useRef<MapLibreMap | null>(null);
    const overscanRef = useRef<number>(getOverscanFactor());
    const lastActiveProgressRef = useRef<number>(-1);
    const [mapReady, setMapReady] = useState(false);
    const [webglLost, setWebglLost] = useState(false);

    const propsRef = useRef({
      track,
      photos,
      landmarks,
      config,
      frame,
      isPickingLandmark,
      onMapClickForLandmark,
    });
    propsRef.current = {
      track,
      photos,
      landmarks,
      config,
      frame,
      isPickingLandmark,
      onMapClickForLandmark,
    };

    const ensureTrailLayers = useCallback(
      (map: MapLibreMap, currentTrack: TrackData, currentPhotos: PhotoItem[], progress: number) => {
        const fullCoords = currentTrack.points.map((p) => [p.lon, p.lat]);
        const includedPhotos = currentPhotos.filter((p) => p.included);

        const fullGeoJson = {
          type: 'FeatureCollection' as const,
          features:
            fullCoords.length >= 2
              ? [
                  {
                    type: 'Feature' as const,
                    properties: {},
                    geometry: { type: 'LineString' as const, coordinates: fullCoords },
                  },
                ]
              : [],
        };

        const pinsGeoJson = {
          type: 'FeatureCollection' as const,
          features: includedPhotos.map((p) => ({
            type: 'Feature' as const,
            properties: { id: p.id },
            geometry: { type: 'Point' as const, coordinates: [p.lon, p.lat] },
          })),
        };

        const activeGeoJson = makeActiveRouteGeoJson(currentTrack, progress);

        if (!map.getSource('trail-full')) {
          map.addSource('trail-full', {
            type: 'geojson',
            data: fullGeoJson,
          });
          map.addLayer({
            id: 'trail-full-casing',
            type: 'line',
            source: 'trail-full',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': 'rgba(10, 14, 18, 0.72)',
              'line-width': 6,
            },
          });
          map.addLayer({
            id: 'trail-full-line',
            type: 'line',
            source: 'trail-full',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': 'rgba(226, 232, 240, 0.45)',
              'line-width': 2.5,
              'line-dasharray': [2, 2],
            },
          });
        } else {
          (map.getSource('trail-full') as GeoJSONSource).setData(fullGeoJson);
        }

        if (!map.getSource('trail-active')) {
          map.addSource('trail-active', {
            type: 'geojson',
            data: activeGeoJson,
          });
          map.addLayer({
            id: 'trail-active-casing',
            type: 'line',
            source: 'trail-active',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': 'rgba(12, 16, 22, 0.88)',
              'line-width': 8.5,
            },
          });
          map.addLayer({
            id: 'trail-active-line',
            type: 'line',
            source: 'trail-active',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': '#F59E0B',
              'line-width': 4.5,
            },
          });
        } else {
          (map.getSource('trail-active') as GeoJSONSource).setData(activeGeoJson);
        }
        lastActiveProgressRef.current = progress;

        if (!map.getSource('trail-photo-pins')) {
          map.addSource('trail-photo-pins', { type: 'geojson', data: pinsGeoJson });
          map.addLayer({
            id: 'trail-photo-pins-circle',
            type: 'circle',
            source: 'trail-photo-pins',
            paint: {
              'circle-radius': 5,
              'circle-color': '#38BDF8',
              'circle-stroke-color': '#FFFFFF',
              'circle-stroke-width': 2,
            },
          });
        } else {
          (map.getSource('trail-photo-pins') as GeoJSONSource).setData(pinsGeoJson);
        }
      },
      []
    );

    const projectLandmarksNormalized = useCallback(
      (map: MapLibreMap, items: LandmarkItem[]): ProjectedLandmark[] => {
        const container = map.getContainer();
        const cw = Math.max(1, container.clientWidth);
        const ch = Math.max(1, container.clientHeight);
        const overscan = overscanRef.current;
        const cropW = cw / overscan;
        const cropH = ch / overscan;
        const offsetX = (cw - cropW) / 2;
        const offsetY = (ch - cropH) / 2;
        const result: ProjectedLandmark[] = [];

        for (const lm of items) {
          if (!lm.visible) continue;
          const pt = map.project([lm.lon, lm.lat]);
          if (Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
            result.push({
              landmark: lm,
              x: (pt.x - offsetX) / cropW,
              y: (pt.y - offsetY) / cropH,
            });
          }
        }
        return result;
      },
      []
    );

    const projectPointNormalized = useCallback((map: MapLibreMap, lon: number, lat: number) => {
      const container = map.getContainer();
      const cw = Math.max(1, container.clientWidth);
      const ch = Math.max(1, container.clientHeight);
      const overscan = overscanRef.current;
      const cropW = cw / overscan;
      const cropH = ch / overscan;
      const offsetX = (cw - cropW) / 2;
      const offsetY = (ch - cropH) / 2;
      const pt = map.project([lon, lat]);
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return null;
      return { x: (pt.x - offsetX) / cropW, y: (pt.y - offsetY) / cropH };
    }, []);

    const drawOverlayForFrame = useCallback(
      (map: MapLibreMap, targetFrame: TimelineFrameState) => {
        const overlay = overlayCanvasRef.current;
        const viewport = viewportRef.current;
        if (!overlay || !viewport) return;

        const dpr =
          propsRef.current.config.previewQuality === 'fast'
            ? 1
            : Math.min(2, window.devicePixelRatio || 1);
        const targetW = Math.max(1, Math.round(viewport.clientWidth * dpr));
        const targetH = Math.max(1, Math.round(viewport.clientHeight * dpr));

        if (overlay.width !== targetW || overlay.height !== targetH) {
          overlay.width = targetW;
          overlay.height = targetH;
        }

        const ctx = overlay.getContext('2d');
        if (!ctx) return;

        ctx.clearRect(0, 0, targetW, targetH);

        const projectedLandmarks = projectLandmarksNormalized(map, propsRef.current.landmarks);
        const hikerScreenPos = projectPointNormalized(
          map,
          targetFrame.point.lon,
          targetFrame.point.lat
        );
        const activePhotoScreenPos = targetFrame.activePhoto
          ? projectPointNormalized(
              map,
              targetFrame.activePhoto.photo.lon,
              targetFrame.activePhoto.photo.lat
            )
          : null;

        drawVideoOverlays({
          ctx,
          width: targetW,
          height: targetH,
          track: propsRef.current.track,
          frame: targetFrame,
          config: propsRef.current.config,
          projectedLandmarks,
          hikerScreenPos,
          activePhotoScreenPos,
        });
      },
      [projectLandmarksNormalized, projectPointNormalized]
    );

    const applyFrameToMap = useCallback(
      (map: MapLibreMap, targetFrame: TimelineFrameState, cfg: ReplayConfig) => {
        if (!map.isStyleLoaded()) return;

        // Slice walked coordinates cleanly up to exact current progress so unwalked path never turns yellow
        if (Math.abs(targetFrame.trackProgress - lastActiveProgressRef.current) > 0.0001) {
          const activeSrc = map.getSource('trail-active') as GeoJSONSource | undefined;
          if (activeSrc) {
            activeSrc.setData(
              makeActiveRouteGeoJson(propsRef.current.track, targetFrame.trackProgress)
            );
            lastActiveProgressRef.current = targetFrame.trackProgress;
          }
        }

        // Smooth camera tracking along Gaussian-damped drone path (eliminates GPS/switchback shake)
        map.jumpTo({
          center: [targetFrame.cameraLon, targetFrame.cameraLat],
          zoom: cfg.cameraZoom,
          pitch: cfg.cameraPitch,
          bearing: targetFrame.bearing,
        });

        drawOverlayForFrame(map, targetFrame);
      },
      [drawOverlayForFrame]
    );

    // Initialize MapLibre 3D instance once
    useEffect(() => {
      const container = mapContainerRef.current;
      if (!container) return;

      const initialCfg = propsRef.current.config;
      const initialFrame = propsRef.current.frame;

      const mobileSafari = isIosOrSafari();
      const overscan = overscanRef.current;

      const map = new MapLibreMap({
        container,
        style: createTerrainStyle(initialCfg.basemap, initialCfg.terrainExaggeration),
        center: [initialFrame.cameraLon, initialFrame.cameraLat],
        zoom: initialCfg.cameraZoom,
        pitch: initialCfg.cameraPitch,
        bearing: initialFrame.bearing,
        maxPitch: 75,
        fadeDuration: 0,
        maxTileCacheSize: mobileSafari ? 260 : 900,
        maxTileCacheZoomLevels: mobileSafari ? 7 : 12,
        attributionControl: false,
        interactive: false,
        pixelRatio:
          initialCfg.previewQuality === 'fast' || mobileSafari
            ? 1
            : Math.min(2, window.devicePixelRatio || 1),
        canvasContextAttributes: {
          // Avoid MSAA & persistent VRAM buffer on iOS Safari which triggers black WebGL terrain screens
          preserveDrawingBuffer: !mobileSafari,
          antialias: false,
        },
      });

      // Match expanded vertical FOV to the overscanned container so the center 9:16 crop has
      // identical 3D perspective while pre-loading surrounding terrain well outside all 4 edges.
      if (typeof map.setVerticalFieldOfView === 'function') {
        map.setVerticalFieldOfView(getOverscannedFovDeg(overscan));
      }

      mapRef.current = map;

      const canvas = map.getCanvas();
      const handleContextLost = (e: Event) => {
        e.preventDefault();
        setWebglLost(true);
      };
      const handleContextRestored = () => {
        setWebglLost(false);
        map.triggerRepaint();
      };
      canvas.addEventListener('webglcontextlost', handleContextLost);
      canvas.addEventListener('webglcontextrestored', handleContextRestored);

      const handleLoad = () => {
        ensureTrailLayers(
          map,
          propsRef.current.track,
          propsRef.current.photos,
          propsRef.current.frame.trackProgress
        );
        setMapReady(true);
        applyFrameToMap(map, propsRef.current.frame, propsRef.current.config);
      };

      map.on('load', handleLoad);
      map.on('render', () => {
        if (map.isStyleLoaded()) {
          drawOverlayForFrame(map, propsRef.current.frame);
        }
      });

      map.on('click', (ev: MapMouseEvent) => {
        if (!propsRef.current.isPickingLandmark) return;
        const { lng, lat } = ev.lngLat;
        let queriedEle: number | null = null;
        try {
          const elev = map.queryTerrainElevation([lng, lat]);
          if (typeof elev === 'number' && Number.isFinite(elev)) {
            queriedEle = Math.round(
              elev / Math.max(0.1, propsRef.current.config.terrainExaggeration)
            );
          }
        } catch {
          queriedEle = null;
        }
        propsRef.current.onMapClickForLandmark(lng, lat, queriedEle);
      });

      const ro = new ResizeObserver(() => {
        map.resize();
        if (map.isStyleLoaded()) {
          drawOverlayForFrame(map, propsRef.current.frame);
        }
      });
      ro.observe(container);

      return () => {
        ro.disconnect();
        canvas.removeEventListener('webglcontextlost', handleContextLost);
        canvas.removeEventListener('webglcontextrestored', handleContextRestored);
        map.remove();
        mapRef.current = null;
      };
    }, [applyFrameToMap, drawOverlayForFrame, ensureTrailLayers]);

    // Sync basemap visibility & terrain exaggeration without rebuilding entire map
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !mapReady || !map.isStyleLoaded()) return;

      if (map.getLayer('layer-satellite')) {
        map.setLayoutProperty(
          'layer-satellite',
          'visibility',
          config.basemap === 'topo' ? 'none' : 'visible'
        );
        map.setPaintProperty(
          'layer-satellite',
          'raster-saturation',
          config.basemap === 'hybrid' ? -0.1 : 0.05
        );
      }

      if (map.getLayer('layer-topo')) {
        map.setLayoutProperty(
          'layer-topo',
          'visibility',
          config.basemap === 'satellite' ? 'none' : 'visible'
        );
        map.setPaintProperty(
          'layer-topo',
          'raster-opacity',
          config.basemap === 'hybrid' ? 0.42 : 1
        );
      }

      if (map.getLayer('layer-hillshade')) {
        map.setPaintProperty(
          'layer-hillshade',
          'hillshade-exaggeration',
          config.basemap === 'topo' ? 0.55 : 0.38
        );
      }

      map.setTerrain({
        source: 'aws-terrain-dem',
        exaggeration: config.terrainExaggeration,
      });

      const targetDpr =
        config.previewQuality === 'fast' ? 1 : Math.min(2, window.devicePixelRatio || 1);
      if (typeof map.setPixelRatio === 'function') {
        map.setPixelRatio(targetDpr);
      }
      map.resize();
    }, [config.basemap, config.terrainExaggeration, config.previewQuality, mapReady]);

    // Sync full track & photo pin GeoJSON whenever track or photos list updates
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !mapReady || !map.isStyleLoaded()) return;
      ensureTrailLayers(map, track, photos, frame.trackProgress);
      drawOverlayForFrame(map, frame);
    }, [track, photos, mapReady, ensureTrailLayers, drawOverlayForFrame]);

    // Sync camera & active progress whenever frame or landmarks/HUD change
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !mapReady || isExporting) return;
      applyFrameToMap(map, frame, config);
    }, [
      frame,
      landmarks,
      config.cameraPitch,
      config.cameraZoom,
      config.showTitleHud,
      config.showStatsHud,
      config.showLandmarks,
      mapReady,
      isExporting,
      applyFrameToMap,
    ]);

    // Imperative stutter-free 9:16 video export (WebCodecs deterministic MP4 primary + MediaRecorder fallback)
    useImperativeHandle(
      ref,
      () => ({
        async exportVideo(onProgress, signal): Promise<ExportResult> {
          const map = mapRef.current;
          if (!map || !map.isStyleLoaded()) {
            throw new Error('3D 地圖尚未準備完成，請稍候片刻再試。');
          }

          const {
            track: curTrack,
            photos: curPhotos,
            landmarks: curLandmarks,
            config: curCfg,
          } = propsRef.current;
          const includedPhotos = curPhotos.filter((p) => p.included);

          const exportW = curCfg.exportResolution === '1080p' ? 1080 : 720;
          const exportH = curCfg.exportResolution === '1080p' ? 1920 : 1280;
          const fps = 30;
          const bitrate = curCfg.exportResolution === '1080p' ? 10_000_000 : 6_500_000;
          const prevPixelRatio = map.getPixelRatio();

          // Temporarily boost WebGL pixelRatio so the center-cropped 9:16 region is crisp at full export resolution
          // while keeping the overscanned WebGL canvas safely within desktop/iOS renderbuffer VRAM limits.
          const mobileSafari = isIosOrSafari();
          const overscan = overscanRef.current;
          const containerW = Math.max(1, map.getContainer().clientWidth);
          const containerH = Math.max(1, map.getContainer().clientHeight);
          const viewportW = Math.max(1, viewportRef.current?.clientWidth || containerW / overscan);
          const maxWebglHeight = mobileSafari ? 2800 : 4096;
          const maxRatioByVram = maxWebglHeight / containerH;
          const maxSafeRatio = Math.min(mobileSafari ? 2 : 3.5, maxRatioByVram);
          const neededRatio = Math.min(maxSafeRatio, Math.max(1.5, exportW / viewportW));
          if (typeof map.setPixelRatio === 'function') {
            map.setPixelRatio(neededRatio);
            map.resize();
          }

          try {
            // Phase 1: Settle frame 0 cleanly with overscanned frustum
            onProgress({
              phase: 'warming',
              progress: 0.5,
              detail: '正在準備擴大視野 3D 地形與高解析度畫布…',
            });

            const firstFrame = evaluateTimelineFrame(0, curTrack, includedPhotos, curCfg);
            const initIdlePromise = armTrueIdleCapture(map, 6000, signal, () => {});
            applyFrameToMap(map, firstFrame, curCfg);
            map.triggerRepaint();
            await initIdlePromise;

            onProgress({
              phase: 'warming',
              progress: 1,
              detail: '起點地形就緒，開始逐幀算圖…',
            });

            // Composite offscreen canvas at exact 9:16 resolution
            const recordCanvas = document.createElement('canvas');
            recordCanvas.width = exportW;
            recordCanvas.height = exportH;
            const rCtx = recordCanvas.getContext('2d', { alpha: false });
            if (!rCtx) {
              throw new Error('瀏覽器無法建立 2D 合成畫布。');
            }

            const totalDurationSec = firstFrame.totalDurationSec;
            const totalFrames = Math.max(1, Math.ceil(totalDurationSec * fps));

            // Center-crop the exact inner 1/overscan 9:16 window out of the overscanned WebGL canvas
            const captureLiveMapAndCompose = (evalFrame: TimelineFrameState) => {
              const glCanvas = map.getCanvas();
              const srcW = glCanvas.width / overscan;
              const srcH = glCanvas.height / overscan;
              const srcX = (glCanvas.width - srcW) / 2;
              const srcY = (glCanvas.height - srcH) / 2;

              rCtx.fillStyle = '#0d1520';
              rCtx.fillRect(0, 0, exportW, exportH);
              rCtx.drawImage(
                glCanvas,
                srcX,
                srcY,
                srcW,
                srcH,
                0,
                0,
                exportW,
                exportH
              );

              const projectedLandmarks = projectLandmarksNormalized(map, curLandmarks);
              const hikerScreenPos = projectPointNormalized(
                map,
                evalFrame.point.lon,
                evalFrame.point.lat
              );
              const activePhotoScreenPos = evalFrame.activePhoto
                ? projectPointNormalized(
                    map,
                    evalFrame.activePhoto.photo.lon,
                    evalFrame.activePhoto.photo.lat
                  )
                : null;

              drawVideoOverlays({
                ctx: rCtx,
                width: exportW,
                height: exportH,
                track: curTrack,
                frame: evalFrame,
                config: curCfg,
                projectedLandmarks,
                hikerScreenPos,
                activePhotoScreenPos,
              });
            };

            // PRIMARY PATH: Offline deterministic WebCodecs H.264 + mp4-muxer (100% locked 30.00fps, overscanned zero pop-in!)
            const mp4Encoder = await createDeterministicMp4Encoder({
              width: exportW,
              height: exportH,
              fps,
              bitrate,
            });

            if (mp4Encoder) {
              try {
                for (let frameIdx = 0; frameIdx <= totalFrames; frameIdx++) {
                  if (signal.aborted) {
                    mp4Encoder.abort();
                    throw new DOMException('Export cancelled', 'AbortError');
                  }

                  const tSec = Math.min(totalDurationSec, frameIdx / fps);
                  const evalFrame = evaluateTimelineFrame(tSec, curTrack, includedPhotos, curCfg);

                  // Every frame—including during photo popups as the camera keeps orbiting—arms `idle`
                  // BEFORE mutating camera/trail so MapLibre completes all overscanned DEM/satellite tiles
                  // and 3D RTT terrain baking before we center-crop the frame.
                  const idlePromise = armTrueIdleCapture(map, 6000, signal, () => {
                    captureLiveMapAndCompose(evalFrame);
                  });

                  applyFrameToMap(map, evalFrame, curCfg);
                  map.triggerRepaint();
                  await idlePromise;

                  await mp4Encoder.addFrame(recordCanvas, frameIdx);

                  if (frameIdx % 4 === 0 || frameIdx === totalFrames) {
                    onProgress({
                      phase: 'recording',
                      progress: frameIdx / totalFrames,
                      detail: `擴大視野逐幀算圖 (${frameIdx}/${totalFrames} 幀 · ${tSec.toFixed(1)}s / ${totalDurationSec.toFixed(0)}s)`,
                    });
                  }
                }

                onProgress({
                  phase: 'finalizing',
                  progress: 1,
                  detail: '正在封裝高流暢度 H.264 MP4 檔案…',
                });

                const blob = await mp4Encoder.finalize();
                return {
                  blob,
                  mimeType: 'video/mp4',
                  extension: 'mp4',
                };
              } catch (err) {
                mp4Encoder.abort();
                throw err;
              }
            }

            // FALLBACK PATH: Legacy browsers without WebCodecs use MediaRecorder
            const { mimeType, extension } = chooseSupportedVideoMime();
            const stream = recordCanvas.captureStream(fps);
            const chunks: BlobPart[] = [];
            const recorderOptions: MediaRecorderOptions = { videoBitsPerSecond: bitrate };
            if (mimeType) recorderOptions.mimeType = mimeType;
            const recorder = new MediaRecorder(stream, recorderOptions);
            recorder.ondataavailable = (ev) => {
              if (ev.data && ev.data.size > 0) chunks.push(ev.data);
            };

            const stoppedPromise = new Promise<Blob>((resolve, reject) => {
              recorder.onstop = () => {
                const finalType = recorder.mimeType || mimeType || 'video/webm';
                resolve(new Blob(chunks, { type: finalType }));
              };
              recorder.onerror = () => reject(new Error('影片編碼錄製過程發生錯誤。'));
            });

            recorder.start(250);
            const frameIntervalMs = 1000 / fps;
            const startPerf = performance.now();

            for (let frameIdx = 0; frameIdx <= totalFrames; frameIdx++) {
              if (signal.aborted) {
                if (recorder.state !== 'inactive') recorder.stop();
                stream.getTracks().forEach((t) => t.stop());
                throw new DOMException('Export cancelled', 'AbortError');
              }

              const tSec = Math.min(totalDurationSec, frameIdx / fps);
              const evalFrame = evaluateTimelineFrame(tSec, curTrack, includedPhotos, curCfg);
              applyFrameToMap(map, evalFrame, curCfg);
              await waitForNextRender(map, signal, () => {
                captureLiveMapAndCompose(evalFrame);
              });

              if (frameIdx % 4 === 0 || frameIdx === totalFrames) {
                onProgress({
                  phase: 'recording',
                  progress: frameIdx / totalFrames,
                  detail: `正在錄製 9:16 影片 (${tSec.toFixed(1)}s / ${totalDurationSec.toFixed(0)}s)`,
                });
              }

              const remaining = startPerf + (frameIdx + 1) * frameIntervalMs - performance.now();
              if (remaining > 2) await waitMs(remaining, signal);
            }

            onProgress({
              phase: 'finalizing',
              progress: 1,
              detail: '正在封裝影片檔案…',
            });

            recorder.stop();
            const blob = await stoppedPromise;
            stream.getTracks().forEach((t) => t.stop());

            return {
              blob,
              mimeType: blob.type || mimeType || 'video/webm',
              extension: blob.type.includes('mp4') ? 'mp4' : extension,
            };
          } finally {
            if (typeof map.setPixelRatio === 'function') {
              map.setPixelRatio(prevPixelRatio);
              map.resize();
            }
            applyFrameToMap(map, propsRef.current.frame, propsRef.current.config);
          }
        },
      }),
      [applyFrameToMap, projectLandmarksNormalized, projectPointNormalized]
    );

    return (
      <div className="relative flex items-center justify-center w-full h-full min-h-0">
        {/* 9:16 Portrait Phone Viewport Container with explicit non-zero mobile dimensions for iOS Safari */}
        <div
          ref={viewportRef}
          className={`relative w-[min(86vw,340px)] aspect-[9/16] lg:w-auto lg:h-full lg:max-h-[calc(100vh-176px)] max-w-full rounded-[22px] overflow-hidden bg-[#0b1016] border border-[#262E36] shadow-[0_24px_80px_rgba(0,0,0,0.65)] ${
            isPickingLandmark ? 'cursor-crosshair ring-2 ring-amber-500/80' : ''
          }`}
        >
          {/* Overscanned Live MapLibre 3D WebGL Layer (centered crop hides surrounding pre-rendered terrain margin) */}
          <div
            ref={mapContainerRef}
            className={
              overscanRef.current > 1.5
                ? 'absolute w-[160%] h-[160%] -left-[30%] -top-[30%]'
                : 'absolute w-[136%] h-[136%] -left-[18%] -top-[18%]'
            }
          />

          {/* Unified WYSIWYG 2D Video Overlay Layer (Landmarks, Hiker Dot, HUD, Photo Card) */}
          <canvas
            ref={overlayCanvasRef}
            className="absolute inset-0 w-full h-full pointer-events-none"
          />

          {/* Picking Landmark Helper Banner */}
          {isPickingLandmark && (
            <div className="absolute top-3 left-3 right-3 z-20 flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#0E1114]/90 border border-amber-500/50 text-xs font-medium text-amber-300 backdrop-blur-sm pointer-events-none">
              <Crosshair className="w-3.5 h-3.5 shrink-0" />
              <span>請在地圖上點擊欲標記的山頭或山屋位置</span>
            </div>
          )}

          {/* Initial Loading State */}
          {!mapReady && !webglLost && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#0E1114]/95 text-[#94A3B8]">
              <Mountain className="w-8 h-8 text-amber-500 animate-pulse" />
              <div className="text-sm font-medium text-[#E6EDF3]">正在載入 3D 地形圖磚</div>
              <div className="text-xs text-[#64748B]">AWS Terrarium 高程 · Esri 衛星地貌</div>
            </div>
          )}

          {/* WebGL Context Lost Fallback */}
          {webglLost && (
            <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 px-6 text-center bg-[#0E1114]/95">
              <AlertTriangle className="w-8 h-8 text-amber-500" />
              <div className="text-sm font-semibold text-[#E6EDF3]">WebGL 繪圖環境暫時中斷</div>
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                請重新整理頁面，或切換至「順暢預覽」模式以減少顯示卡資源佔用。
              </p>
            </div>
          )}
        </div>
      </div>
    );
  }
);
