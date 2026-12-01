'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, type CreateRecordingInput } from '@/lib/api';
import { deleteBlob, saveBlob } from '@/lib/storage';
import type { RecordingDto, RecordingFormat, RecordingType } from '@/types';

export interface AddRecordingInput {
  topic: string | null;
  scriptId?: number | null;
  locale: string;
  type: RecordingType;
  format: RecordingFormat;
  duration: number;
  blob: Blob;
}

interface UseRecordingsReturn {
  recordings: RecordingDto[];
  isHydrated: boolean;
  error: string | null;
  /** Ids whose blob is still being pushed to R2. */
  uploadingIds: string[];
  refresh: () => Promise<void>;
  addRecording: (input: AddRecordingInput) => Promise<RecordingDto>;
  removeRecording: (id: string) => Promise<void>;
  clearAllRecordings: () => Promise<void>;
  analyzeRecording: (id: string) => Promise<RecordingDto>;
  linkToScript: (id: string, scriptId: number | null) => Promise<void>;
}

/**
 * Recordings live in D1 (metadata) + R2 (blobs), so they follow the user
 * across devices. The blob is *also* written to local OPFS/IndexedDB on the
 * device that recorded it, purely as a cache: playback right after recording
 * is then instant and works offline, with the R2 stream as the fallback
 * everywhere else (see useRecordingUrl).
 */
export function useRecordings(
  { autoLoad = true }: { autoLoad?: boolean } = {},
): UseRecordingsReturn {
  const [recordings, setRecordings] = useState<RecordingDto[]>([]);
  const [isHydrated, setIsHydrated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploadingIds, setUploadingIds] = useState<string[]>([]);

  const refresh = useCallback(async () => {
    try {
      setRecordings(await api.listRecordings());
      setError(null);
    } catch (err) {
      console.error('[useRecordings] load failed:', err);
      setError(err instanceof Error ? err.message : 'Failed to load recordings');
    } finally {
      setIsHydrated(true);
    }
  }, []);

  useEffect(() => {
    // The practice page only needs addRecording, so it opts out of the list
    // fetch rather than paying for a request it never renders.
    if (!autoLoad) {
      setIsHydrated(true);
      return;
    }
    void refresh();
  }, [autoLoad, refresh]);

  const addRecording = useCallback(
    async (input: AddRecordingInput): Promise<RecordingDto> => {
      const payload: CreateRecordingInput = {
        topic: input.topic,
        scriptId: input.scriptId ?? null,
        locale: input.locale,
        type: input.type,
        format: input.format,
        duration: input.duration,
        size: input.blob.size,
        mimeType: input.blob.type || undefined,
      };

      // Create the row first so the take is never lost to a failed upload.
      const created = await api.createRecording(payload);
      setRecordings((prev) => [created, ...prev]);
      setUploadingIds((prev) => [...prev, created.id]);

      // Local cache write is best-effort — a full disk must not block the
      // upload that is the actual source of truth.
      try {
        await saveBlob(created.id, input.blob);
      } catch (err) {
        console.warn('[useRecordings] local blob cache failed:', err);
      }

      try {
        await api.uploadRecordingMedia(created.id, input.blob);
        if (!autoLoad) return created;
        // Re-read so mediaUrl/size reflect what actually landed in R2.
        const fresh = await api.listRecordings();
        setRecordings(fresh);
        return fresh.find((r) => r.id === created.id) ?? created;
      } catch (err) {
        console.error('[useRecordings] upload failed:', err);
        setError(
          err instanceof Error ? err.message : 'Failed to upload recording',
        );
        // The row stays, with mediaUrl null, so the UI can offer a retry.
        return created;
      } finally {
        setUploadingIds((prev) => prev.filter((x) => x !== created.id));
      }
    },
    [autoLoad],
  );

  const removeRecording = useCallback(async (id: string) => {
    await api.deleteRecording(id);
    await deleteBlob(id).catch(() => {});
    setRecordings((prev) => prev.filter((r) => r.id !== id));
  }, []);

  const clearAllRecordings = useCallback(async () => {
    const ids = recordings.map((r) => r.id);
    const results = await Promise.allSettled(
      ids.map((id) => api.deleteRecording(id)),
    );
    await Promise.all(ids.map((id) => deleteBlob(id).catch(() => {})));

    const failed = ids.filter((_, i) => results[i].status === 'rejected');
    if (failed.length > 0) {
      setError(`Failed to delete ${failed.length} recording(s)`);
    }
    // Re-read rather than assuming an empty list: partial failures must stay
    // visible instead of vanishing from the UI while still existing server-side.
    await refresh();
  }, [recordings, refresh]);

  const analyzeRecording = useCallback(async (id: string) => {
    const updated = await api.analyzeRecording(id);
    setRecordings((prev) => prev.map((r) => (r.id === id ? updated : r)));
    return updated;
  }, []);

  const linkToScript = useCallback(
    async (id: string, scriptId: number | null) => {
      const updated = await api.updateRecording(id, { scriptId });
      setRecordings((prev) => prev.map((r) => (r.id === id ? updated : r)));
    },
    [],
  );

  return {
    recordings,
    isHydrated,
    error,
    uploadingIds,
    refresh,
    addRecording,
    removeRecording,
    clearAllRecordings,
    analyzeRecording,
    linkToScript,
  };
}
