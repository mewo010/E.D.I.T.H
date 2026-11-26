/**
 * Local wake-word detection.
 *
 * Porcupine (Picovoice) runs entirely in the renderer through WebAssembly: the
 * microphone stream is processed on this machine and never uploaded. The engine
 * only starts when the operator enables it, a Picovoice access key is stored,
 * and a keyword model is available (a built-in keyword or an uploaded custom
 * .ppn). When any of that is missing the hook reports `unavailable` with the
 * reason — it never fakes a listening state.
 */
import { useEffect, useRef, useState } from 'react';
import { wakeApi, type WakeConfig } from '../lib/api';
import { normalizeWakePhrase } from '@shared/desktop';

export type WakeState = 'off' | 'unavailable' | 'starting' | 'listening' | 'error';

/** Porcupine's built-in keyword names, keyed by the phrase the operator saved. */
const BUILT_IN_NAMES: Record<string, string> = {
  alexa: 'Alexa',
  americano: 'Americano',
  blueberry: 'Blueberry',
  bumblebee: 'Bumblebee',
  computer: 'Computer',
  grapefruit: 'Grapefruit',
  grasshopper: 'Grasshopper',
  'hey google': 'Hey Google',
  'hey siri': 'Hey Siri',
  jarvis: 'Jarvis',
  'okay google': 'Okay Google',
  picovoice: 'Picovoice',
  porcupine: 'Porcupine',
  terminator: 'Terminator',
};

interface WorkerLike {
  release: () => Promise<void>;
}

export function useWakeWord(options: {
  /** False while muted, disabled, or while E.D.I.T.H. is already busy. */
  active: boolean;
  config: WakeConfig | null;
  sensitivity: number;
  onDetected: () => void;
}): { state: WakeState; error: string | null; restartKey: number } {
  const { active, config, sensitivity, onDetected } = options;
  const [state, setState] = useState<WakeState>('off');
  const [error, setError] = useState<string | null>(null);
  const [restartKey, setRestartKey] = useState(0);
  const callback = useRef(onDetected);
  callback.current = onDetected;

  const phrase = config?.phrase ?? '';
  const accessKey = config?.accessKey ?? '';
  const keywordKind = config?.keywordKind ?? 'builtin';

  useEffect(() => {
    if (!active) {
      setState('off');
      setError(null);
      return;
    }
    if (!config) {
      setState('unavailable');
      return;
    }
    if (!config.wakeConfigured || !accessKey) {
      setState('unavailable');
      setError(config.reason ?? 'Add a Picovoice access key to enable the wake word.');
      return;
    }
    if (keywordKind === 'custom' && !config.keywordBase64) {
      setState('unavailable');
      setError(config.reason ?? 'Upload a custom keyword model for that phrase.');
      return;
    }

    let cancelled = false;
    let worker: WorkerLike | null = null;
    let released = false;
    setState('starting');
    setError(null);

    void (async () => {
      try {
        const module = await import('@picovoice/porcupine-web');
        if (cancelled) return;
        const normalized = normalizeWakePhrase(phrase);
        const keyword =
          keywordKind === 'builtin'
            ? {
                builtin: (BUILT_IN_NAMES[normalized] ?? 'Computer') as never,
                sensitivity: Math.min(1, Math.max(0, sensitivity)),
              }
            : {
                base64: config.keywordBase64 as string,
                label: phrase || 'wake word',
                sensitivity: Math.min(1, Math.max(0, sensitivity)),
              };
        const created = (await module.PorcupineWorker.create(
          accessKey,
          keyword as never,
          () => {
            if (!cancelled) callback.current();
          },
          {},
        )) as unknown as WorkerLike;
        worker = created;
        if (cancelled) {
          await created.release().catch(() => undefined);
          return;
        }
        setState('listening');
      } catch (cause) {
        if (cancelled) return;
        setState('error');
        setError(
          `The wake-word engine could not start: ${(cause as Error).message || 'unknown error'}. Check the microphone and the Picovoice key.`,
        );
      }
    })();

    return () => {
      cancelled = true;
      setState('off');
      if (worker && !released) {
        released = true;
        void worker.release().catch(() => undefined);
      }
    };
  }, [active, accessKey, config, keywordKind, phrase, restartKey, sensitivity]);

  // A manual retry re-creates the engine after an error.
  useEffect(() => {
    if (state !== 'error') return;
    const timer = window.setTimeout(() => setRestartKey((value) => value + 1), 15_000);
    return () => window.clearTimeout(timer);
  }, [state]);

  return { state, error, restartKey };
}

export async function reloadWakeConfig(): Promise<WakeConfig> {
  return wakeApi.config();
}
