"use client";

import type { Outcome } from "@/workers/import.worker";

/**
 * Keeps the agent's last import on THIS device (the browser's IndexedDB), so
 * leaving the page (to check a chat on Instagram, say) and coming back shows
 * the same dashboard without uploading again. Nothing goes to our server.
 * Cleared by "New import", "Sign out" and "Delete everything".
 */

const DB = "lr-device";
const STORE = "import";
const KEY = "current";

export interface SavedImport {
  outcome: Outcome;
  quietDays: number;
  savedAt: number;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = act(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export async function saveImport(outcome: Outcome, quietDays: number): Promise<void> {
  try {
    await run("readwrite", (s) => s.put({ outcome, quietDays, savedAt: Date.now() } satisfies SavedImport, KEY));
  } catch {
    // Private mode or storage full: the dashboard still works for this visit.
  }
}

export async function loadImport(): Promise<SavedImport | null> {
  try {
    const v = await run<SavedImport | undefined>("readonly", (s) => s.get(KEY));
    return v && v.outcome?.leads ? v : null;
  } catch {
    return null;
  }
}

export async function clearImport(): Promise<void> {
  try {
    await run("readwrite", (s) => s.delete(KEY));
  } catch {
    // nothing saved
  }
}

/** For "Delete everything": removes the whole on-device database. */
export function deleteDeviceDatabase(): void {
  try {
    indexedDB.deleteDatabase(DB);
  } catch {
    // ignore
  }
}
