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
import { mediaBucket, mediaKey, mimeFor } from "@/lib/media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PUT /api/recordings/[id]/media — raw blob body, stored in R2.
 *
 * Raw body rather than multipart: the blob is the entire payload, and
 * streaming it straight through avoids buffering a FormData copy.
 */
export async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const id = parseId((await params).id);
    const userId = await requireUserId();
    const row = await requireRecording(id, userId);

    if (!req.body) {
      return Response.json({ error: "Empty body" }, { status: 400 });
    }

    const key = mediaKey(userId, id, row.format);
    const contentType =
      req.headers.get("content-type") ||
      row.mimeType ||
      mimeFor(row.mediaType, row.format);

    const size = Number(req.headers.get("content-length") ?? row.sizeBytes);
    if (!Number.isSafeInteger(size) || size <= 0) {
      return Response.json({ error: "Missing or invalid media size" }, { status: 400 });
    }
    // Next wraps the incoming body, losing the length information R2 needs.
    const stream = new FixedLengthStream(size);
    const [object] = await Promise.all([
      mediaBucket().put(key, stream.readable, { httpMetadata: { contentType } }),
      req.body.pipeTo(stream.writable),
    ]);

    const db = getDb();
    const [updated] = await db
      .update(recording)
      .set({
        mediaKey: key,
        // Trust R2's byte count over the client-reported size.
        sizeBytes: object?.size ?? row.sizeBytes,
        mimeType: contentType,
        updatedAt: new Date(),
      })
      .where(eq(recording.id, id))
      .returning();

    revalidatePath("/recordings");
    return Response.json({ ok: true, size: updated.sizeBytes });
  } catch (err) {
    return jsonError(err);
  }
}

/**
 * GET /api/recordings/[id]/media — streams the blob back.
 *
 * Range requests are honoured because <audio>/<video> seeking depends on them;
 * R2's `range` option does the slicing server-side.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const id = parseId((await params).id);
    const userId = await requireUserId();
    const row = await requireRecording(id, userId);
    if (!row.mediaKey) {
      return Response.json({ error: "Media not uploaded" }, { status: 404 });
    }

    const rangeHeader = req.headers.get("range");
    const range = rangeHeader ? parseRange(rangeHeader) : undefined;
    const object = await mediaBucket().get(row.mediaKey, { range });
    if (!object) {
      return Response.json({ error: "Media not found" }, { status: 404 });
    }

    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set("etag", object.httpEtag);
    headers.set("accept-ranges", "bytes");
    // Private: this URL is per-user and ownership-checked, so no shared cache
    // may ever hold it.
    headers.set("cache-control", "private, max-age=3600");

    // Whenever R2 sliced the object we must answer 206 with a matching
    // Content-Range — returning 200 with a partial body would corrupt playback.
    if (object.range) {
      const { offset, length } = resolveRange(object.range, object.size);
      headers.set(
        "content-range",
        `bytes ${offset}-${offset + length - 1}/${object.size}`,
      );
      headers.set("content-length", String(length));
      return new Response(object.body, { status: 206, headers });
    }

    headers.set("content-length", String(object.size));
    return new Response(object.body, { status: 200, headers });
  } catch (err) {
    return jsonError(err);
  }
}

/** Collapse R2's three range shapes into concrete offset/length byte bounds. */
function resolveRange(
  range: R2Range,
  size: number,
): { offset: number; length: number } {
  if ("suffix" in range) {
    const length = Math.min(range.suffix, size);
    return { offset: size - length, length };
  }
  const offset = range.offset ?? 0;
  return { offset, length: range.length ?? size - offset };
}

/**
 * Minimal `bytes=start-end` parser. Returns undefined for anything it doesn't
 * understand (multi-range, garbage), which makes R2 serve the whole object —
 * a valid, if unoptimised, response to any Range request.
 */
function parseRange(header: string): R2Range | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return undefined;
  const [, startRaw, endRaw] = match;

  // Suffix form (`bytes=-500`): the last N bytes.
  if (startRaw === "") {
    const n = Number(endRaw);
    return Number.isFinite(n) && n > 0 ? { suffix: n } : undefined;
  }

  const offset = Number(startRaw);
  if (!Number.isFinite(offset)) return undefined;
  if (endRaw === "") return { offset };

  const end = Number(endRaw);
  if (!Number.isFinite(end) || end < offset) return { offset };
  return { offset, length: end - offset + 1 };
}
