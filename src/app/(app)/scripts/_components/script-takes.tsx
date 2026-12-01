import Link from "next/link";

interface Take {
  id: string;
  type: "audio" | "video";
  duration: number;
  /** Analysis score 1-10, or null if this take hasn't been analysed. */
  score: number | null;
  createdAt: string;
}

function formatDuration(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = Math.floor(totalSeconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Bridges the two halves of the app: record a take of this script, and see
 * the takes already recorded against it.
 */
export function ScriptTakes({
  scriptId,
  takes,
}: {
  scriptId: number;
  takes: Take[];
}) {
  return (
    <section className="max-w-3xl mx-auto w-full px-4 py-4">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs text-neutral-500">
          录制记录{takes.length > 0 ? `（${takes.length}）` : ""}
        </span>
        <Link
          href={`/practice?scriptId=${scriptId}`}
          className="btn-primary px-3 py-1.5 text-xs"
        >
          练习这篇稿件
        </Link>
      </div>

      {takes.length === 0 ? (
        <p className="text-xs text-neutral-500 py-2">还没有录制过这篇稿件。</p>
      ) : (
        <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {takes.map((take) => (
            <li
              key={take.id}
              className="py-2 flex items-baseline justify-between gap-3 text-sm"
            >
              <Link href="/recordings" className="truncate">
                {take.type === "video" ? "视频" : "音频"} ·{" "}
                {new Date(take.createdAt).toLocaleString()}
              </Link>
              <span className="text-xs text-neutral-500 shrink-0 font-mono">
                {formatDuration(take.duration)}
                {take.score != null && ` · ${take.score}/10`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
