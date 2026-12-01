export type RecordingType = 'video' | 'audio';
export type RecordingFormat = 'mp4' | 'webm';

export interface Topic {
  id: string;
  title: string;
}

// Transcript types
export interface TranscriptSegment {
  id: number;
  start: number;
  end: number;
  text: string;
}

export interface TranscriptParagraph {
  id: number;
  startTime: number;
  endTime: number;
  text: string;
  segments: TranscriptSegment[];
}

export interface Transcript {
  segments: TranscriptSegment[];
  paragraphs: TranscriptParagraph[];
  fullText: string;
  duration: number;
  language: string;
}

// Analysis types
export interface SpeechAnalysis {
  score: number;              // Overall score 1-10
  strengths: string[];        // Max 3 good points
  improvements: string[];     // 3-7 crucial improvements
  summary: string;            // Brief summary
  wordsPerMinute: number;
  pauseRatio: number;         // percentage of time spent in pauses
  totalWords: number;
  totalPauses: number;
  averagePauseDuration: number;
  durationSeconds: number;
}

export type AnalysisStatus =
  | 'none'
  | 'pending'
  | 'extracting'
  | 'transcribing'
  | 'analyzing'
  | 'complete'
  | 'error';

export interface RecordingAnalysis {
  id: string; // same as recording id
  transcript: Transcript;
  analysis: SpeechAnalysis;
  createdAt: string;
  status: AnalysisStatus;
  error?: string;
}

// === News ===

export interface NewsItem {
  title: string;
  source: string;
  date: string;
  summary: string;
  url: string;
}

// === Recordings (server-backed) ===

/**
 * A recording as the API returns it. Metadata comes from D1; the blob itself
 * is streamed from R2 via `mediaUrl`.
 */
export interface RecordingDto {
  id: string;
  scriptId: number | null;
  scriptTitle: string | null;
  topic: string | null;
  locale: string;
  type: RecordingType;
  format: RecordingFormat;
  duration: number;
  size: number;
  /** Null while the blob upload is still in flight or failed. */
  mediaUrl: string | null;
  analysisStatus: AnalysisStatus;
  analysisError: string | null;
  transcript: Transcript | null;
  analysis: SpeechAnalysis | null;
  createdAt: string;
}
