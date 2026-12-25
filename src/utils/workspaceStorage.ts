import type { LandmarkItem, PhotoItem, TrackData } from '../types/trail';
import { loadImageElement } from '../data/demoTrail';

const DB_NAME = 'trailreel3d_workspace_v1';
const DB_VERSION = 1;
const STORE_NAME = 'workspace';
const RECORD_KEY = 'current';

interface StoredPhotoRecord {
  id: string;
  fileName: string;
  caption: string;
  blob: Blob;
  width: number;
  height: number;
  exifTimeMs: number | null;
  exifLon: number | null;
  exifLat: number | null;
  progress: number;
  lon: number;
  lat: number;
  ele: number;
  displayTimeMs: number;
  matchMode: PhotoItem['matchMode'];
  included: boolean;
}

interface StoredWorkspaceRecord {
  track: TrackData;
  photos: StoredPhotoRecord[];
  landmarks: LandmarkItem[];
  savedAt: number;
}

export interface HydratedWorkspace {
  track: TrackData;
  photos: PhotoItem[];
  landmarks: LandmarkItem[];
}

function openWorkspaceDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveWorkspaceToDb(
  track: TrackData,
  photos: PhotoItem[],
  landmarks: LandmarkItem[]
): Promise<void> {
  const db = await openWorkspaceDb();
  if (!db) return;

  const userPhotos: StoredPhotoRecord[] = [];
  for (const p of photos) {
    if (p.id.startsWith('demo-photo-')) continue;
    let blob = p.blob;
    if (!blob && p.url.startsWith('blob:')) {
      try {
        const resp = await fetch(p.url);
        blob = await resp.blob();
      } catch {
        continue;
      }
    }
    if (!blob) continue;

    userPhotos.push({
      id: p.id,
      fileName: p.fileName,
      caption: p.caption,
      blob,
      width: p.width,
      height: p.height,
      exifTimeMs: p.exifTimeMs,
      exifLon: p.exifLon,
      exifLat: p.exifLat,
      progress: p.progress,
      lon: p.lon,
      lat: p.lat,
      ele: p.ele,
      displayTimeMs: p.displayTimeMs,
      matchMode: p.matchMode,
      included: p.included,
    });
  }

  const record: StoredWorkspaceRecord = {
    track,
    photos: userPhotos,
    landmarks,
    savedAt: Date.now(),
  };

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record, RECORD_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function loadWorkspaceFromDb(): Promise<HydratedWorkspace | null> {
  const db = await openWorkspaceDb();
  if (!db) return null;

  const record = await new Promise<StoredWorkspaceRecord | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
      req.onsuccess = () => {
        const val = req.result as StoredWorkspaceRecord | undefined;
        db.close();
        resolve(val && val.track && Array.isArray(val.track.points) ? val : null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });

  if (!record) return null;

  const restoredPhotos: PhotoItem[] = await Promise.all(
    (record.photos || []).map(async (item) => {
      const url = URL.createObjectURL(item.blob);
      let imageEl: HTMLImageElement | null = null;
      try {
        imageEl = await loadImageElement(url);
      } catch {
        imageEl = null;
      }
      return {
        id: item.id,
        fileName: item.fileName,
        caption: item.caption,
        url,
        blob: item.blob,
        imageEl,
        width: imageEl?.naturalWidth || item.width || 1200,
        height: imageEl?.naturalHeight || item.height || 900,
        exifTimeMs: item.exifTimeMs,
        exifLon: item.exifLon,
        exifLat: item.exifLat,
        progress: item.progress,
        lon: item.lon,
        lat: item.lat,
        ele: item.ele,
        displayTimeMs: item.displayTimeMs,
        matchMode: item.matchMode,
        included: item.included,
      } satisfies PhotoItem;
    })
  );

  return {
    track: record.track,
    photos: restoredPhotos.sort((a, b) => a.progress - b.progress),
    landmarks: Array.isArray(record.landmarks) ? record.landmarks : [],
  };
}

export async function clearWorkspaceFromDb(): Promise<void> {
  const db = await openWorkspaceDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(RECORD_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
