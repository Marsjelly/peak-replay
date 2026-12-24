import type { LandmarkCategory, LandmarkItem, TrackBounds } from '../types/trail';
import { haversineKm } from './gpxParser';

// Ordered by tested speed & CORS reliability; avoids slow/dead mirrors
const OVERPASS_ENDPOINTS = [
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];

interface OverpassElement {
  id: number;
  type: 'node' | 'way' | 'relation';
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

function classifyOsmElement(tags: Record<string, string>): LandmarkCategory {
  if (
    tags.tourism === 'alpine_hut' ||
    tags.tourism === 'wilderness_hut' ||
    tags.building === 'cabin' ||
    tags.amenity === 'shelter'
  ) {
    return 'hut';
  }
  if (tags.natural === 'saddle') {
    return 'saddle';
  }
  if (tags.natural === 'peak') {
    return 'peak';
  }
  return 'waypoint';
}

function resolveLandmarkName(tags: Record<string, string>): string | null {
  return (
    tags['name:zh-Hant'] ||
    tags['name:zh-TW'] ||
    tags['name:zh'] ||
    tags.name ||
    tags['name:ja'] ||
    tags['name:en'] ||
    null
  );
}

export async function fetchOsmMountainLandmarks(
  bounds: TrackBounds,
  existingWaypoints: LandmarkItem[] = []
): Promise<LandmarkItem[]> {
  // Expand bounding box by ~2km around route, but clamp max query span to prevent 504 timeouts on huge tracks
  const padDeg = 0.02;
  const maxHalfSpan = 0.22;

  const latSpan = Math.min(maxHalfSpan, Math.abs(bounds.maxLat - bounds.minLat) / 2 + padDeg);
  const lonSpan = Math.min(maxHalfSpan, Math.abs(bounds.maxLon - bounds.minLon) / 2 + padDeg);

  const south = Math.max(-85, bounds.centerLat - latSpan).toFixed(5);
  const north = Math.min(85, bounds.centerLat + latSpan).toFixed(5);
  const west = Math.max(-180, bounds.centerLon - lonSpan).toFixed(5);
  const east = Math.min(180, bounds.centerLon + lonSpan).toFixed(5);
  const bbox = `${south},${west},${north},${east}`;

  // Exact indexed node queries (avoids regex & slow way geometry scans that trigger HTTP 504)
  const query = `[out:json][timeout:15];(node["natural"="peak"](${bbox});node["tourism"="alpine_hut"](${bbox});node["tourism"="wilderness_hut"](${bbox});node["natural"="saddle"](${bbox}););out;`;

  let data: { elements?: OverpassElement[] } | null = null;
  let lastError: Error | null = null;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 14000);
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      window.clearTimeout(timer);
      if (!resp.ok) {
        throw new Error(`Overpass HTTP ${resp.status}`);
      }
      data = (await resp.json()) as { elements?: OverpassElement[] };
      break;
    } catch (err) {
      window.clearTimeout(timer);
      lastError = err instanceof Error ? err : new Error('Overpass 連線逾時');
    }
  }

  if (!data?.elements) {
    throw lastError || new Error('目前無法連線至 OpenStreetMap 地標伺服器');
  }

  const parsed: LandmarkItem[] = [];
  for (const el of data.elements) {
    const tags = el.tags;
    if (!tags) continue;
    const name = resolveLandmarkName(tags);
    if (!name) continue;

    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    // Deduplicate against GPX waypoints within 180 meters or same name
    const duplicate = existingWaypoints.some(
      (w) =>
        w.name === name ||
        haversineKm(w.lon, w.lat, lon as number, lat as number) < 0.18
    );
    if (duplicate) continue;

    const eleRaw = tags.ele ? Number.parseFloat(tags.ele.replace(/[^\d.-]/g, '')) : Number.NaN;
    const ele = Number.isFinite(eleRaw) ? Math.round(eleRaw) : null;

    parsed.push({
      id: `osm-${el.type}-${el.id}`,
      name,
      category: classifyOsmElement(tags),
      lon: lon as number,
      lat: lat as number,
      ele,
      source: 'osm',
      visible: true,
    });
  }

  // Sort by huts first, then highest elevation peaks
  parsed.sort((a, b) => {
    if (a.category === 'hut' && b.category !== 'hut') return -1;
    if (b.category === 'hut' && a.category !== 'hut') return 1;
    return (b.ele ?? 0) - (a.ele ?? 0);
  });

  // Enable top 14 landmarks by default to keep 3D map clean and readable
  return parsed.slice(0, 30).map((item, idx) => ({
    ...item,
    visible: idx < 14,
  }));
}
