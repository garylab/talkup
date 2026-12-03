'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, FileText, X } from 'lucide-react';
import { RecordingStudio } from '@/components/RecordingStudio';
import { useRecorder } from '@/hooks/useRecorder';
import { useRecordings } from '@/hooks/useRecordings';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { useT } from '@/hooks/useT';
import { getTopics } from '@/i18n';
import type { VideoProfile } from '@/lib/video-profile';
import type { RecordingType } from '@/types';

interface LinkedScript {
  id: number;
  title: string;
  content: string;
}

export function PracticeStudio({
  linkedScript,
}: {
  linkedScript: LinkedScript | null;
}) {
  const { locale, t } = useT();
  const topics = getTopics(locale);

  const [topic, setTopic, isTopicHydrated] = useLocalStorage<string | null>(
    'talkup-topic',
    null,
  );
  const { addRecording } = useRecordings({ autoLoad: false });
  const [saving, setSaving] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [showScript, setShowScript] = useState(true);

  // When arriving from a script, that script's title *is* the topic.
  useEffect(() => {
    if (linkedScript) setTopic(linkedScript.title);
    // Only on arrival/script change — the user may edit the topic afterwards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedScript?.id]);

  // Refs so the recorder's completion callback sees current values without
  // being re-created (which would detach it mid-recording).
  const topicRef = useRef(topic);
  const recordingTypeRef = useRef<RecordingType>('audio');
  const localeRef = useRef(locale);
  const scriptIdRef = useRef<number | null>(linkedScript?.id ?? null);

  useEffect(() => {
    topicRef.current = topic;
  }, [topic]);
  useEffect(() => {
    localeRef.current = locale;
  }, [locale]);
  useEffect(() => {
    scriptIdRef.current = linkedScript?.id ?? null;
  }, [linkedScript?.id]);

  const handleRecordingComplete = useCallback(
    async (blob: Blob, _url: string, duration: number, format: 'mp4' | 'webm') => {
      setSaveError(null);
      setSaving(true);
      try {
        const saved = await addRecording({
          topic: topicRef.current,
          scriptId: scriptIdRef.current,
          locale: localeRef.current,
          type: recordingTypeRef.current,
          format,
          duration,
          blob,
        });
        setSavedId(saved.id);
      } catch (err) {
        console.error('[practice] failed to save recording:', err);
        setSaveError(
          err instanceof Error ? err.message : 'Failed to save recording',
        );
      } finally {
        setSaving(false);
      }
    },
    [addRecording],
  );

  const recorder = useRecorder({ onRecordingComplete: handleRecordingComplete });

  useEffect(() => {
    if (recorder.recordingType) {
      recordingTypeRef.current = recorder.recordingType;
    }
  }, [recorder.recordingType]);

  const handleStart = useCallback(
    (type: RecordingType, audioDeviceId?: string, facingMode?: string, profile?: VideoProfile) => {
      setSavedId(null);
      recordingTypeRef.current = type;
      recorder.startRecording(type, audioDeviceId, facingMode, profile);
    },
    [recorder],
  );

  return (
    <div className="h-[calc(100dvh-5rem)] flex flex-col">
      {!linkedScript && (
        <div className="flex items-center gap-2 px-4 py-2 text-sm">
          <Link href="/daily" className="inline-flex items-center gap-1 text-zinc-400"><ArrowLeft size={16} />{t('nav.practice')}</Link>
          <span>{t('topic.organization')}</span>
        </div>
      )}
      {saveError && (
        <div className="flex-shrink-0 bg-red-500/15 px-4 py-2 text-xs text-red-300">
          {saveError}
        </div>
      )}

      {/* Teleprompter: the script you're recording, collapsible so it can get
          out of the way of the camera preview. */}
      {linkedScript && showScript && (
        <div className="flex-shrink-0 border-b border-white/[0.06] bg-zinc-900/60">
          <div className="app-container py-3">
            <div className="flex items-start justify-between gap-2">
              <Link
                href={`/scripts/${linkedScript.id}`}
                className="flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300"
              >
                <FileText className="w-3.5 h-3.5" />
                <span className="truncate">{linkedScript.title}</span>
              </Link>
              <button
                onClick={() => setShowScript(false)}
                className="btn-ghost p-1"
                aria-label={t('common.close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="mt-2 max-h-32 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed text-zinc-300">
              {linkedScript.content}
            </p>
          </div>
        </div>
      )}

      <div className="flex-1 overflow-hidden">
        <RecordingStudio
          state={recorder.state}
          duration={recorder.duration}
          mediaStream={recorder.mediaStream}
          recordedUrl={recorder.recordedUrl}
          error={recorder.error}
          onStart={handleStart}
          onPause={recorder.pauseRecording}
          onResume={recorder.resumeRecording}
          onStop={recorder.stopRecording}
          onReset={recorder.resetRecording}
          savedId={savedId}
          saving={saving}
          topic={topic}
          onTopicChange={setTopic}
          isTopicHydrated={isTopicHydrated}
          recordingType={recorder.recordingType || 'audio'}
          t={t}
          topics={topics}
          locale={locale}
        />
      </div>
    </div>
  );
}
