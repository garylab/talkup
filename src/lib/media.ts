import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { RecordingFormat, RecordingType } from "@/types";

/** The R2 bucket holding recording blobs. */
export function mediaBucket(): R2Bucket {
  const { env } = getCloudflareContext();
  const bucket = (env as unknown as { MEDIA?: R2Bucket }).MEDIA;
  if (!bucket) throw new Error("MEDIA R2 bucket not bound");
  return bucket;
}

/**
 * Key layout: `recordings/<userId>/<recordingId>.<ext>`. The userId prefix
 * keeps one user's objects listable/deletable in isolation, and every read
 * path still re-checks ownership in D1 — the prefix is organisation, not
 * authorisation.
 */
export function mediaKey(
  userId: number,
  recordingId: number,
  format: RecordingFormat,
): string {
  return `recordings/${userId}/${recordingId}.${format}`;
}

export function mimeFor(type: RecordingType, format: RecordingFormat): string {
  return `${type === "video" ? "video" : "audio"}/${format}`;
}
