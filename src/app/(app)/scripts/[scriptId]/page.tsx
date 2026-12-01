import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { collection, recording, script } from "@/lib/db/schema";
import { getServerSession } from "@/lib/session";
import { listSimilarScripts } from "@/lib/similarity";
import { deriveTitle } from "@/lib/script-title";
import { ScriptEditor } from "../_components/script-editor";
import { ScriptTakes } from "../_components/script-takes";

export const dynamic = "force-dynamic";

export default async function ScriptPage({
  params,
}: {
  params: Promise<{ scriptId: string }>;
}) {
  const { scriptId: scriptIdRaw } = await params;
  const scriptId = Number(scriptIdRaw);
  if (!Number.isInteger(scriptId) || scriptId <= 0) notFound();

  const session = await getServerSession();
  if (!session) return null;
  const userId = Number(session.user.id);

  const db = getDb();
  const [[row], similar, collections, takes] = await Promise.all([
    db
      .select({
        id: script.id,
        collectionId: script.collectionId,
        title: script.title,
        content: script.content,
        updatedAt: script.updatedAt,
        embeddingUpdatedAt: script.embeddingUpdatedAt,
      })
      .from(script)
      .innerJoin(collection, eq(collection.id, script.collectionId))
      .where(and(eq(script.id, scriptId), eq(collection.userId, userId))),
    listSimilarScripts(scriptId, userId),
    db
      .select({ id: collection.id, name: collection.name })
      .from(collection)
      .where(eq(collection.userId, userId))
      .orderBy(desc(collection.isDefault), desc(collection.updatedAt)),
    // Takes recorded against this script, newest first.
    db
      .select({
        id: recording.id,
        mediaType: recording.mediaType,
        durationSeconds: recording.durationSeconds,
        analysisStatus: recording.analysisStatus,
        analysisJson: recording.analysisJson,
        createdAt: recording.createdAt,
      })
      .from(recording)
      .where(
        and(eq(recording.scriptId, scriptId), eq(recording.userId, userId)),
      )
      .orderBy(desc(recording.createdAt)),
  ]);
  if (!row) notFound();

  return (
    <div className="flex flex-col">
      <ScriptEditor
        scriptId={row.id}
        initialCollectionId={row.collectionId}
        initialTitle={row.title ?? ""}
        initialContent={row.content}
        embeddingUpdatedAt={row.embeddingUpdatedAt?.toISOString() ?? null}
        collections={collections}
      />

      <ScriptTakes
        scriptId={row.id}
        takes={takes.map((r) => ({
          id: String(r.id),
          type: r.mediaType,
          duration: r.durationSeconds,
          score:
            r.analysisStatus === "complete" ? (r.analysisJson?.score ?? null) : null,
          createdAt: r.createdAt.toISOString(),
        }))}
      />

      {similar.length > 0 && (
        <section className="max-w-3xl mx-auto w-full px-4 py-4">
          <div className="text-xs text-neutral-500 mb-2">
            相似稿件（&gt; 95%）
          </div>
          <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
            {similar.map((s) => (
              <li key={s.id} className="py-2">
                <Link
                  href={`/scripts/${s.id}`}
                  className="text-sm flex items-baseline justify-between gap-3"
                >
                  <span className="truncate">{deriveTitle(s.content)}</span>
                  <span className="text-xs text-neutral-500 shrink-0">
                    {(s.score * 100).toFixed(1)}%
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
