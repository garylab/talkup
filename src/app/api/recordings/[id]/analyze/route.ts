import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { recording } from "@/lib/db/schema";
import {
  jsonError,
  parseId,
  requireRecording,
  requireUserId,
} from "@/lib/api-helpers";
import { mediaBucket } from "@/lib/media";
import { toRecordingDto } from "@/lib/recordings";
import { transcribeAndAnalyze } from "@/lib/speech";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/recordings/[id]/analyze
 *
 * Reads the blob back out of R2 and runs transcription + coaching feedback,
 * persisting both onto the row. Running it server-side from R2 (rather than
 * re-uploading from the browser, as the old static app did) means re-analysing
 * is free and the result survives across devices.
 *
 * Synchronous: the client awaits the finished analysis. Whisper on a few
 * minutes of audio is comfortably inside a Worker request, and a background
 * job would need somewhere to report failure to.
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const id = parseId((await params).id);
    const userId = await requireUserId();
    const row = await requireRecording(id, userId);

    if (!row.mediaKey) {
      return Response.json(
        { error: "Recording has no uploaded media to analyze" },
        { status: 409 },
      );
    }

    const db = getDb();
    await db
      .update(recording)
      .set({
        analysisStatus: "transcribing",
        analysisError: null,
        updatedAt: new Date(),
      })
      .where(eq(recording.id, id));

    try {
      const object = await mediaBucket().get(row.mediaKey);
      if (!object) throw new Error("Media object missing from storage");

      const { transcript, analysis } = await transcribeAndAnalyze(
        await object.arrayBuffer(),
        row.topic,
        row.locale,
      );

      const [updated] = await db
        .update(recording)
        .set({
          analysisStatus: "complete",
          analysisError: null,
          transcriptJson: transcript,
          analysisJson: analysis,
          // Whisper's measured duration beats the client's timer.
          durationSeconds: Math.round(transcript.duration) || row.durationSeconds,
          updatedAt: new Date(),
        })
        .where(eq(recording.id, id))
        .returning();

      revalidatePath("/recordings");
      return Response.json(toRecordingDto(updated));
    } catch (err) {
      // Record the failure on the row so the UI can show it and offer a retry
      // instead of leaving the status stuck on "transcribing".
      const message = err instanceof Error ? err.message : "Analysis failed";
      await db
        .update(recording)
        .set({
          analysisStatus: "error",
          analysisError: message,
          updatedAt: new Date(),
        })
        .where(eq(recording.id, id));
      revalidatePath("/recordings");
      return Response.json({ error: message }, { status: 500 });
    }
  } catch (err) {
    return jsonError(err);
  }
}
