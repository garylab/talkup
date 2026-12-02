import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { collection, script } from "@/lib/db/schema";
import { getServerSession } from "@/lib/session";
import { scriptTitle } from "@/lib/script-title";
import { PracticeStudio } from "./_components/practice-studio";

export const dynamic = "force-dynamic";
export const metadata = { title: "Record · TalkUp" };

/**
 * /practice?scriptId=<id> — record a take of one of your scripts.
 *
 * Resolved server-side so the studio opens with the script's title already
 * set as the topic and its text on screen, with no client round-trip. The
 * resulting recording is linked back to the script.
 */
export default async function PracticePage({
  searchParams,
}: {
  searchParams: Promise<{ scriptId?: string }>;
}) {
  const { scriptId: raw } = await searchParams;
  if (!raw) redirect("/daily?section=content");
  const session = await getServerSession();
  const userId = Number(session?.user.id);

  let linkedScript: { id: number; title: string; content: string } | null = null;
  const id = Number(raw);
  if (Number.isInteger(id) && id > 0 && Number.isFinite(userId)) {
    const db = getDb();
    const [row] = await db
      .select({ script })
      .from(script)
      .innerJoin(collection, eq(collection.id, script.collectionId))
      .where(and(eq(script.id, id), eq(collection.userId, userId)));
    if (row) {
      linkedScript = {
        id: row.script.id,
        title: scriptTitle(row.script),
        content: row.script.content,
      };
    }
  }

  if (!linkedScript) redirect("/daily?section=content");
  return <PracticeStudio linkedScript={linkedScript} />;
}
