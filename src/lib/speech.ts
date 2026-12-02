import "server-only";
import { openaiChat, openaiKey } from "./ai";
import type {
  SpeechAnalysis,
  Transcript,
  TranscriptParagraph,
  TranscriptSegment,
} from "@/types";

export const MAX_TRANSCRIPTION_BYTES = 25_000_000;
export const TRANSCRIPTION_SIZE_ERROR = "单次转写上限为 25 MB，请使用较短的录音或视频。";

/** Split on silences: a gap of >= `pauseThreshold` seconds starts a paragraph. */
function groupIntoParagraphs(
  segments: TranscriptSegment[],
  pauseThreshold = 1.5,
): TranscriptParagraph[] {
  if (segments.length === 0) return [];

  const paragraphs: TranscriptParagraph[] = [];
  let current: TranscriptSegment[] = [segments[0]];

  const flush = () => {
    paragraphs.push({
      id: paragraphs.length,
      startTime: current[0].start,
      endTime: current[current.length - 1].end,
      text: current
        .map((s) => s.text)
        .join(" ")
        .trim(),
      segments: current,
    });
  };

  for (let i = 1; i < segments.length; i++) {
    if (segments[i].start - segments[i - 1].end >= pauseThreshold) {
      flush();
      current = [segments[i]];
    } else {
      current.push(segments[i]);
    }
  }
  if (current.length > 0) flush();

  return paragraphs;
}

type Metrics = Pick<
  SpeechAnalysis,
  | "wordsPerMinute"
  | "pauseRatio"
  | "totalWords"
  | "totalPauses"
  | "averagePauseDuration"
  | "durationSeconds"
>;

function calculateMetrics(
  segments: TranscriptSegment[],
  totalDuration: number,
  fullText: string,
): Metrics {
  // CJK doesn't space-separate words, so count each CJK codepoint as a word
  // and space-split only the remainder.
  const cjkPattern = /[一-鿿぀-ゟ゠-ヿ]/g;
  const cjkChars = fullText.match(cjkPattern) || [];
  const nonCjkWords = fullText
    .replace(cjkPattern, " ")
    .split(/\s+/)
    .filter((w) => w.length > 0);
  const totalWords = cjkChars.length + nonCjkWords.length;

  let totalSpeakingTime = 0;
  let totalPauseTime = 0;
  let pauseCount = 0;

  for (let i = 0; i < segments.length; i++) {
    totalSpeakingTime += segments[i].end - segments[i].start;
    if (i > 0) {
      const pause = segments[i].start - segments[i - 1].end;
      if (pause > 0.5) {
        totalPauseTime += pause;
        pauseCount++;
      }
    }
  }

  // WPM is against actual speaking time, not wall-clock, so long pauses don't
  // make a fast talker look slow.
  const speakingMinutes = totalSpeakingTime / 60;

  return {
    wordsPerMinute:
      speakingMinutes > 0 ? Math.round(totalWords / speakingMinutes) : 0,
    pauseRatio:
      totalDuration > 0 ? Math.round((totalPauseTime / totalDuration) * 100) : 0,
    totalWords,
    totalPauses: pauseCount,
    averagePauseDuration:
      pauseCount > 0 ? Math.round((totalPauseTime / pauseCount) * 10) / 10 : 0,
    durationSeconds: Math.round(totalDuration),
  };
}

async function transcribeMedia(media: File): Promise<Transcript> {
  const form = new FormData();
  form.append("file", media);
  form.append("model", "whisper-1");
  form.append("response_format", "verbose_json");
  form.append("timestamp_granularities[]", "segment");

  const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${openaiKey()}` },
    body: form,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { message?: string } } | null;
    throw new Error(body?.error?.message || `Transcription failed (HTTP ${response.status})`);
  }
  const result = await response.json() as {
    text: string;
    segments: TranscriptSegment[];
    duration: number;
    language: string;
  };
  const fullText = result.text?.trim();
  if (!fullText) throw new Error("没有识别到可评分的语音。");
  const segments = result.segments.map(({ id, start, end, text }) => ({
    id, start, end, text: text.trim(),
  }));
  return {
    segments,
    paragraphs: groupIntoParagraphs(segments),
    fullText,
    duration: result.duration,
    language: result.language,
  };
}

async function analyzeSpeech(
  transcript: Transcript,
  topic: string | null,
  language: string,
): Promise<Pick<SpeechAnalysis, "score" | "strengths" | "improvements" | "summary">> {
  const languageName = language === "zh" ? "Chinese" : "English";

  const prompt = `You are an expert speech coach. Analyze this speech and provide focused, actionable feedback.

Topic: ${topic || "Not specified"}
Duration: ${Math.round(transcript.duration)} seconds

Transcript:
${transcript.fullText}

OUTPUT LANGUAGE: ${languageName} (All output MUST be in this language)

Respond with ONLY valid JSON (no markdown):
{
  "score": <1-10 overall score>,
  "strengths": [
    "<strength 1: quote good phrase/word from transcript + why it works>",
    "<strength 2>",
    "<strength 3>"
  ],
  "improvements": [
    "<improvement 1: '[quote from transcript]' → [specific better alternative]>",
    "<improvement 2>",
    "<improvement 3>",
    "<improvement 4>",
    "<improvement 5>"
  ],
  "summary": "<1-2 sentence summary>"
}

RULES:
1. Maximum 3 strengths - pick the BEST ones
2. 3-7 improvements - focus on the MOST CRUCIAL issues
3. ALL improvements MUST quote actual text from transcript and suggest specific fixes
4. Be concise and actionable

GOOD improvement examples:
- Chinese: "'然后'使用过多 → 改用'接着'、'随后'"
- English: "'like' used 8 times → Replace with 'such as', 'for example'"

BAD (too generic - DO NOT):
- "Improve vocabulary" (no specific quote)
- "Better transitions" (no concrete suggestion)`;

  const content = await openaiChat({
    messages: [{ role: "user", content: prompt }],
    max_completion_tokens: 3072,
    response_format: { type: "json_object" },
  });
  try {
    return JSON.parse(content);
  } catch {
    throw new Error("Failed to parse analysis response");
  }
}

/**
 * Full pipeline: Whisper transcript + locally computed metrics + OpenAI
 * coaching feedback.
 */
export async function transcribeAndAnalyze(
  media: File,
  topic: string | null,
  language: string,
): Promise<{ transcript: Transcript; analysis: SpeechAnalysis }> {
  const transcript = await transcribeMedia(media);
  const metrics = calculateMetrics(
    transcript.segments,
    transcript.duration,
    transcript.fullText,
  );
  const feedback = await analyzeSpeech(transcript, topic, language);

  return {
    transcript,
    analysis: {
      score: feedback.score,
      strengths: feedback.strengths,
      improvements: feedback.improvements,
      summary: feedback.summary,
      ...metrics,
    },
  };
}
