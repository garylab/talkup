import { MEDIA_PART_BYTES } from "./upload-size";
import type {
  RecordingDto,
  RecordingFormat,
  RecordingType,
  SpeechAnalysis,
  Topic,
  Transcript,
} from '@/types';

export interface TranscribeResponse {
  transcript: Transcript;
  analysis: SpeechAnalysis;
  error?: string;
}

export interface CreateRecordingInput {
  topic: string | null;
  scriptId?: number | null;
  locale: string;
  type: RecordingType;
  format: RecordingFormat;
  duration: number;
  size: number;
  mimeType?: string;
}

async function parseError(response: Response, fallback: string): Promise<never> {
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  throw new Error(body.error || `${fallback} (${response.status})`);
}

// The API lives in the same Next app now, so every path is same-origin —
// no more hopping to a separate wrangler dev server on :8787.
class TalkUpApi {
  /** Pick a random topic from the supplied list. Purely local. */
  async getRandomTopic(topics: string[]): Promise<Topic> {
    const randomIndex = Math.floor(Math.random() * topics.length);
    return { id: String(randomIndex), title: topics[randomIndex] };
  }

  // ===== Recordings (D1 metadata + R2 blobs) =====

  async listRecordings(): Promise<RecordingDto[]> {
    const response = await fetch('/api/recordings');
    if (!response.ok) await parseError(response, 'Failed to load recordings');
    return (await response.json()) as RecordingDto[];
  }

  /** Step 1 of saving a take: create the metadata row. */
  async createRecording(input: CreateRecordingInput): Promise<RecordingDto> {
    const response = await fetch('/api/recordings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!response.ok) await parseError(response, 'Failed to create recording');
    return (await response.json()) as RecordingDto;
  }

  /** Step 2: stream the blob itself into R2. */
  async uploadRecordingMedia(id: string, blob: Blob, signal?: AbortSignal): Promise<void> {
    const url = `/api/recordings/${id}/media`;
    const partSize = MEDIA_PART_BYTES;
    if (blob.size > 2 * partSize) {
      const control = (body: object, requestSignal?: AbortSignal) => fetch(url, {
        method: 'POST', signal: requestSignal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const start = await control({ action: 'start' }, signal);
      if (!start.ok) await parseError(start, 'Failed to start upload');
      const { uploadId } = await start.json() as { uploadId: string };
      const parts: { partNumber: number; etag: string }[] = [];
      try {
        for (let offset = 0; offset < blob.size; offset += partSize) {
          const query = new URLSearchParams({ uploadId, part: String(parts.length + 1) });
          const part = await fetch(`${url}?${query}`, {
            method: 'PUT', signal, body: blob.slice(offset, offset + partSize),
          });
          if (!part.ok) await parseError(part, 'Failed to upload part');
          parts.push(await part.json() as { partNumber: number; etag: string });
        }
        const complete = await control({ action: 'complete', uploadId, parts }, signal);
        if (!complete.ok) await parseError(complete, 'Failed to complete upload');
      } catch (err) {
        await control({ action: 'abort', uploadId }).catch(() => {});
        throw err;
      }
      return;
    }
    const response = await fetch(url, {
      method: 'PUT',
      signal,
      headers: { 'Content-Type': blob.type || 'application/octet-stream' },
      body: blob,
    });
    if (!response.ok) await parseError(response, 'Failed to upload recording');
  }

  async updateRecording(
    id: string,
    patch: { topic?: string | null; scriptId?: number | null },
  ): Promise<RecordingDto> {
    const response = await fetch(`/api/recordings/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!response.ok) await parseError(response, 'Failed to update recording');
    return (await response.json()) as RecordingDto;
  }

  async deleteRecording(id: string): Promise<void> {
    const response = await fetch(`/api/recordings/${id}`, { method: 'DELETE' });
    if (!response.ok && response.status !== 404) {
      await parseError(response, 'Failed to delete recording');
    }
  }

  /** Transcribe + analyse server-side from the R2 object; result is persisted. */
  async analyzeRecording(id: string): Promise<RecordingDto> {
    const response = await fetch(`/api/recordings/${id}/analyze`, {
      method: 'POST',
    });
    if (!response.ok) await parseError(response, 'Failed to analyze recording');
    return (await response.json()) as RecordingDto;
  }

  /** Stateless analysis of a blob that isn't a saved recording. */
  async transcribeAndAnalyze(
    mediaBlob: Blob,
    topic: string | null,
    language: string,
  ): Promise<TranscribeResponse> {
    const mimeType = mediaBlob.type || 'audio/webm';
    let extension = 'webm';
    if (mimeType.includes('mp4')) extension = 'mp4';
    else if (mimeType.includes('m4a')) extension = 'm4a';
    else if (mimeType.includes('wav')) extension = 'wav';
    else if (mimeType.includes('mp3') || mimeType.includes('mpeg')) extension = 'mp3';

    const filename = mimeType.startsWith('video/')
      ? `video.${extension}`
      : `audio.${extension}`;

    const formData = new FormData();
    formData.append('audio', mediaBlob, filename);
    if (topic) formData.append('topic', topic);
    formData.append('language', language);

    const response = await fetch('/api/transcribe', {
      method: 'POST',
      body: formData,
    });
    if (!response.ok) await parseError(response, 'Failed to transcribe');
    return (await response.json()) as TranscribeResponse;
  }
}

export const api = new TalkUpApi();
