import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { recording } from "@/lib/db/schema";
import {
  jsonError,
  parseId,
  requireRecording,
  requireScript,
  requireUserId,
} from "@/lib/api-helpers";
import { toRecordingDto } from "@/lib/recordings";
import { mediaBucket } from "@/lib/media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const id = parseId((await params).id);
    const userId = await requireUserId();
    return Response.json(toRecordingDto(await requireRecording(id, userId)));
  } catch (err) {
    return jsonError(err);
  }
}

// PATCH /api/recordings/[id]  body: { topic?, scriptId? }
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const id = parseId((await params).id);
    const userId = await requireUserId();
    await requireRecording(id, userId);
    const body = (await req.json().catch(() => ({}))) as {
      topic?: string | null;
      scriptId?: number | null;
    };

    const patch: Partial<typeof recording.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (body.topic !== undefined) patch.topic = body.topic?.trim() || null;
    if (body.scriptId !== undefined) {
      if (body.scriptId === null) {
        patch.scriptId = null;
      } else {
        await requireScript(body.scriptId, userId);
        patch.scriptId = body.scriptId;
      }
    }

    const db = getDb();
    const [row] = await db
      .update(recording)
      .set(patch)
      .where(eq(recording.id, id))
      .returning();

    revalidatePath("/recordings");
    return Response.json(toRecordingDto(row));
  } catch (err) {
    return jsonError(err);
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const id = parseId((await params).id);
    const userId = await requireUserId();
    const row = await requireRecording(id, userId);

    // Drop the blob first: a leftover R2 object with no row is invisible
    // garbage that nothing will ever clean up, whereas a row whose delete
    // fails after the blob is gone just gets retried by the user.
    if (row.mediaKey) {
      await mediaBucket().delete(row.mediaKey);
    }

    const db = getDb();
    await db.delete(recording).where(eq(recording.id, id));

    revalidatePath("/recordings");
    return new Response(null, { status: 204 });
  } catch (err) {
    return jsonError(err);
  }
}
