import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { recording } from "@/lib/db/schema";
import {
  HttpError,
  jsonError,
  parseId,
  requireRecording,
  requireUserId,
} from "@/lib/api-helpers";
import { MEDIA_PART_BYTES } from "@/lib/upload-size";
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

    const url = new URL(req.url);
    const uploadId = url.searchParams.get("uploadId");
    const bucket = mediaBucket();
    const partNumber = Number(url.searchParams.get("part"));
    const expectedSize = uploadId
      ? Math.min(MEDIA_PART_BYTES, row.sizeBytes - (partNumber - 1) * MEDIA_PART_BYTES)
      : row.sizeBytes;
    const size = Number(req.headers.get("content-length") ?? expectedSize);
    if (!Number.isSafeInteger(size) || size <= 0) {
      throw new HttpError(400, "Missing or invalid media size");
    }
    const stream = new FixedLengthStream(size);
    if (uploadId) {
      if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000 || size !== expectedSize) {
        throw new HttpError(400, "Invalid upload part");
      }
      const upload = bucket.resumeMultipartUpload(key, uploadId);
      const [part] = await Promise.all([
        upload.uploadPart(partNumber, stream.readable), req.body.pipeTo(stream.writable),
      ]);
      return Response.json(part);
    }
    const [object] = await Promise.all([
      bucket.put(key, stream.readable, { httpMetadata: { contentType } }),
      req.body.pipeTo(stream.writable),
    ]);
    return await finishUpload(id, key, object.size, contentType);
  } catch (err) {
    return jsonError(err);
  }
}

async function finishUpload(id: number, key: string, size: number, mimeType: string) {
  await getDb().update(recording)
    .set({ mediaKey: key, sizeBytes: size, mimeType, updatedAt: new Date() })
    .where(eq(recording.id, id));
  revalidatePath("/recordings");
  return Response.json({ ok: true, size });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = parseId((await params).id);
    const userId = await requireUserId();
    const row = await requireRecording(id, userId);
    const key = mediaKey(userId, id, row.format);
    const bucket = mediaBucket();
    const contentType = row.mimeType || mimeFor(row.mediaType, row.format);
    const { action, uploadId, parts } = await req.json() as {
      action: string; uploadId?: string; parts?: R2UploadedPart[];
    };
    if (action === "start") {
      const upload = await bucket.createMultipartUpload(key, { httpMetadata: { contentType } });
      return Response.json({ uploadId: upload.uploadId });
    }
    if (!uploadId) throw new HttpError(400, "Missing upload id");
    const upload = bucket.resumeMultipartUpload(key, uploadId);
    if (action === "abort") {
      await upload.abort();
      return new Response(null, { status: 204 });
    }
    if (action !== "complete" || !Array.isArray(parts) || !parts.length) {
      throw new HttpError(400, "Invalid upload completion");
    }
    if (parts.length !== Math.ceil(row.sizeBytes / MEDIA_PART_BYTES)
        || parts.some((part, index) => part.partNumber !== index + 1)) {
      throw new HttpError(400, "Incomplete upload");
    }
    const object = await upload.complete(parts);
    return await finishUpload(id, key, object.size, contentType);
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
