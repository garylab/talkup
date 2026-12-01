'use client';

import { useCallback, useEffect, useState } from 'react';
import { getBlob } from '@/lib/storage';
import type { AddRecordingInput } from './useRecordings';

const LEGACY_RECORDINGS_KEY = 'talkup-recordings';
const LEGACY_ANALYSES_KEY = 'talkup-analyses';
const DONE_KEY = 'talkup-migrated-to-cloud';

interface LegacyRecording {
  id: string;
  topic: string | null;
  type: 'video' | 'audio';
  format: 'mp4' | 'webm';
  duration: number;
  size: number;
  createdAt: string;
}

export interface MigrationState {
  /** Number of legacy recordings left to upload; 0 when there's nothing to do. */
  pending: number;
  uploaded: number;
  failed: number;
  isRunning: boolean;
  run: () => Promise<void>;
}

function readLegacy(): LegacyRecording[] {
  try {
    const raw = window.localStorage.getItem(LEGACY_RECORDINGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LegacyRecording[]) : [];
  } catch {
    return [];
  }
}

/**
 * One-time migration for users who recorded before recordings moved to the
 * server: pushes anything still sitting in localStorage + OPFS up to D1/R2.
 *
 * Deliberately not automatic — it can be a lot of upload on a phone, so the
 * UI offers it as a prompt and calls run() on confirmation. The legacy keys
 * are only cleared once every blob has landed, so a partial run is safe to
 * repeat.
 */
export function useRecordingMigration(
  addRecording: (input: AddRecordingInput) => Promise<unknown>,
  locale: string,
): MigrationState {
  const [pending, setPending] = useState(0);
  const [uploaded, setUploaded] = useState(0);
  const [failed, setFailed] = useState(0);
  const [isRunning, setIsRunning] = useState(false);

  useEffect(() => {
    if (window.localStorage.getItem(DONE_KEY)) return;
    setPending(readLegacy().length);
  }, []);

  const run = useCallback(async () => {
    const legacy = readLegacy();
    if (legacy.length === 0) {
      window.localStorage.setItem(DONE_KEY, '1');
      setPending(0);
      return;
    }

    setIsRunning(true);
    setUploaded(0);
    setFailed(0);

    // Oldest first so the server-side ordering matches the original history.
    const ordered = [...legacy].reverse();
    const migrated = new Set<string>();

    for (const row of ordered) {
      try {
        const blob = await getBlob(row.id);
        if (!blob) {
          // Metadata without a blob is unrecoverable; drop it rather than
          // leaving it to be retried forever.
          migrated.add(row.id);
          continue;
        }
        await addRecording({
          topic: row.topic,
          locale,
          type: row.type,
          format: row.format,
          duration: row.duration,
          blob,
        });
        migrated.add(row.id);
        setUploaded((n) => n + 1);
      } catch (err) {
        console.error('[migration] failed for', row.id, err);
        setFailed((n) => n + 1);
      }
    }

    const remaining = legacy.filter((r) => !migrated.has(r.id));
    if (remaining.length === 0) {
      window.localStorage.removeItem(LEGACY_RECORDINGS_KEY);
      // Analyses are regenerated server-side on demand, so the old cache is
      // just dead weight once the audio is up.
      window.localStorage.removeItem(LEGACY_ANALYSES_KEY);
      window.localStorage.setItem(DONE_KEY, '1');
    } else {
      window.localStorage.setItem(
        LEGACY_RECORDINGS_KEY,
        JSON.stringify(remaining),
      );
    }

    setPending(remaining.length);
    setIsRunning(false);
  }, [addRecording, locale]);

  return { pending, uploaded, failed, isRunning, run };
}
