import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db/client";
import { recording } from "@/lib/db/schema";
import {
  jsonError,
  requireScript,
  requireUserId,
} from "@/lib/api-helpers";
import { listRecordings, toRecordingDto } from "@/lib/recordings";
import type { RecordingFormat, RecordingType } from "@/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/recordings → the signed-in user's recordings, newest first
export async function GET() {
  try {
    const userId = await requireUserId();
    return Response.json(await listRecordings(userId));
  } catch (err) {
    return jsonError(err);
  }
}

/**
 * POST /api/recordings → create the metadata row.
 *
 * Two-step on purpose: the row is created first (cheap, transactional), then
 * the client PUTs the blob to /api/recordings/<id>/media. That way a failed
 * upload leaves a visible row with mediaUrl: null instead of silently losing
 * the take, and we never hold a multi-MB body while writing D1.
 */
export async function POST(req: Request) {
  try {
    const userId = await requireUserId();
    const body = (await req.json().catch(() => ({}))) as {
      topic?: string | null;
      scriptId?: number | null;
      locale?: string;
      type?: RecordingType;
      format?: RecordingFormat;
      duration?: number;
      size?: number;
      mimeType?: string;
    };

    const mediaType: RecordingType = body.type === "video" ? "video" : "audio";
    const format: RecordingFormat = body.format === "mp4" ? "mp4" : "webm";

    // A recording may be a take of one of the user's scripts; verify they own
    // it rather than trusting the id.
    let scriptId: number | null = null;
    if (typeof body.scriptId === "number") {
      await requireScript(body.scriptId, userId);
      scriptId = body.scriptId;
    }

    const db = getDb();
    const [row] = await db
      .insert(recording)
      .values({
        userId,
        scriptId,
        topic: body.topic?.trim() || null,
        locale: body.locale === "zh" ? "zh" : "en",
        mediaType,
        format,
        mimeType: body.mimeType ?? null,
        durationSeconds: Math.max(0, Math.round(body.duration ?? 0)),
        sizeBytes: Math.max(0, Math.round(body.size ?? 0)),
      })
      .returning();

    revalidatePath("/recordings");
    return Response.json(toRecordingDto(row), { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
