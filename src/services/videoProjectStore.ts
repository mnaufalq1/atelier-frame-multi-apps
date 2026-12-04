import { VideoProjectState } from "../types/studio";

const DB_NAME = "atelier_frame_studio_v3";
const DB_VERSION = 1;
const STORE_NAME = "video_projects";

function openProjectsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB tidak tersedia pada peramban ini."));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Gagal membuka penyimpanan proyek."));
  });
}

export interface VideoProjectSummary {
  id: string;
  projectName: string;
  coverDataUrl: string | null;
  clipCount: number;
  totalDurationSec: number;
  updatedAt: number;
}

export function getClipEffectiveDuration(clip: {
  startTime: number;
  endTime: number;
  speed: number;
}): number {
  const raw = Math.max(0.2, clip.endTime - clip.startTime);
  const spd = Math.max(0.25, clip.speed || 1);
  return raw / spd;
}

export function getProjectTotalDuration(project: VideoProjectState): number {
  return project.clips.reduce((acc, clip) => acc + getClipEffectiveDuration(clip), 0);
}

export async function listSavedVideoProjects(): Promise<VideoProjectState[]> {
  try {
    const db = await openProjectsDb();
    return await new Promise<VideoProjectState[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? (req.result as VideoProjectState[]) : [];
        list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        resolve(list);
      };
      req.onerror = () => reject(req.error || new Error("Gagal membaca proyek tersimpan."));
    });
  } catch {
    return [];
  }
}

export async function saveVideoProjectDraft(project: VideoProjectState): Promise<void> {
  const db = await openProjectsDb();
  const payload: VideoProjectState = {
    ...project,
    updatedAt: Date.now(),
    clips: project.clips.map((c) => ({ ...c })),
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(payload);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error || new Error("Gagal menyimpan draf proyek."));
  });
}

export async function deleteVideoProjectDraft(id: string): Promise<void> {
  try {
    const db = await openProjectsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(id);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // ignore storage errors
  }
}
