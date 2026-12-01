import { api } from './api';
import { getBlob } from './storage';

export const syncModes = ['wifi', 'cellular', 'automatic'] as const;
export type SyncMode = typeof syncModes[number];
const preferenceKey = 'talkup-recording-sync';
const pendingPrefix = 'talkup-pending-media:';

export function syncMode(): SyncMode {
  const value = localStorage.getItem(preferenceKey);
  return value === 'wifi' || value === 'cellular' ? value : 'automatic';
}

export function setSyncMode(value: SyncMode) {
  localStorage.setItem(preferenceKey, value);
  window.dispatchEvent(new Event('recording-sync-change'));
}

export function connection() {
  return (navigator as Navigator & { connection?: EventTarget & { type?: string } }).connection;
}

export function canUpload() {
  return navigator.onLine && (syncMode() === 'automatic' || connection()?.type === syncMode());
}

export function markPending(id: string) {
  localStorage.setItem(pendingPrefix + id, '1');
}

export function clearPending(id: string) {
  localStorage.removeItem(pendingPrefix + id);
}

export async function uploadOnSelectedNetwork(id: string, blob: Blob) {
  const controller = new AbortController();
  const check = () => { if (!canUpload()) controller.abort(); };
  const network = connection();
  const events = ['offline', 'storage', 'recording-sync-change'];
  network?.addEventListener('change', check);
  events.forEach(event => window.addEventListener(event, check));
  try {
    check();
    await api.uploadRecordingMedia(id, blob, controller.signal);
  } finally {
    network?.removeEventListener('change', check);
    events.forEach(event => window.removeEventListener(event, check));
  }
}

let syncing = false;
export async function syncPending() {
  if (syncing || !canUpload()) return;
  const keys = Object.keys(localStorage).filter(key => key.startsWith(pendingPrefix));
  if (!keys.length) return;
  syncing = true;
  try {
    // Only upload recordings owned by the currently signed-in account.
    const recordings = await api.listRecordings();
    for (const key of keys) {
      const id = key.slice(pendingPrefix.length);
      const row = recordings.find(r => r.id === id);
      if (!row || !localStorage.getItem(key)) continue;
      if (!row.mediaUrl) {
        const blob = await getBlob(id);
        if (!canUpload()) break;
        if (!blob?.size) continue;
        await uploadOnSelectedNetwork(id, blob);
      }
      clearPending(id);
      window.dispatchEvent(new Event('recording-synced'));
    }
  } finally {
    syncing = false;
  }
}
