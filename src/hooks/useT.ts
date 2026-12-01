'use client';

import { useCallback } from 'react';
import { t as translate, type Locale } from '@/i18n';
import { useLocale } from './useLocale';

/**
 * The app's language is a device preference in localStorage rather than a URL
 * segment, so every client component reads it through here.
 */
export function useT(defaultLocale: Locale = 'en') {
  const { locale, setLocale, isHydrated } = useLocale(defaultLocale);
  const effectiveLocale = isHydrated ? (locale ?? defaultLocale) : defaultLocale;

  const t = useCallback(
    (key: string) => translate(effectiveLocale, key),
    [effectiveLocale],
  );

  return { locale: effectiveLocale, setLocale, isHydrated, t };
}
