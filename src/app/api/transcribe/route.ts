import { jsonError, requireUserId } from "@/lib/api-helpers";
import { transcribeAndAnalyze, MAX_TRANSCRIPTION_BYTES, TRANSCRIPTION_SIZE_ERROR } from "@/lib/speech";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/transcribe — multipart { audio, topic?, language? }
 *
 * The stateless path: analyse a blob without persisting anything. Kept from
 * the old worker for one-off analysis of media that isn't a saved recording.
 * Saved recordings should use /api/recordings/[id]/analyze instead, which
 * reads from R2 and stores the result.
 */
export async function POST(req: Request) {
  try {
    await requireUserId();

    const formData = await req.formData();
    const mediaFile = formData.get("audio");
    const topic = (formData.get("topic") as string | null) || null;
    const language = (formData.get("language") as string | null) || "en";

    if (!(mediaFile instanceof File)) {
      return Response.json(
        { error: "Media file is required" },
        { status: 400 },
      );
    }

    if (mediaFile.size > MAX_TRANSCRIPTION_BYTES) {
      return Response.json({ error: TRANSCRIPTION_SIZE_ERROR }, { status: 413 });
    }
    const result = await transcribeAndAnalyze(
      mediaFile,
      topic,
      language,
    );
    return Response.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
