'use client';

import { SettingsView } from '@/components/SettingsView';
import { usePWAInstall } from '@/hooks/usePWAInstall';
import { useT } from '@/hooks/useT';

/** TalkUp's device settings (language, cloud sync, PWA install) on the Me tab. */
export function TalkUpSettings() {
  const { locale, t } = useT();
  const { isInstallable, isInstalled, install } = usePWAInstall();

  return (
    <SettingsView
      locale={locale}
      isInstallable={isInstallable}
      isInstalled={isInstalled}
      onInstall={install}
      t={t}
    />
  );
}
