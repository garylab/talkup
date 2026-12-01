'use client';

import { useState, useEffect, useCallback } from 'react';

// Simple localStorage hook - iOS compatible.
//
// Still used for device-local UI preferences (locale, record mode, the
// in-progress topic). Recordings themselves moved to D1 + R2 — see
// useRecordings.
export function useLocalStorage<T>(key: string, initialValue: T): [T, (value: T | ((prev: T) => T)) => void, boolean] {
  const [storedValue, setStoredValue] = useState<T>(initialValue);
  const [isHydrated, setIsHydrated] = useState(false);

  // Load from localStorage on mount
  useEffect(() => {
    try {
      const item = window.localStorage.getItem(key);
      if (item) {
        const parsed = JSON.parse(item);
        console.log(`[useLocalStorage] Loaded "${key}":`, parsed?.length ?? parsed);
        setStoredValue(parsed);
      }
    } catch (error) {
      console.error(`[useLocalStorage] Error loading "${key}":`, error);
    }
    setIsHydrated(true);
  }, [key]);

  const setValue = useCallback((value: T | ((prev: T) => T)) => {
    setStoredValue((currentValue) => {
      const newValue = value instanceof Function ? value(currentValue) : value;
      
      // Write to localStorage immediately
      try {
        const json = JSON.stringify(newValue);
        window.localStorage.setItem(key, json);
        console.log(`[useLocalStorage] Saved "${key}":`, Array.isArray(newValue) ? newValue.length : newValue);
      } catch (error) {
        console.error(`[useLocalStorage] Error saving "${key}":`, error);
      }
      
      return newValue;
    });
  }, [key]);

  return [storedValue, setValue, isHydrated];
}
