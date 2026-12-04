import { StickerItem } from "../types/studio";

const DB_NAME = "atelier_frame_studio_v3";
const DB_VERSION = 2;
const PACK_STORE_NAME = "sticker_packs";
const DEFAULT_PACK_ID = "default_sticker_pack";

export interface PersistedStickerPackRecord {
  id: string;
  packName: string;
  publisher: string;
  stickers: StickerItem[];
  updatedAt: number;
}

function openStickerDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB tidak tersedia pada peramban ini."));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = req.result;
      if (!db.objectStoreNames.contains("video_projects")) {
        db.createObjectStore("video_projects", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(PACK_STORE_NAME)) {
        db.createObjectStore(PACK_STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Gagal membuka database stiker."));
  });
}

function cloneStickerItem(item: StickerItem): StickerItem {
  return {
    id: item.id,
    name: item.name,
    previewDataUrl: item.previewDataUrl,
    blob: item.blob,
    sizeBytes: item.sizeBytes,
    isAnimated: Boolean(item.isAnimated),
    companionVideoUrl: item.companionVideoUrl,
    companionVideoBlob: item.companionVideoBlob,
    companionVideoName: item.companionVideoName,
    companionVideoBytes: item.companionVideoBytes,
  };
}

export async function loadPersistedStickerPack(): Promise<{
  packName: string;
  publisher: string;
  stickers: StickerItem[];
}> {
  try {
    const db = await openStickerDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(PACK_STORE_NAME, "readonly");
      const store = tx.objectStore(PACK_STORE_NAME);
      const req = store.get(DEFAULT_PACK_ID);
      req.onsuccess = () => {
        const record = req.result as PersistedStickerPackRecord | undefined;
        if (!record || !Array.isArray(record.stickers)) {
          resolve({
            packName: "Atelier Frame Stickers",
            publisher: "Atelier Frame",
            stickers: [],
          });
          return;
        }

        const validStickers: StickerItem[] = record.stickers
          .filter((s) => s && s.id && s.blob)
          .map((s) => {
            let preview = s.previewDataUrl;
            if (!preview && s.blob) {
              preview = URL.createObjectURL(s.blob);
            }
            return {
              ...s,
              previewDataUrl: preview,
            };
          });

        resolve({
          packName: record.packName || "Atelier Frame Stickers",
          publisher: record.publisher || "Atelier Frame",
          stickers: validStickers,
        });
      };
      req.onerror = () => {
        resolve({
          packName: "Atelier Frame Stickers",
          publisher: "Atelier Frame",
          stickers: [],
        });
      };
    });
  } catch {
    return {
      packName: "Atelier Frame Stickers",
      publisher: "Atelier Frame",
      stickers: [],
    };
  }
}

export async function savePersistedStickerPack(params: {
  packName: string;
  publisher?: string;
  stickers: StickerItem[];
}): Promise<void> {
  const db = await openStickerDb();
  const record: PersistedStickerPackRecord = {
    id: DEFAULT_PACK_ID,
    packName: params.packName.trim() || "Atelier Frame Stickers",
    publisher: (params.publisher || "Atelier Frame").trim() || "Atelier Frame",
    stickers: params.stickers.map(cloneStickerItem),
    updatedAt: Date.now(),
  };

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PACK_STORE_NAME, "readwrite");
    const store = tx.objectStore(PACK_STORE_NAME);
    const req = store.put(record);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error || new Error("Gagal menyimpan paket stiker ke database."));
  });
}

export async function addStickerToPersistedPack(
  newSticker: StickerItem,
  packName?: string
): Promise<StickerItem[]> {
  const existing = await loadPersistedStickerPack();
  const updated = [...existing.stickers.filter((s) => s.id !== newSticker.id), cloneStickerItem(newSticker)];
  await savePersistedStickerPack({
    packName: packName || existing.packName,
    publisher: existing.publisher,
    stickers: updated,
  });
  return updated;
}

export async function removeStickerFromPersistedPack(stickerId: string): Promise<StickerItem[]> {
  const existing = await loadPersistedStickerPack();
  const updated = existing.stickers.filter((s) => s.id !== stickerId);
  await savePersistedStickerPack({
    packName: existing.packName,
    publisher: existing.publisher,
    stickers: updated,
  });
  return updated;
}

export async function clearPersistedStickerPack(): Promise<void> {
  try {
    const db = await openStickerDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PACK_STORE_NAME, "readwrite");
      const store = tx.objectStore(PACK_STORE_NAME);
      const req = store.delete(DEFAULT_PACK_ID);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // ignore
  }
}
