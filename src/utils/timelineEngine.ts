import type {
  ActivePhotoState,
  PhotoItem,
  ReplayConfig,
  TimeBudgetInfo,
  TimelineFrameState,
  TimelineSegment,
  TrackData,
} from '../types/trail';
import { sampleSmoothedCameraCenter, sampleTrackAtProgress } from './gpxParser';

export function computeTimeBudget(
  photos: PhotoItem[],
  config: ReplayConfig
): TimeBudgetInfo {
  const includedPhotos = photos.filter((p) => p.included);
  const includedPhotoCount = includedPhotos.length;
  const totalDurationSec = Math.max(15, config.totalDurationSec);
  const photoTotalSec = Number((includedPhotoCount * config.photoHoldSec).toFixed(1));
  const moveTotalSec = Math.max(0, Number((totalDurationSec - photoTotalSec).toFixed(1)));
  const moveRatio = totalDurationSec > 0 ? moveTotalSec / totalDurationSec : 0;

  // Recommend leaving at least 40% of total video duration for smooth 3D trail movement
  const maxPhotoTimeBudget = totalDurationSec * 0.6;
  const recommendedMaxPhotos = Math.max(
    0,
    Math.floor(maxPhotoTimeBudget / Math.max(0.5, config.photoHoldSec))
  );

  return {
    totalDurationSec,
    includedPhotoCount,
    totalPhotoCount: photos.length,
    photoTotalSec,
    moveTotalSec,
    moveRatio,
    isTight: moveRatio < 0.38 && moveTotalSec >= 5,
    isOverBudget: moveTotalSec < 5,
    recommendedMaxPhotos,
  };
}

/** Build ordered move & photo-pause segments spanning [0, totalDurationSec] */
export function buildTimelineSegments(
  includedPhotos: PhotoItem[],
  config: ReplayConfig
): { segments: TimelineSegment[]; effectiveTotalSec: number } {
  const sortedPhotos = [...includedPhotos]
    .filter((p) => p.included)
    .sort((a, b) => a.progress - b.progress);

  const requestedTotal = Math.max(15, config.totalDurationSec);
  const holdSec = Math.max(1.0, config.photoHoldSec);
  const rawPhotoTotal = sortedPhotos.length * holdSec;

  // Always reserve at least 5 seconds of movement so the route can travel even if user over-selects
  const minMoveSec = 5;
  const moveTotalSec = Math.max(minMoveSec, requestedTotal - rawPhotoTotal);
  const effectiveTotalSec = moveTotalSec + rawPhotoTotal;

  const segments: TimelineSegment[] = [];
  let cursorSec = 0;
  let cursorProgress = 0;

  for (const photo of sortedPhotos) {
    const targetProgress = Math.max(cursorProgress, Math.min(1, photo.progress));
    const deltaProgress = targetProgress - cursorProgress;
    const moveDur = deltaProgress * moveTotalSec;

    if (moveDur > 0.0001) {
      segments.push({
        type: 'move',
        startSec: cursorSec,
        endSec: cursorSec + moveDur,
        startProgress: cursorProgress,
        endProgress: targetProgress,
      });
      cursorSec += moveDur;
      cursorProgress = targetProgress;
    }

    segments.push({
      type: 'photo',
      startSec: cursorSec,
      endSec: cursorSec + holdSec,
      startProgress: cursorProgress,
      endProgress: cursorProgress,
      photo,
    });
    cursorSec += holdSec;
  }

  // Final move segment from last photo to progress = 1
  if (cursorProgress < 1 || segments.length === 0) {
    const remainingMove = Math.max(0.05, effectiveTotalSec - cursorSec);
    segments.push({
      type: 'move',
      startSec: cursorSec,
      endSec: cursorSec + remainingMove,
      startProgress: cursorProgress,
      endProgress: 1,
    });
    cursorSec += remainingMove;
  }

  return { segments, effectiveTotalSec: cursorSec };
}

function easeOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - x, 3);
}

function easeInCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * x;
}

/**
 * Gentle C1 trapezoidal ease on [0, 1] with ramp-in fraction `a` and ramp-out fraction `b`,
 * so camera translation glides smoothly into and out of photo stops without abrupt braking.
 */
