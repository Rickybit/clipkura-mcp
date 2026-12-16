import { useCallback, useState } from 'react';

/** Waits offered before a fetched URL saves itself, in ms; 0 is off. */
export const CAPTURE_AUTOSAVE_CHOICES = [0, 3000, 5000, 10000] as const;
export type CaptureAutoSaveMs = (typeof CAPTURE_AUTOSAVE_CHOICES)[number];
export const DEFAULT_CAPTURE_AUTOSAVE_MS: CaptureAutoSaveMs = 5000;

const CAPTURE_AUTOSAVE_KEY = 'clipkura_capture_autosave_ms';

/** The wait chosen in this browser (localStorage), or the default. */
export function readCaptureAutoSaveMs(): CaptureAutoSaveMs {
  try {
    const raw = localStorage.getItem(CAPTURE_AUTOSAVE_KEY);
    const value = Number(raw);
    if (raw !== null && (CAPTURE_AUTOSAVE_CHOICES as readonly number[]).includes(value)) {
      return value as CaptureAutoSaveMs;
    }
  } catch {
    // ignore
  }
  return DEFAULT_CAPTURE_AUTOSAVE_MS;
}

/** The setting as the settings page edits it. */
export function useCaptureAutoSave() {
  const [autoSaveMs, setAutoSaveMs] = useState<CaptureAutoSaveMs>(readCaptureAutoSaveMs);

  const changeAutoSaveMs = useCallback((next: CaptureAutoSaveMs) => {
    setAutoSaveMs(next);
    try {
      localStorage.setItem(CAPTURE_AUTOSAVE_KEY, String(next));
    } catch {
      // ignore
    }
  }, []);

  return { autoSaveMs, changeAutoSaveMs };
}
