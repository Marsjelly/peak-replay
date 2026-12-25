export interface TrackPoint {
  lon: number;
  lat: number;
  ele: number;
  timeMs: number;
  distKm: number;
  elevGainM: number;
  /** Normalized progress along the route from 0 to 1 */
  progress: number;
}

export interface TrackBounds {
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
  centerLon: number;
  centerLat: number;
}

export interface TrackData {
  id: string;
  name: string;
  fileName: string;
  isDemo: boolean;
  points: TrackPoint[];
  totalDistKm: number;
  totalElevGainM: number;
  minEleM: number;
  maxEleM: number;
  startTimeMs: number;
  endTimeMs: number;
  hasRealTimestamps: boolean;
  bounds: TrackBounds;
}

export type PhotoMatchMode = 'exif-time' | 'exif-gps' | 'manual' | 'auto-spread';

export interface PhotoItem {
  id: string;
  fileName: string;
  caption: string;
  url: string;
  /** Original uploaded binary Blob retained for IndexedDB reload persistence */
  blob?: Blob;
  imageEl: HTMLImageElement | null;
  width: number;
  height: number;
  /** Raw EXIF timestamp if available */
  exifTimeMs: number | null;
  /** Raw EXIF GPS if available */
  exifLon: number | null;
  exifLat: number | null;
  /** Matched position along track (0..1) */
  progress: number;
  lon: number;
  lat: number;
  ele: number;
  displayTimeMs: number;
  matchMode: PhotoMatchMode;
  included: boolean;
}

export type LandmarkCategory = 'peak' | 'hut' | 'saddle' | 'waypoint';
export type LandmarkSource = 'osm' | 'gpx' | 'manual' | 'demo';

export interface LandmarkItem {
  id: string;
  name: string;
  category: LandmarkCategory;
  lon: number;
  lat: number;
  ele: number | null;
  source: LandmarkSource;
  visible: boolean;
}

export type BasemapStyle = 'satellite' | 'topo' | 'hybrid';
export type ExportResolution = '720p' | '1080p';
export type PreviewQuality = 'fast' | 'sharp';

export interface ReplayConfig {
  /** Total target video duration in seconds (default 60) */
  totalDurationSec: number;
  /** How long each photo stays popped up in seconds (default 2.6) */
  photoHoldSec: number;
  /** Map basemap style */
  basemap: BasemapStyle;
  /** 3D terrain vertical exaggeration (1.0 - 2.2) */
  terrainExaggeration: number;
  /** Camera pitch angle in degrees (35 - 72) */
  cameraPitch: number;
  /** Camera zoom level (11.5 - 15.8) */
  cameraZoom: number;
  /** Number of 360° orbits across the entire trail (default 1.0) */
  orbitTurns: number;
  /** Starting camera bearing in degrees (0 - 360) */
  startBearing: number;
  /** Global photo EXIF time offset in minutes */
  photoTimeOffsetMin: number;
  /** Preview rendering quality */
  previewQuality: PreviewQuality;
  /** Final video export resolution */
  exportResolution: ExportResolution;
  /** Show route title + live timestamp HUD */
  showTitleHud: boolean;
  /** Show cumulative distance + elevation gain HUD */
  showStatsHud: boolean;
  /** Show mountain/hut landmark labels */
  showLandmarks: boolean;
}

export interface TimelineSegment {
  type: 'move' | 'photo';
  startSec: number;
  endSec: number;
  startProgress: number;
  endProgress: number;
  photo?: PhotoItem;
}

export interface ActivePhotoState {
  photo: PhotoItem;
  localTimeSec: number;
  durationSec: number;
  /** 0..1 smooth opacity */
  opacity: number;
  /** Scale factor for entrance/exit pop animation */
  scale: number;
  /** Vertical pixel offset normalized (-1..1) */
  lift: number;
}

export interface TimelineFrameState {
  videoTimeSec: number;
  totalDurationSec: number;
  trackProgress: number;
  point: TrackPoint;
  /** Zero-phase Gaussian smoothed camera focus coordinates to prevent GPS/switchback jitter */
  cameraLon: number;
  cameraLat: number;
  bearing: number;
  segmentType: 'move' | 'photo';
  activePhoto: ActivePhotoState | null;
}

export interface TimeBudgetInfo {
  totalDurationSec: number;
  includedPhotoCount: number;
  totalPhotoCount: number;
  photoTotalSec: number;
  moveTotalSec: number;
  moveRatio: number;
  isTight: boolean;
  isOverBudget: boolean;
  recommendedMaxPhotos: number;
}
