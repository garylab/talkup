const MAX_TITLE_LEN = 40;

export function deriveTitle(content: string | null | undefined): string {
  if (!content) return "（空稿件）";
  const trimmed = content.trim();
  if (!trimmed) return "（空稿件）";
  const firstLine = trimmed.split(/\r?\n/)[0];
  if (firstLine.length <= MAX_TITLE_LEN) return firstLine;
  return firstLine.slice(0, MAX_TITLE_LEN) + "…";
}

/**
 * The title to show for a script: the stored/AI-generated one when present,
 * otherwise derived from the first line of its content.
 */
export function scriptTitle(s: {
  title: string | null;
  content: string;
}): string {
  return s.title?.trim() || deriveTitle(s.content);
}
