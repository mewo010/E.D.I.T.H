import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { api, type SettingsPayload } from '../lib/api';
import { useSpeechSynthesis, type SynthesisState } from '../hooks/useSpeech';
import type {
  AiPrefs,
  CollectPrefs,
  DesktopPrefs,
  GeneralPrefs,
  MemoryPrefs,
  MobilePrefs,
  SystemStatus,
  VoicePrefs,
  VoiceStyle,
} from '@shared/types';

export interface PrefsPatch {
  general?: Partial<GeneralPrefs>;
  ai?: Partial<AiPrefs>;
  voice?: Partial<VoicePrefs>;
  memory?: Partial<MemoryPrefs>;
  desktop?: Partial<DesktopPrefs>;
  mobile?: Partial<MobilePrefs>;
}

export type ToastKind = 'info' | 'success' | 'error';
export interface Toast {
  id: number;
  message: string;
  kind: ToastKind;
}

interface AppContextValue {
  status: SystemStatus | null;
  prefs: CollectPrefs | null;
  settings: SettingsPayload | null;
  loading: boolean;
  bootError: string | null;
  refreshStatus: () => Promise<void>;
  refreshSettings: () => Promise<void>;
  updatePrefs: (patch: PrefsPatch) => Promise<void>;
  toast: (message: string, kind?: ToastKind) => void;
  toasts: Toast[];
  dismissToast: (id: number) => void;
  voice: SynthesisState;
  speak: (text: string, onEnd?: () => void, style?: VoiceStyle) => void;
  stopSpeaking: () => void;
  recognitionSupported: boolean;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [settings, setSettings] = useState<SettingsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(1);
  const [neuralReady, setNeuralReady] = useState(false);
  const voice = useSpeechSynthesis({ neuralReady });

  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback(
    (message: string, kind: ToastKind = 'info') => {
      const id = toastId.current++;
      setToasts((current) => [...current.slice(-3), { id, message, kind }]);
      setTimeout(() => dismissToast(id), 4600);
    },
    [dismissToast],
  );

  const refreshStatus = useCallback(async () => {
    try {
      const next = await api.status();
      setStatus(next);
    } catch (error) {
      setBootError((error as Error).message);
    }
  }, []);

  const refreshSettings = useCallback(async () => {
    const next = await api.getSettings();
    setSettings(next);
    setNeuralReady(next.voice?.activeEngine === 'neural');
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [statusResult, settingsResult] = await Promise.all([api.status(), api.getSettings()]);
        if (cancelled) return;
        setStatus(statusResult);
        setSettings(settingsResult);
        setNeuralReady(settingsResult.voice?.activeEngine === 'neural');
      } catch (error) {
        if (!cancelled) setBootError((error as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      void refreshStatus();
    }, 25_000);
    return () => clearInterval(interval);
  }, [refreshStatus]);

  const prefs = settings?.prefs ?? null;

  useEffect(() => {
    if (!prefs) return;
    document.body.dataset.theme = prefs.general.theme;
    document.documentElement.classList.toggle('reduce-motion', prefs.general.reducedMotion);
  }, [prefs]);

  const updatePrefs = useCallback(
    async (patch: PrefsPatch) => {
      setSettings((current) => {
        if (!current) return current;
        const merged: CollectPrefs = {
          general: { ...current.prefs.general, ...(patch.general ?? {}) },
          ai: { ...current.prefs.ai, ...(patch.ai ?? {}) },
          voice: { ...current.prefs.voice, ...(patch.voice ?? {}) },
          memory: { ...current.prefs.memory, ...(patch.memory ?? {}) },
          desktop: { ...current.prefs.desktop, ...(patch.desktop ?? {}) },
          mobile: { ...current.prefs.mobile, ...(patch.mobile ?? {}) },
        };
        return { ...current, prefs: merged };
      });
      try {
        await api.saveSettings(patch as Partial<CollectPrefs>);
        void refreshStatus();
      } catch (error) {
        toast((error as Error).message, 'error');
        await refreshSettings();
      }
    },
    [refreshSettings, refreshStatus, toast],
  );

  const speak = useCallback(
    (text: string, onEnd?: () => void, style?: VoiceStyle) => {
      if (!prefs) {
        onEnd?.();
        return;
      }
      voice.speak(text, prefs.voice as VoicePrefs, onEnd, style);
    },
    [prefs, voice],
  );

  const recognitionSupported = useMemo(
    () =>
      typeof window !== 'undefined' &&
      ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window),
    [],
  );

  const value: AppContextValue = {
    status,
    prefs,
    settings,
    loading,
    bootError,
    refreshStatus,
    refreshSettings,
    updatePrefs,
    toast,
    toasts,
    dismissToast,
    voice,
    speak,
    stopSpeaking: voice.stop,
    recognitionSupported,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
