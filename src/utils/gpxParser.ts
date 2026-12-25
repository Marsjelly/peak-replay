import type { TrackData, TrackPoint, LandmarkItem, TrackBounds } from '../types/trail';

const EARTH_RADIUS_KM = 6371;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineKm(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export interface RawGpxPoint {
  lon: number;
  lat: number;
  ele: number;
  timeMs: number | null;
}

export interface ParsedGpxResult {
  track: TrackData;
  waypoints: LandmarkItem[];
}

export function buildTrackFromRawPoints(
  rawPoints: RawGpxPoint[],
  options: { id: string; name: string; fileName: string; isDemo: boolean }
): TrackData {
  if (rawPoints.length < 2) {
    throw new Error('GPX 檔案內的有效軌跡點不足（至少需要 2 個座標點）。');
  }

  // Filter out consecutive duplicate coordinates
  const cleaned: RawGpxPoint[] = [rawPoints[0]];
  for (let i = 1; i < rawPoints.length; i++) {
    const prev = cleaned[cleaned.length - 1];
    const curr = rawPoints[i];
    const dist = haversineKm(prev.lon, prev.lat, curr.lon, curr.lat);
    if (dist > 0.0005 || i === rawPoints.length - 1) {
      cleaned.push(curr);
    }
  }

  // Check if timestamps exist on at least half the points
  const validTimes = cleaned.filter((p) => p.timeMs !== null && Number.isFinite(p.timeMs));
  const hasRealTimestamps = validTimes.length >= Math.max(2, cleaned.length * 0.5);

  // Fill missing timestamps linearly
  const defaultStart = new Date('2026-10-18T05:30:00+08:00').getTime();
  const baseStartTime = hasRealTimestamps
    ? (validTimes[0].timeMs as number)
    : defaultStart;
  const baseEndTime = hasRealTimestamps
    ? (validTimes[validTimes.length - 1].timeMs as number)
    : defaultStart + 6 * 3600 * 1000;

  let cumulativeDist = 0;
  let cumulativeGain = 0;
  let lastEleForGain = cleaned[0].ele;
  let minEle = Infinity;
  let maxEle = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;

  const tempPoints: TrackPoint[] = cleaned.map((pt, idx) => {
    if (idx > 0) {
      const prev = cleaned[idx - 1];
      cumulativeDist += haversineKm(prev.lon, prev.lat, pt.lon, pt.lat);
      const deltaEle = pt.ele - lastEleForGain;
      // Apply a 2.5m hysteresis threshold to filter GPS altitude noise
      if (deltaEle >= 2.5) {
        cumulativeGain += deltaEle;
        lastEleForGain = pt.ele;
      } else if (deltaEle <= -2.5) {
        lastEleForGain = pt.ele;
      }
    }

    if (pt.ele < minEle) minEle = pt.ele;
    if (pt.ele > maxEle) maxEle = pt.ele;
    if (pt.lon < minLon) minLon = pt.lon;
    if (pt.lon > maxLon) maxLon = pt.lon;
    if (pt.lat < minLat) minLat = pt.lat;
    if (pt.lat > maxLat) maxLat = pt.lat;

    const frac = cleaned.length > 1 ? idx / (cleaned.length - 1) : 0;
    const resolvedTime =
      pt.timeMs !== null && Number.isFinite(pt.timeMs)
        ? pt.timeMs
        : Math.round(baseStartTime + frac * Math.max(60000, baseEndTime - baseStartTime));

    return {
      lon: pt.lon,
      lat: pt.lat,
      ele: pt.ele,
      timeMs: resolvedTime,
      distKm: cumulativeDist,
      elevGainM: cumulativeGain,
      progress: 0,
    };
  });

  // Normalize progress strictly by distance so camera velocity is steady and cinematic
  const totalDist = Math.max(0.001, cumulativeDist);
  const normalizedPoints: TrackPoint[] = tempPoints.map((pt, idx) => ({
    ...pt,
    progress:
      cumulativeDist > 0.001
        ? pt.distKm / totalDist
        : idx / Math.max(1, tempPoints.length - 1),
  }));

  // Ensure monotonic timestamps
  for (let i = 1; i < normalizedPoints.length; i++) {
    if (normalizedPoints[i].timeMs < normalizedPoints[i - 1].timeMs) {
      normalizedPoints[i].timeMs = normalizedPoints[i - 1].timeMs;
    }
  }

  // Downsample extremely dense tracks (>1200 points) for snappy 3D rendering while preserving endpoints
  const maxRenderPoints = 1000;
  let finalPoints = normalizedPoints;
  if (normalizedPoints.length > maxRenderPoints) {
    const step = (normalizedPoints.length - 1) / (maxRenderPoints - 1);
    finalPoints = [];
    for (let i = 0; i < maxRenderPoints; i++) {
      finalPoints.push(normalizedPoints[Math.round(i * step)]);
    }
    finalPoints[finalPoints.length - 1] = normalizedPoints[normalizedPoints.length - 1];
  }

  const bounds: TrackBounds = {
    minLon,
    maxLon,
    minLat,
    maxLat,
    centerLon: (minLon + maxLon) / 2,
    centerLat: (minLat + maxLat) / 2,
  };

  return {
    id: options.id,
    name: options.name,
    fileName: options.fileName,
    isDemo: options.isDemo,
    points: finalPoints,
    totalDistKm: cumulativeDist,
    totalElevGainM: Math.round(cumulativeGain),
    minEleM: Math.round(minEle),
    maxEleM: Math.round(maxEle),
    startTimeMs: finalPoints[0].timeMs,
    endTimeMs: finalPoints[finalPoints.length - 1].timeMs,
    hasRealTimestamps,
    bounds,
  };
}

export function parseGpxXml(xmlText: string, fileName: string): ParsedGpxResult {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const parseError = doc.querySelector('parsererror');
  if (parseError) {
    throw new Error('無法解析此 GPX 檔案，請確認檔案格式是否完整。');
  }

  // Extract track name
  const trkNameEl =
    doc.querySelector('trk > name') ||
    doc.querySelector('metadata > name') ||
    doc.querySelector('rte > name');
  const fallbackName = fileName.replace(/\.gpx$/i, '').replace(/[_-]+/g, ' ').trim();
  const trackName = trkNameEl?.textContent?.trim() || fallbackName || '未命名登山路線';

  // Extract track points (<trkpt> preferred, fallback to <rtept>)
  let pointNodes = Array.from(doc.querySelectorAll('trkpt'));
  if (pointNodes.length < 2) {
    pointNodes = Array.from(doc.querySelectorAll('rtept'));
  }

  const rawPoints: RawGpxPoint[] = [];
  let lastValidEle = 0;

  for (const node of pointNodes) {
    const lat = Number.parseFloat(node.getAttribute('lat') || '');
    const lon = Number.parseFloat(node.getAttribute('lon') || '');
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const eleText = node.querySelector('ele')?.textContent?.trim();
    const parsedEle = eleText ? Number.parseFloat(eleText) : Number.NaN;
    const ele = Number.isFinite(parsedEle) ? parsedEle : lastValidEle;
    if (Number.isFinite(parsedEle)) {
      lastValidEle = parsedEle;
    }

    const timeText = node.querySelector('time')?.textContent?.trim();
    const parsedTime = timeText ? Date.parse(timeText) : Number.NaN;
    const timeMs = Number.isFinite(parsedTime) ? parsedTime : null;

    rawPoints.push({ lon, lat, ele, timeMs });
  }

  const track = buildTrackFromRawPoints(rawPoints, {
    id: `gpx-${Date.now()}`,
    name: trackName,
    fileName,
    isDemo: false,
  });

  // Extract GPX waypoints (<wpt>) as landmarks
  const wptNodes = Array.from(doc.querySelectorAll('wpt'));
  const waypoints: LandmarkItem[] = [];
  wptNodes.forEach((node, idx) => {
    const lat = Number.parseFloat(node.getAttribute('lat') || '');
    const lon = Number.parseFloat(node.getAttribute('lon') || '');
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;

    const name = node.querySelector('name')?.textContent?.trim();
    if (!name) return;

    const eleText = node.querySelector('ele')?.textContent?.trim();
    const parsedEle = eleText ? Number.parseFloat(eleText) : Number.NaN;
    const ele = Number.isFinite(parsedEle) ? Math.round(parsedEle) : null;

    const lowerName = name.toLowerCase();
    const isHut =
      lowerName.includes('山莊') ||
      lowerName.includes('山屋') ||
      lowerName.includes('營地') ||
      lowerName.includes('hut') ||
      lowerName.includes('lodge') ||
      lowerName.includes('cabin');
    const isPeak =
      lowerName.includes('山') ||
      lowerName.includes('峰') ||
      lowerName.includes('岳') ||
      lowerName.includes('peak') ||
      lowerName.includes('summit');

    waypoints.push({
      id: `gpx-wpt-${idx}-${Date.now()}`,
      name,
      category: isHut ? 'hut' : isPeak ? 'peak' : 'waypoint',
      lon,
      lat,
      ele,
      source: 'gpx',
      visible: true,
    });
  });

  return { track, waypoints };
}

/** Smoothly sample interpolated TrackPoint at progress in [0, 1] */
export function sampleTrackAtProgress(track: TrackData, progress: number): TrackPoint {
  const pts = track.points;
  if (pts.length === 0) {
    return { lon: 120.957, lat: 23.47, ele: 3000, timeMs: Date.now(), distKm: 0, elevGainM: 0, progress: 0 };
  }
  const p = Math.max(0, Math.min(1, progress));
  if (p <= 0) return pts[0];
  if (p >= 1) return pts[pts.length - 1];

  // Binary search for segment containing p
  let lo = 0;
  let hi = pts.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (pts[mid].progress <= p) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const a = pts[lo];
  const b = pts[hi];
  const span = b.progress - a.progress;
  const t = span > 1e-9 ? (p - a.progress) / span : 0;

  return {
    lon: a.lon + (b.lon - a.lon) * t,
    lat: a.lat + (b.lat - a.lat) * t,
    ele: a.ele + (b.ele - a.ele) * t,
    timeMs: Math.round(a.timeMs + (b.timeMs - a.timeMs) * t),
    distKm: a.distKm + (b.distKm - a.distKm) * t,
    elevGainM: a.elevGainM + (b.elevGainM - a.elevGainM) * t,
    progress: p,
  };
}

/** Find nearest track progress to a given GPS coordinate */
export function findNearestProgressByGps(
  track: TrackData,
  lon: number,
  lat: number
): { progress: number; distanceKm: number; point: TrackPoint } {
  let bestIdx = 0;
  let bestDist = Infinity;

  for (let i = 0; i < track.points.length; i++) {
    const pt = track.points[i];
    const d = haversineKm(lon, lat, pt.lon, pt.lat);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }

  const bestPt = track.points[bestIdx];
  return { progress: bestPt.progress, distanceKm: bestDist, point: bestPt };
}

/** Match timestamp (with optional minute offset) onto the track */
export function findProgressByTimestamp(
  track: TrackData,
  timestampMs: number,
  offsetMinutes = 0
): { progress: number; inRange: boolean; point: TrackPoint } {
  const adjustedMs = timestampMs + offsetMinutes * 60 * 1000;
  const start = track.startTimeMs;
  const end = track.endTimeMs;

  // Allow 15-minute grace window at start/end
  const graceMs = 15 * 60 * 1000;
  const inRange = adjustedMs >= start - graceMs && adjustedMs <= end + graceMs;

  if (adjustedMs <= start) {
    return { progress: 0, inRange, point: track.points[0] };
  }
  if (adjustedMs >= end) {
    const last = track.points[track.points.length - 1];
    return { progress: 1, inRange, point: last };
  }

  let lo = 0;
  let hi = track.points.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (track.points[mid].timeMs <= adjustedMs) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const a = track.points[lo];
  const b = track.points[hi];
  const span = b.timeMs - a.timeMs;
  const t = span > 0 ? (adjustedMs - a.timeMs) / span : 0;
  const progress = a.progress + (b.progress - a.progress) * t;
  return {
    progress,
    inRange,
    point: sampleTrackAtProgress(track, progress),
  };
}

/** Build GeoJSON LineString slice of track up to progress */
export function buildTrackLineSlice(track: TrackData, progress: number): [number, number][] {
  const pts = track.points;
  if (pts.length < 2) return [];
  const clamped = Math.max(0, Math.min(1, progress));
  const coords: [number, number][] = [];

  for (let i = 0; i < pts.length; i++) {
    if (pts[i].progress <= clamped) {
      coords.push([pts[i].lon, pts[i].lat]);
    } else {
      break;
    }
  }

  const head = sampleTrackAtProgress(track, clamped);
  coords.push([head.lon, head.lat]);
  if (coords.length < 2) {
    coords.push([head.lon, head.lat]);
  }
  return coords;
}

/** Compute an ideal initial camera zoom level based on track span */
export function computeIdealZoom(track: TrackData): number {
  const latSpan = Math.abs(track.bounds.maxLat - track.bounds.minLat);
  const lonSpan = Math.abs(track.bounds.maxLon - track.bounds.minLon);
  const span = Math.max(latSpan, lonSpan);

  if (span < 0.015) return 14.5;
  if (span < 0.035) return 13.8;
  if (span < 0.07) return 13.1;
  if (span < 0.14) return 12.4;
  return 11.7;
}

const smoothedCameraCache = new WeakMap<TrackData, Array<{ lon: number; lat: number }>>();

/**
 * Builds a deterministic zero-phase Gaussian-smoothed camera path in normalized progress space.
 * Smooths out GPS jitter, switchbacks, and sharp micro-turns so the camera glides like a
 * stabilized aerial drone while the hiker dot and trail remain 100% faithful to the GPX track.
 */
function getSmoothedCameraSamples(track: TrackData): Array<{ lon: number; lat: number }> {
  const cached = smoothedCameraCache.get(track);
  if (cached) return cached;

  const sampleCount = 1000;
  const raw: Array<{ lon: number; lat: number }> = new Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const p = i / (sampleCount - 1);
    const pt = sampleTrackAtProgress(track, p);
    raw[i] = { lon: pt.lon, lat: pt.lat };
  }

  // Stronger zero-phase Gaussian kernel (sigma = 5.5% of total route progress)
  // removes switchback sway and GPS micro-jitter while keeping the hiker comfortably framed.
  const sigmaIdx = sampleCount * 0.055;
  const radius = Math.max(8, Math.ceil(sigmaIdx * 3));
  const twoSigmaSq = 2 * sigmaIdx * sigmaIdx;

  // Precompute Gaussian weights
  const kernel = new Float64Array(radius * 2 + 1);
  for (let k = -radius; k <= radius; k++) {
    kernel[k + radius] = Math.exp(-(k * k) / twoSigmaSq);
  }

  const smoothed: Array<{ lon: number; lat: number }> = new Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    let sumLon = 0;
    let sumLat = 0;
    let sumW = 0;
    for (let k = -radius; k <= radius; k++) {
      // Clamp indices at start/end so start and finish remain naturally framed without pulling inward
      const idx = Math.max(0, Math.min(sampleCount - 1, i + k));
      const w = kernel[k + radius];
      sumLon += raw[idx].lon * w;
      sumLat += raw[idx].lat * w;
      sumW += w;
    }
    smoothed[i] = {
      lon: sumLon / sumW,
      lat: sumLat / sumW,
    };
  }

  smoothedCameraCache.set(track, smoothed);
  return smoothed;
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/** Sample smoothly damped camera center coordinates at normalized progress in [0, 1] */
export function sampleSmoothedCameraCenter(
  track: TrackData,
  progress: number
): { lon: number; lat: number } {
  const samples = getSmoothedCameraSamples(track);
  const lastIdx = samples.length - 1;
  const p = Math.max(0, Math.min(1, progress));
  const exactIdx = p * lastIdx;
  const i1 = Math.floor(exactIdx);
  const i0 = Math.max(0, i1 - 1);
  const i2 = Math.min(lastIdx, i1 + 1);
  const i3 = Math.min(lastIdx, i1 + 2);
  const t = exactIdx - i1;

  return {
    lon: catmullRom(samples[i0].lon, samples[i1].lon, samples[i2].lon, samples[i3].lon, t),
    lat: catmullRom(samples[i0].lat, samples[i1].lat, samples[i2].lat, samples[i3].lat, t),
  };
}

