import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { LANGUAGE_CONFIG } from "./news";
import type {
  SpeechAnalysis,
  Transcript,
  TranscriptParagraph,
  TranscriptSegment,
} from "@/types";

// Ported from the old standalone worker (worker/index.ts): RunPod Whisper for
// the transcript, OpenAI for the coaching feedback, pause/WPM metrics computed
// locally from the segment timings.

interface RunPodSegment {
  id?: number;
  start: number;
  end: number;
  text: string;
}

interface RunPodResponse {
  id: string;
  status: string;
  executionTime?: number;
  output?: {
    detected_language?: string;
    segments?: RunPodSegment[];
    transcription?: string;
  };
  error?: string;
}

function env() {
  return getCloudflareContext().env as unknown as {
    OPENAI_API_KEY?: string;
    RUNPOD_API_URL?: string;
    RUNPOD_API_KEY?: string;
  };
}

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

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** RunPod's sync endpoint, fed base64 so there's no multipart size ceiling. */
async function transcribeMedia(media: ArrayBuffer): Promise<Transcript> {
  const { RUNPOD_API_URL, RUNPOD_API_KEY } = env();
  if (!RUNPOD_API_URL || !RUNPOD_API_KEY) {
    throw new Error("RUNPOD_API_URL / RUNPOD_API_KEY not configured");
  }

  const response = await fetch(RUNPOD_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${RUNPOD_API_KEY}`,
    },
    body: JSON.stringify({
      input: {
        model: "large-v3",
        word_timestamps: true,
        enable_vad: true,
        condition_on_previous_text: false,
        audio_base64: toBase64(media),
      },
    }),
  });

  if (!response.ok) {
    throw new Error(
      `RunPod API error: ${response.status} - ${await response.text()}`,
    );
  }

  const result = (await response.json()) as RunPodResponse;
  if (result.status === "FAILED" || result.error) {
    throw new Error(
      `RunPod transcription failed: ${result.error || "Unknown error"}`,
    );
  }
  if (result.status !== "COMPLETED") {
    throw new Error(`RunPod job not completed: ${result.status}`);
  }
  if (!result.output) throw new Error("No output from RunPod");

  const raw = result.output.segments || [];
  const segments: TranscriptSegment[] = raw.map((s, i) => ({
    id: s.id ?? i,
    start: s.start,
    end: s.end,
    text: s.text.trim(),
  }));

  return {
    segments,
    paragraphs: groupIntoParagraphs(segments),
    fullText: (result.output.transcription || "").trim(),
    duration: segments.length > 0 ? segments[segments.length - 1].end || 0 : 0,
    language: result.output.detected_language || "en",
  };
}

async function analyzeSpeech(
  transcript: Transcript,
  topic: string | null,
  language: string,
): Promise<Pick<SpeechAnalysis, "score" | "strengths" | "improvements" | "summary">> {
  const { OPENAI_API_KEY } = env();
  if (!OPENAI_API_KEY) throw new Error("OPENAI_API_KEY not configured");
  const config = LANGUAGE_CONFIG[language] || LANGUAGE_CONFIG.en;

  const prompt = `You are an expert speech coach. Analyze this speech and provide focused, actionable feedback.

Topic: ${topic || "Not specified"}
Duration: ${Math.round(transcript.duration)} seconds

Transcript:
${transcript.fullText}

OUTPUT LANGUAGE: ${config.name} (All output MUST be in this language)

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

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${OPENAI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: prompt }],
      temperature: 0.3,
      max_tokens: 2000,
      response_format: { type: "json_object" },
    }),
  });

  if (!response.ok) {
    throw new Error(
      `OpenAI API error: ${response.status} - ${await response.text()}`,
    );
  }

  const data = (await response.json()) as {
    choices: { message: { content: string } }[];
  };
  const content = data.choices[0]?.message?.content?.trim() || "";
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
  media: ArrayBuffer,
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
