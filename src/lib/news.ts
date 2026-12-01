import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { NewsItem } from "@/types";

// Ported from the old standalone worker (worker/index.ts). Same Serper +
// OpenAI pipeline, same KV cache key, now reachable as a Next route handler.

interface SerperNewsResult {
  title: string;
  link: string;
  snippet: string;
  date: string;
  source: string;
}

export const LANGUAGE_CONFIG: Record<
  string,
  { hl: string; gl: string; name: string }
> = {
  en: { hl: "en", gl: "us", name: "English" },
  zh: { hl: "zh-CN", gl: "cn", name: "Chinese" },
};

function env() {
  return getCloudflareContext().env as unknown as {
    TALKUP_CACHE: KVNamespace;
    SERPER_API_KEY?: string;
    OPENAI_API_KEY?: string;
  };
}

/** Cache key is scoped to the day so news rolls over at UTC midnight. */
function cacheKey(topic: string, language: string, count: number): string {
  const today = new Date().toISOString().split("T")[0];
  return `${today}:${topic.toLowerCase()}:${language}:${count}`;
}

async function searchNews(
  topic: string,
  language: string,
  apiKey: string,
): Promise<SerperNewsResult[]> {
  const config = LANGUAGE_CONFIG[language] || LANGUAGE_CONFIG.en;
  const response = await fetch("https://google.serper.dev/news", {
    method: "POST",
    headers: { "X-API-KEY": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({ q: topic, gl: config.gl, hl: config.hl }),
  });
  if (!response.ok) throw new Error(`Serper API error: ${response.status}`);
  const data = (await response.json()) as { news?: SerperNewsResult[] };
  return data.news || [];
}

/** Best-effort full-text scrape; an empty string just means we fall back to
 *  the search snippet when summarising. */
async function scrapeNewsPage(url: string, apiKey: string): Promise<string> {
  try {
    const response = await fetch("https://scrape.serper.dev", {
      method: "POST",
      headers: { "X-API-KEY": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    if (!response.ok) return "";
    const data = (await response.json()) as { text?: string };
    return (data.text || "").slice(0, 10000);
  } catch {
    return "";
  }
}

async function summarizeSingleNews(
  item: SerperNewsResult,
  content: string,
  language: string,
  apiKey: string,
): Promise<string> {
  const config = LANGUAGE_CONFIG[language] || LANGUAGE_CONFIG.en;
  const contentToUse = content && content.length > 100 ? content : item.snippet;

  const prompt = `Extract the core information from this news article in ${config.name} (around 150 words). Focus on: who, what, when, where, why, and key facts.

Title: ${item.title}
Source: ${item.source}
Content:
${contentToUse}

Output only the extracted core info in ${config.name}, nothing else.`;

  try {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: prompt }],
        temperature: 0.3,
        max_tokens: 500,
      }),
    });
    if (!response.ok) return item.snippet;
    const data = (await response.json()) as {
      choices: { message: { content: string } }[];
    };
    return data.choices[0]?.message?.content?.trim() || item.snippet;
  } catch {
    return item.snippet;
  }
}

export async function getNews(
  topic: string,
  language: string,
  count: number,
): Promise<{ news: NewsItem[]; message?: string }> {
  const { TALKUP_CACHE, SERPER_API_KEY, OPENAI_API_KEY } = env();
  if (!SERPER_API_KEY) throw new Error("SERPER_API_KEY not configured");
  if (!OPENAI_API_KEY) throw new Error("OPENAI_API_KEY not configured");

  const key = cacheKey(topic, language, count);
  const cached = await TALKUP_CACHE.get(key);
  if (cached) return JSON.parse(cached) as { news: NewsItem[] };

  const all = await searchNews(topic, language, SERPER_API_KEY);
  if (all.length === 0) return { news: [], message: "No news found" };

  const results = all.slice(0, count);

  // Scrape then summarise, both fanned out in parallel per article.
  const contents = await Promise.all(
    results.map((item) => scrapeNewsPage(item.link, SERPER_API_KEY)),
  );
  const news = await Promise.all(
    results.map(async (item, i) => ({
      title: item.title,
      source: item.source,
      date: item.date,
      url: item.link,
      summary: await summarizeSingleNews(
        item,
        contents[i],
        language,
        OPENAI_API_KEY,
      ),
    })),
  );

  const payload = { news };
  await TALKUP_CACHE.put(key, JSON.stringify(payload), {
    expirationTtl: 86400,
  });
  return payload;
}
