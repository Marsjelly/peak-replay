import exifr from 'exifr';
import type { PhotoItem, PhotoMatchMode, TrackData } from '../types/trail';
import {
  findNearestProgressByGps,
  findProgressByTimestamp,
  sampleTrackAtProgress,
} from './gpxParser';
import { loadImageElement } from '../data/demoTrail';

function parseExifDate(value: unknown): number | null {
  if (!value) return null;
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.getTime();
  }
  if (typeof value === 'string') {
    // Handle EXIF format "YYYY:MM:DD HH:mm:ss"
    const normalized = value.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3');
    const ms = Date.parse(normalized);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

export function matchPhotoToTrack(
  photo: Pick<PhotoItem, 'exifTimeMs' | 'exifLon' | 'exifLat' | 'progress' | 'matchMode'>,
  track: TrackData,
  timeOffsetMin: number,
  fallbackProgress: number
): {
  progress: number;
  lon: number;
  lat: number;
  ele: number;
  displayTimeMs: number;
  matchMode: PhotoMatchMode;
} {
  // Preserve manual positioning unless explicitly re-matched
  if (photo.matchMode === 'manual') {
    const pt = sampleTrackAtProgress(track, photo.progress);
    return {
      progress: pt.progress,
      lon: pt.lon,
      lat: pt.lat,
      ele: Math.round(pt.ele),
      displayTimeMs: photo.exifTimeMs
        ? photo.exifTimeMs + timeOffsetMin * 60 * 1000
        : pt.timeMs,
      matchMode: 'manual',
    };
  }

  // 1. Prefer EXIF timestamp when track has real timestamps and photo time falls inside the hike
  if (photo.exifTimeMs !== null && track.hasRealTimestamps) {
    const timeMatch = findProgressByTimestamp(track, photo.exifTimeMs, timeOffsetMin);
    if (timeMatch.inRange) {
      return {
        progress: timeMatch.progress,
        lon: timeMatch.point.lon,
        lat: timeMatch.point.lat,
        ele: Math.round(timeMatch.point.ele),
        displayTimeMs: photo.exifTimeMs + timeOffsetMin * 60 * 1000,
        matchMode: 'exif-time',
      };
    }
  }

  // 2. Next prefer EXIF GPS if within 8km of the trail
  if (photo.exifLon !== null && photo.exifLat !== null) {
    const gpsMatch = findNearestProgressByGps(track, photo.exifLon, photo.exifLat);
    if (gpsMatch.distanceKm <= 8) {
      return {
        progress: gpsMatch.progress,
        lon: gpsMatch.point.lon,
        lat: gpsMatch.point.lat,
        ele: Math.round(gpsMatch.point.ele),
        displayTimeMs:
          photo.exifTimeMs !== null
            ? photo.exifTimeMs + timeOffsetMin * 60 * 1000
            : gpsMatch.point.timeMs,
        matchMode: 'exif-gps',
      };
    }
  }

  // 3. Fallback: even spread along the route (user can manually drag slider anytime)
  const pt = sampleTrackAtProgress(track, fallbackProgress);
  return {
    progress: pt.progress,
    lon: pt.lon,
    lat: pt.lat,
    ele: Math.round(pt.ele),
    displayTimeMs:
      photo.exifTimeMs !== null
        ? photo.exifTimeMs + timeOffsetMin * 60 * 1000
        : pt.timeMs,
    matchMode: 'auto-spread',
  };
}

export async function parseUploadedPhotos(
  files: File[],
  track: TrackData,
  timeOffsetMin: number
): Promise<PhotoItem[]> {
  const imageFiles = files.filter(
    (f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)
  );

  const rawEntries = await Promise.all(
    imageFiles.map(async (file, index) => {
      const url = URL.createObjectURL(file);
      let exifTimeMs: number | null = null;
      let exifLon: number | null = null;
      let exifLat: number | null = null;

      try {
        const meta = await exifr.parse(file, {
          gps: true,
          exif: true,
          pick: ['DateTimeOriginal', 'CreateDate', 'ModifyDate', 'latitude', 'longitude'],
        });
        if (meta) {
          exifTimeMs =
            parseExifDate(meta.DateTimeOriginal) ??
            parseExifDate(meta.CreateDate) ??
            parseExifDate(meta.ModifyDate);
          if (Number.isFinite(meta.latitude) && Number.isFinite(meta.longitude)) {
            exifLat = meta.latitude;
            exifLon = meta.longitude;
          }
        }
      } catch {
        // Gracefully ignore unreadable EXIF blocks
      }

      // Fallback to file lastModified if no EXIF time
      if (exifTimeMs === null && Number.isFinite(file.lastModified)) {
        exifTimeMs = file.lastModified;
      }

      let imageEl: HTMLImageElement | null = null;
      try {
        imageEl = await loadImageElement(url);
      } catch {
        imageEl = null;
      }

      const fallbackProgress =
        imageFiles.length === 1
          ? 0.5
          : 0.08 + (index / (imageFiles.length - 1)) * 0.84;

      const matched = matchPhotoToTrack(
        {
          exifTimeMs,
          exifLon,
          exifLat,
          progress: fallbackProgress,
          matchMode: 'auto-spread',
        },
        track,
        timeOffsetMin,
        fallbackProgress
      );

      return {
        id: `photo-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
        fileName: file.name,
        caption: '',
        url,
        blob: file,
        imageEl,
        width: imageEl?.naturalWidth || 1200,
        height: imageEl?.naturalHeight || 900,
        exifTimeMs,
        exifLon,
        exifLat,
        progress: matched.progress,
        lon: matched.lon,
        lat: matched.lat,
        ele: matched.ele,
        displayTimeMs: matched.displayTimeMs,
        matchMode: matched.matchMode,
        included: true,
      } satisfies PhotoItem;
    })
  );

  return rawEntries.sort((a, b) => a.progress - b.progress);
}

/** Re-match all non-manual photos when track or time offset changes */
export function rematchPhotosToTrack(
  photos: PhotoItem[],
  track: TrackData,
  timeOffsetMin: number
): PhotoItem[] {
  const total = photos.length;
  return photos
    .map((photo, idx) => {
      const fallback = total <= 1 ? 0.5 : 0.08 + (idx / (total - 1)) * 0.84;
      const matched = matchPhotoToTrack(photo, track, timeOffsetMin, fallback);
      return {
        ...photo,
        ...matched,
      };
    })
    .sort((a, b) => a.progress - b.progress);
}

/** Evenly select up to `maxCount` photos distributed across the route progress */
export function autoCuratePhotos(photos: PhotoItem[], maxCount: number): PhotoItem[] {
  const sorted = [...photos].sort((a, b) => a.progress - b.progress);
  if (maxCount <= 0) {
    return sorted.map((p) => ({ ...p, included: false }));
  }
  if (sorted.length <= maxCount) {
    return sorted.map((p) => ({ ...p, included: true }));
  }

  const chosenIds = new Set<string>();
  const minP = sorted[0].progress;
  const maxP = sorted[sorted.length - 1].progress;

  for (let i = 0; i < maxCount; i++) {
    const targetP =
      maxCount === 1 ? (minP + maxP) / 2 : minP + (i / (maxCount - 1)) * (maxP - minP);
    let bestPhoto: PhotoItem | null = null;
    let bestDiff = Infinity;
    for (const p of sorted) {
      if (chosenIds.has(p.id)) continue;
      const diff = Math.abs(p.progress - targetP);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestPhoto = p;
      }
    }
    if (bestPhoto) {
      chosenIds.add(bestPhoto.id);
    }
  }

  return sorted.map((p) => ({ ...p, included: chosenIds.has(p.id) }));
}
