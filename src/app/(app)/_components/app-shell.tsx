'use client';

import { RefreshCw } from 'lucide-react';
import { useServiceWorker } from '@/hooks/useServiceWorker';
import { useT } from '@/hooks/useT';
import { BottomNav } from './bottom-nav';

/**
 * Chrome shared by every signed-in page: the service-worker update banner and
 * the bottom tab bar. Client-side because both depend on browser APIs and the
 * locale stored on the device.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const { isUpdateAvailable, updateServiceWorker } = useServiceWorker();
  const { t } = useT();

  return (
    <div className="min-h-dvh flex flex-col">
      {isUpdateAvailable && (
        <div className="bg-blue-600 px-4 py-2.5 flex items-center justify-between gap-3 animate-fade-in flex-shrink-0">
          <span className="text-sm font-medium">{t('pwa.updateAvailable')}</span>
          <button
            onClick={updateServiceWorker}
            className="flex items-center gap-1.5 px-3 py-1 rounded-lg text-sm font-semibold bg-white text-blue-600 active:scale-[0.97] transition-transform"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {t('pwa.update')}
          </button>
        </div>
      )}

      <main className="flex-1 pb-20">{children}</main>

      <BottomNav />
    </div>
  );
}
