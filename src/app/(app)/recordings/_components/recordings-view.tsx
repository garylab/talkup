'use client';

import { Loader2, UploadCloud } from 'lucide-react';
import { RecordingsView } from '@/components/RecordingsView';
import { useRecordings } from '@/hooks/useRecordings';
import { useRecordingMigration } from '@/hooks/useRecordingMigration';
import { useT } from '@/hooks/useT';

export function RecordingsPageView() {
  const { locale, t } = useT();
  const {
    recordings,
    isHydrated,
    error,
    uploadingIds,
    addRecording,
    retryUpload,
    removeRecording,
    clearAllRecordings,
    analyzeRecording,
  } = useRecordings();

  const migration = useRecordingMigration(addRecording, locale);

  if (!isHydrated) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-6 h-6 animate-spin text-zinc-600" />
      </div>
    );
  }

  return (
    <div className="animate-fade-in">
      <div className="app-container py-4">
        {error && (
          <div className="mb-3 rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error}
          </div>
        )}

        {/* Offer to move pre-cloud recordings up, rather than doing it
            automatically — it can be a lot of upload on a phone. */}
        {migration.pending > 0 && (
          <div className="mb-4 surface-padded">
            <div className="flex items-start gap-3">
              <UploadCloud className="w-5 h-5 text-sky-400 flex-shrink-0 mt-0.5" />
              <div className="flex-1">
                <p className="text-sm font-medium">
                  {t('migration.title')}
                </p>
                <p className="mt-0.5 text-xs text-zinc-500">
                  {t('migration.description').replace(
                    '{count}',
                    String(migration.pending),
                  )}
                </p>
                {migration.isRunning && (
                  <p className="mt-1 text-xs text-zinc-400">
                    {migration.uploaded} / {migration.pending}
                    {migration.failed > 0 && ` · ${migration.failed} failed`}
                  </p>
                )}
              </div>
              <button
                onClick={() => void migration.run()}
                disabled={migration.isRunning}
                className="btn-secondary px-3 py-1.5 text-xs disabled:opacity-50"
              >
                {migration.isRunning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  t('migration.upload')
                )}
              </button>
            </div>
          </div>
        )}

        <RecordingsView
          recordings={recordings}
          uploadingIds={uploadingIds}
          onRetryUpload={retryUpload}
          onRemove={removeRecording}
          onClearAll={clearAllRecordings}
          onAnalyze={analyzeRecording}
          t={t}
        />
      </div>
    </div>
  );
}
