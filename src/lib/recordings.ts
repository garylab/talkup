import "server-only";
import { desc, eq } from "drizzle-orm";
import { getDb } from "./db/client";
import { recording, script } from "./db/schema";
import type { Recording } from "./db/schema";
import type { RecordingDto } from "@/types";

/**
 * D1 row → API shape. Ids go out as strings because the TalkUp UI was built
 * around opaque string recording ids (it used UUIDv7 in localStorage).
 */
export function toRecordingDto(
  row: Recording,
  scriptTitle: string | null = null,
): RecordingDto {
  return {
    id: String(row.id),
    scriptId: row.scriptId,
    scriptTitle,
    topic: row.topic,
    locale: row.locale,
    type: row.mediaType,
    format: row.format,
    duration: row.durationSeconds,
    size: row.sizeBytes,
    // Streamed through our own route so ownership is checked on every read;
    // null until the blob upload lands, which the UI renders as "uploading".
    mediaUrl: row.mediaKey ? `/api/recordings/${row.id}/media` : null,
    analysisStatus: row.analysisStatus,
    analysisError: row.analysisError,
    transcript: row.transcriptJson ?? null,
    analysis: row.analysisJson ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** A user's recordings, newest first, with the linked script's title joined in. */
export async function listRecordings(userId: number): Promise<RecordingDto[]> {
  const db = getDb();
  const rows = await db
    .select({ recording, scriptTitle: script.title })
    .from(recording)
    .leftJoin(script, eq(script.id, recording.scriptId))
    .where(eq(recording.userId, userId))
    .orderBy(desc(recording.createdAt));

  return rows.map((r) => toRecordingDto(r.recording, r.scriptTitle ?? null));
}