function easeTrapezoid(u: number, a: number, b: number): number {
  const x = Math.max(0, Math.min(1, u));
  if (a <= 0 && b <= 0) return x;
  const v = 1 / (1 - 0.5 * (a + b));
  if (a > 0 && x < a) {
    return (0.5 * v * x * x) / a;
  }
  if (b > 0 && x > 1 - b) {
    const rem = 1 - x;
    return 1 - (0.5 * v * rem * rem) / b;
  }
  return 0.5 * v * a + v * (x - a);
}

/**
 * Evaluate exact 3D camera, trail point, and photo popup animation at `videoTimeSec`.
 * Steady 360° orbital pan runs continuously over total video time so the 3D mountain
 * keeps orbiting smoothly even while photo cards pop up.
 */
export function evaluateTimelineFrame(
  videoTimeSec: number,
  track: TrackData,
  includedPhotos: PhotoItem[],
  config: ReplayConfig
): TimelineFrameState {
  const { segments, effectiveTotalSec } = buildTimelineSegments(includedPhotos, config);
  const clampedTime = Math.max(0, Math.min(effectiveTotalSec, videoTimeSec));

  let matchedIdx = segments.length - 1;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (clampedTime >= seg.startSec && clampedTime <= seg.endSec) {
      matchedIdx = i;
      break;
    }
  }
  const matchedSeg = segments[matchedIdx];

  let trackProgress = 0;
  let activePhoto: ActivePhotoState | null = null;

  if (matchedSeg.type === 'move') {
    const span = Math.max(1e-6, matchedSeg.endSec - matchedSeg.startSec);
    const localT = (clampedTime - matchedSeg.startSec) / span;
    const prevIsPhoto = matchedIdx > 0 && segments[matchedIdx - 1].type === 'photo';
    const nextIsPhoto = matchedIdx < segments.length - 1 && segments[matchedIdx + 1].type === 'photo';
    const rampFrac = Math.min(0.28, 0.45 / span);
    const easedT = easeTrapezoid(localT, prevIsPhoto ? rampFrac : 0, nextIsPhoto ? rampFrac : 0);
    trackProgress =
      matchedSeg.startProgress + (matchedSeg.endProgress - matchedSeg.startProgress) * easedT;
  } else if (matchedSeg.type === 'photo' && matchedSeg.photo) {
    trackProgress = matchedSeg.startProgress;
    const durationSec = Math.max(0.5, matchedSeg.endSec - matchedSeg.startSec);
    const localTimeSec = Math.max(0, Math.min(durationSec, clampedTime - matchedSeg.startSec));

    // Smooth 0.35s enter + hold + 0.35s exit envelope
    const enterDur = Math.min(0.38, durationSec * 0.24);
    const exitDur = Math.min(0.35, durationSec * 0.22);

    let opacity = 1;
    let scale = 1;
    let lift = 0;

    if (localTimeSec < enterDur) {
      const e = easeOutCubic(localTimeSec / enterDur);
      opacity = e;
      scale = 0.84 + 0.16 * e;
      lift = (1 - e) * 28;
    } else if (localTimeSec > durationSec - exitDur) {
      const ex = easeInCubic((localTimeSec - (durationSec - exitDur)) / exitDur);
      opacity = 1 - ex;
      scale = 1 - 0.1 * ex;
      lift = -ex * 16;
    }

    activePhoto = {
      photo: matchedSeg.photo,
      localTimeSec,
      durationSec,
      opacity,
      scale,
      lift,
    };
  }

  const point = sampleTrackAtProgress(track, trackProgress);
  const camCenter = sampleSmoothedCameraCenter(track, trackProgress);

  // Continuous steady orbital camera rotation across the entire video (including photo popups)
  const timeProgress = effectiveTotalSec > 0 ? clampedTime / effectiveTotalSec : 0;
  const bearing = (config.startBearing + timeProgress * 360 * config.orbitTurns) % 360;

  return {
    videoTimeSec: clampedTime,
    totalDurationSec: effectiveTotalSec,
    trackProgress,
    point,
    cameraLon: camCenter.lon,
    cameraLat: camCenter.lat,
    bearing,
    segmentType: matchedSeg.type,
    activePhoto,
  };
}

export function formatTimestamp(ms: number): { dateStr: string; timeStr: string } {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return {
    dateStr: `${y}/${m}/${day}`,
    timeStr: `${hh}:${mm}`,
  };
}

export function formatVideoClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}
