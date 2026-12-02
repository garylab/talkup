import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";

// === Embeddings: bge-m3 (multilingual, strong Chinese), 1024-dim ===
// Embeddings keep running on Workers AI — only chat moved to OpenAI.
export const EMBED_DIM = 1024;
export const EMBED_MODEL = "@cf/baai/bge-m3" as const;

// === Chat: OpenAI ===
// Override via OPENAI_CHAT_MODEL / OPENAI_TITLE_MODEL secrets without redeploy.
const DEFAULT_CHAT_MODEL = "gpt-6.2-astra";

const OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions";

type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export function openaiKey(): string {
  const { env } = getCloudflareContext();
  const key = (env as unknown as { OPENAI_API_KEY?: string }).OPENAI_API_KEY;
  if (!key) throw new Error("OPENAI_API_KEY not configured");
  return key;
}

function chatModel(): string {
  const { env } = getCloudflareContext();
  return (env as unknown as { OPENAI_CHAT_MODEL?: string }).OPENAI_CHAT_MODEL || DEFAULT_CHAT_MODEL;
}

function titleModel(): string {
  const { env } = getCloudflareContext();
  return (env as unknown as { OPENAI_TITLE_MODEL?: string }).OPENAI_TITLE_MODEL || chatModel();
}

export async function openaiChat(opts: {
  model?: string;
  messages: ChatMessage[];
  response_format?: { type: "json_object" };
  max_completion_tokens?: number;
}): Promise<string> {
  const model = opts.model ?? chatModel();
  const res = await fetch(OPENAI_CHAT_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${openaiKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      ...opts,
      model,
      ...(model === DEFAULT_CHAT_MODEL ? { reasoning_effort: "low" } : {}),
      stream: false,
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`OpenAI ${res.status}: ${body.slice(0, 500)}`);
  }
  const json = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  return json.choices?.[0]?.message?.content ?? "";
}

export async function embedText(text: string): Promise<number[]> {
  const { env } = getCloudflareContext();
  const result = (await env.AI.run(EMBED_MODEL, { text: [text] })) as {
    shape: number[];
    data: number[][];
  };
  if (!result.data?.[0]) throw new Error("embedding response missing data[0]");
  return result.data[0];
}

/**
 * Collapse any run of 2+ newlines into a single newline and trim ends.
 * Talking-head scripts read as one tight block — blank lines between
 * paragraphs are visual noise the user doesn't want.
 */
function tightenWhitespace(s: string): string {
  return s.replace(/\n[ \t]*\n+/g, "\n").trim();
}

/**
 * One-shot chat completion via OpenAI. Returns the full assistant message,
 * with blank lines between paragraphs collapsed.
 */
export async function chatCompletion(opts: {
  system: string;
  user: string;
}): Promise<string> {
  const raw = await openaiChat({
    model: chatModel(),
    messages: [
      { role: "system", content: opts.system },
      { role: "user", content: opts.user },
    ],
    max_completion_tokens: 2048,
  });
  return tightenWhitespace(raw);
}

const TITLE_PROMPT = `你是给视频稿件起标题的助手。读完用户给的稿件内容，给一个最多 10 个中文字的标题，要求：
- 直接概括内容，不要营销词、不要悬念、不要标点符号
- 不要带书名号、引号、冒号、emoji
- 最多 10 个中文字，超过就不合格
- 只返回标题本身，不要任何其他文字、说明、Markdown`;

/**
 * Given samples from the user's existing scripts, ask the model to infer
 * topic + style and propose 7 fresh **titles** (口播主题) — no bodies.
 * The user picks which titles to add to the library and writes content later.
 */
export async function inspireTitles(opts: {
  samples: { title: string; content: string }[];
  collectionName?: string | null;
  count?: number;
}): Promise<string[]> {
  const count = opts.count ?? 7;
  const sampleBlock = opts.samples
    .map((s, i) => {
      const t = s.title.trim() || "(无标题)";
      const c = s.content.trim().slice(0, 400);
      return `[样本 ${i + 1}] 标题：${t}\n内容片段：${c}`;
    })
    .join("\n\n");
  const ctx = opts.collectionName
    ? `当前稿件集名："${opts.collectionName}"。`
    : "";

  const system = `帮这位作者想 ${count} 个下次可以对着镜头聊的话题。读样稿时，留意作者关心什么、平常怎么称呼这些事，以及哪些细节值得再聊。选新的切入点，用作者可能亲口说出来的一句话做标题。没给样稿时，从听众熟悉的生活经验里选。
每条都让人一下听懂具体要聊什么，开口就能接着往下讲。比如“通勤时间管理”可以落到“早出门五分钟，路上能轻松多少？”；写职场沟通，也可以只聊“那条消息要不要再催一次”。示例只说明口气，请另想题目。
几条之间换换关注的事：可以是一个小发现、一个拿不准的选择，或一件没说清楚的事。顺口的长短和句式都行。别替作者虚构履历或数字，别为了吸引点击故意卖关子，也别把每条都写成同一种提问。
每个标题最多 22 个字，意思说完整。只输出 ${count} 行标题，每行一个，不加序号、引号或说明。`;

  const user = `${ctx}已有稿件样本如下，请据此生成 ${count} 个全新的口播主题标题：\n\n${sampleBlock}`;

  const raw = (
    await openaiChat({
      model: chatModel(),
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      max_completion_tokens: 2500,
    })
  ).trim();

  const titles: string[] = [];
  for (const line of raw.split("\n")) {
    let t = line.trim();
    if (!t) continue;
    // Strip leading "1. ", "1) ", "1、", "- ", "* " etc.
    t = t.replace(/^\s*(?:\d+[.\)、]|[-*•])\s*/, "").trim();
    // Strip surrounding quotes/brackets/punctuation (keep trailing ? which we
    // explicitly allow for interrogative titles).
    t = t.replace(/^[\s"'`《「『（(【\[]+|[\s"'`》」』）)】\]。．.！!]+$/g, "");
    if (!t) continue;
    const chars = Array.from(t);
    if (chars.length > 22) t = chars.slice(0, 22).join("");
    titles.push(t);
    if (titles.length >= count) break;
  }
  return titles;
}

export async function generateTitle(content: string): Promise<string> {
  const trimmed = content.trim().slice(0, 2000);
  if (!trimmed) return "";
  let title = (
    await openaiChat({
      model: titleModel(),
      messages: [
        { role: "system", content: TITLE_PROMPT },
        { role: "user", content: trimmed },
      ],
      max_completion_tokens: 1024,
    })
  ).trim();
  // Strip surrounding quotes/brackets/punctuation the model might add.
  title = title.replace(/^[\s"'`《「『（(【\[]+|[\s"'`》」』）)】\]。．.！!？?]+$/g, "");
  // Cap length conservatively (10 chars, counting any unicode codepoint).
  const chars = Array.from(title);
  if (chars.length > 10) title = chars.slice(0, 10).join("");
  return title;
}
