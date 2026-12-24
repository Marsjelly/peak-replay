import type { LandmarkItem, PhotoItem, TrackData } from '../types/trail';
import { buildTrackFromRawPoints, sampleTrackAtProgress, type RawGpxPoint } from '../utils/gpxParser';

// Real-world waypoints along the Yushan Main Peak trail (塔塔加鞍部 -> 排雲山莊 -> 玉山主峰)
const YUSHAN_KEYFRAMES: Array<{ lon: number; lat: number; ele: number; minOffset: number }> = [
  { lon: 120.8926, lat: 23.4744, ele: 2610, minOffset: 0 }, // 塔塔加鞍部登山口
  { lon: 120.8982, lat: 23.4728, ele: 2715, minOffset: 24 },
  { lon: 120.9038, lat: 23.4706, ele: 2838, minOffset: 52 }, // 孟祿亭
  { lon: 120.9102, lat: 23.4701, ele: 2910, minOffset: 80 }, // 前峰登山口
  { lon: 120.9181, lat: 23.4694, ele: 3020, minOffset: 112 },
  { lon: 120.9255, lat: 23.4682, ele: 3096, minOffset: 145 }, // 西峰下觀景台
  { lon: 120.9318, lat: 23.4669, ele: 3173, minOffset: 178 }, // 大峭壁
  { lon: 120.9378, lat: 23.4658, ele: 3290, minOffset: 210 },
  { lon: 120.9436, lat: 23.4654, ele: 3402, minOffset: 245 }, // 排雲山莊
  { lon: 120.9478, lat: 23.4662, ele: 3550, minOffset: 285 },
  { lon: 120.9508, lat: 23.4673, ele: 3685, minOffset: 318 }, // 主南岔路
  { lon: 120.9537, lat: 23.4695, ele: 3845, minOffset: 352 }, // 風口
  { lon: 120.9573, lat: 23.4700, ele: 3952, minOffset: 382 }, // 玉山主峰
];

function createSmoothYushanRawPoints(): RawGpxPoint[] {
  const startMs = new Date('2026-10-18T05:15:00+08:00').getTime();
  const points: RawGpxPoint[] = [];
  const subSteps = 14;

  for (let i = 0; i < YUSHAN_KEYFRAMES.length - 1; i++) {
    const a = YUSHAN_KEYFRAMES[i];
    const b = YUSHAN_KEYFRAMES[i + 1];
    const prev = YUSHAN_KEYFRAMES[Math.max(0, i - 1)];
    const next = YUSHAN_KEYFRAMES[Math.min(YUSHAN_KEYFRAMES.length - 1, i + 2)];

    for (let s = 0; s < subSteps; s++) {
      const t = s / subSteps;
      const t2 = t * t;
      const t3 = t2 * t;

      // Catmull-Rom spline for realistic mountain trail curves
      const catmull = (p0: number, p1: number, p2: number, p3: number) =>
        0.5 *
        (2 * p1 +
          (-p0 + p2) * t +
          (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
          (-p0 + 3 * p1 - 3 * p2 + p3) * t3);

      const lon = catmull(prev.lon, a.lon, b.lon, next.lon);
      const lat = catmull(prev.lat, a.lat, b.lat, next.lat);
      const ele = a.ele + (b.ele - a.ele) * t;
      const minOffset = a.minOffset + (b.minOffset - a.minOffset) * t;

      points.push({
        lon,
        lat,
        ele,
        timeMs: startMs + Math.round(minOffset * 60 * 1000),
      });
    }
  }

  const last = YUSHAN_KEYFRAMES[YUSHAN_KEYFRAMES.length - 1];
  points.push({
    lon: last.lon,
    lat: last.lat,
    ele: last.ele,
    timeMs: startMs + last.minOffset * 60 * 1000,
  });

  return points;
}

export function createDemoTrack(): TrackData {
  return buildTrackFromRawPoints(createSmoothYushanRawPoints(), {
    id: 'demo-yushan',
    name: '玉山主峰單攻',
    fileName: 'demo_yushan_main_peak.gpx',
    isDemo: true,
  });
}

export const DEMO_LANDMARKS: LandmarkItem[] = [
  {
    id: 'demo-lm-main',
    name: '玉山主峰',
    category: 'peak',
    lon: 120.9573,
    lat: 23.4700,
    ele: 3952,
    source: 'demo',
    visible: true,
  },
  {
    id: 'demo-lm-paiyun',
    name: '排雲山莊',
    category: 'hut',
    lon: 120.9436,
    lat: 23.4654,
    ele: 3402,
    source: 'demo',
    visible: true,
  },
  {
    id: 'demo-lm-west',
    name: '玉山西峰',
    category: 'peak',
    lon: 120.9225,
    lat: 23.4622,
    ele: 3518,
    source: 'demo',
    visible: true,
  },
  {
    id: 'demo-lm-north',
    name: '玉山北峰',
    category: 'peak',
    lon: 120.9596,
    lat: 23.4876,
    ele: 3858,
    source: 'demo',
    visible: true,
  },
  {
    id: 'demo-lm-east',
    name: '玉山東峰',
    category: 'peak',
    lon: 120.9693,
    lat: 23.4705,
    ele: 3869,
    source: 'demo',
    visible: true,
  },
  {
    id: 'demo-lm-front',
    name: '玉山前峰',
    category: 'peak',
    lon: 120.9125,
    lat: 23.4762,
    ele: 3239,
    source: 'demo',
    visible: true,
  },
  {
    id: 'demo-lm-tatajia',
    name: '塔塔加鞍部',
    category: 'saddle',
    lon: 120.8926,
    lat: 23.4744,
    ele: 2610,
    source: 'demo',
    visible: true,
  },
];

export const DEMO_PHOTO_SPECS = [
  {
    id: 'demo-photo-1',
    fileName: '01_晨霧森林步道.jpg',
    caption: '孟祿亭前晨光森林',
    url: './src/assets/images/demo_yushan_trailhead_1798128533574.jpg',
    progress: 0.22,
  },
  {
    id: 'demo-photo-2',
    fileName: '02_排雲山莊雲海.jpg',
    caption: '排雲山莊展望雲海',
    url: './src/assets/images/demo_paiyun_lodge_1798128536432.jpg',
    progress: 0.68,
  },
  {
    id: 'demo-photo-3',
    fileName: '03_玉山主峰登頂.jpg',
    caption: '玉山主峰 3952m 登頂',
    url: './src/assets/images/demo_yushan_summit_1798128537266.jpg',
    progress: 0.96,
  },
];

export function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`無法載入圖片: ${url}`));
    img.src = url;
  });
}

export async function createDemoPhotos(track: TrackData): Promise<PhotoItem[]> {
  const results: PhotoItem[] = [];
  for (const spec of DEMO_PHOTO_SPECS) {
    const pt = sampleTrackAtProgress(track, spec.progress);
    let img: HTMLImageElement | null = null;
    try {
      img = await loadImageElement(spec.url);
    } catch {
      img = null;
    }

    results.push({
      id: spec.id,
      fileName: spec.fileName,
      caption: spec.caption,
      url: spec.url,
      imageEl: img,
      width: img?.naturalWidth || 1200,
      height: img?.naturalHeight || 900,
      exifTimeMs: pt.timeMs,
      exifLon: pt.lon,
      exifLat: pt.lat,
      progress: spec.progress,
      lon: pt.lon,
      lat: pt.lat,
      ele: Math.round(pt.ele),
      displayTimeMs: pt.timeMs,
      matchMode: 'exif-time',
      included: true,
    });
  }
  return results;
}
