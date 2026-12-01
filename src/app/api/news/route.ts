import { jsonError, requireUserId } from "@/lib/api-helpers";
import { getNews } from "@/lib/news";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/news?topic=<t>&lang=<en|zh>&count=<1-10>
// Was /api/news on the old standalone worker. Now behind auth, since each
// call fans out to Serper + OpenAI and costs real money per request.
export async function GET(req: Request) {
  try {
    await requireUserId();

    const url = new URL(req.url);
    const topic = url.searchParams.get("topic");
    const language = url.searchParams.get("lang") || "en";
    const count = Math.min(
      10,
      Math.max(1, parseInt(url.searchParams.get("count") || "5", 10) || 5),
    );

    if (!topic) {
      return Response.json({ error: "Topic is required" }, { status: 400 });
    }

    return Response.json(await getNews(topic, language, count));
  } catch (err) {
    return jsonError(err);
  }
}
