/**
 * Always-on voice activation layer.
 *
 * Owns the local wake-word engine and the global push-to-talk shortcut, keeps
 * the single activation state machine (shared with the tests) and publishes the
 * state for the header indicator. The Chat page owns the conversation; this
 * layer only emits commands through the voice bus and, if Chat is not mounted,
 * routes to it so the parked command runs there.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { ActivationEvent, ActivationState } from '@shared/voice-state';
import { describeActivation, reduceActivation } from '@shared/voice-state';
import { matchesShortcut } from '@shared/desktop';
import { useApp } from '../context/AppContext';
import { wakeApi, type WakeConfig } from '../lib/api';
import { emitVoiceCommand, onVoicePhase } from '../lib/voiceBus';
import { useWakeWord, type WakeState } from '../hooks/useWakeWord';

interface VoiceActivationValue {
  state: ActivationState;
  label: string;
  wakeState: WakeState;
  wakeError: string | null;
  wakeReason: string | null;
  wakeEnabled: boolean;
  micEnabled: boolean;
  handsFree: boolean;
  pttShortcut: string;
  setMicEnabled: (enabled: boolean) => Promise<void>;
  setWakeEnabled: (enabled: boolean) => Promise<void>;
  refreshWakeConfig: () => Promise<void>;
}

const VoiceActivationContext = createContext<VoiceActivationValue | null>(null);

export function VoiceActivationProvider({ children }: { children: ReactNode }) {
  const { prefs, settings, updatePrefs, voice, stopSpeaking } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const voicePrefs = prefs?.voice;
  const micEnabled = voicePrefs?.microphoneEnabled ?? true;
  const wakeEnabled = voicePrefs?.wakeEnabled ?? false;
  const handsFree = voicePrefs?.handsFree ?? false;
  const pttShortcut = voicePrefs?.pushToTalkShortcut ?? 'Control+Shift+Space';
  const wakePhrase = voicePrefs?.wakePhrase ?? 'hey edith';
  const sensitivity = voicePrefs?.wakeSensitivity ?? 0.5;

  const [state, setState] = useState<ActivationState>(micEnabled ? 'idle' : 'disabled');
  const [config, setConfig] = useState<WakeConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);

  const transition = useCallback(
    (event: ActivationEvent) => setState((current) => reduceActivation(current, event, micEnabled)),
    [micEnabled],
  );

  // Phases reported by the conversation surface drive the indicator.
  useEffect(() => onVoicePhase((phase) => setState(phase)), []);

  useEffect(() => {
    transition({ type: micEnabled ? 'enable' : 'mute' });
  }, [micEnabled, transition]);

  const loadConfig = useCallback(async () => {
    try {
      const next = await wakeApi.config();
      setConfig(next);
      setConfigError(null);
    } catch (error) {
      setConfig(null);
      setConfigError((error as Error).message);
    }
  }, []);

  useEffect(() => {
    if (!wakeEnabled) return;
    void loadConfig();
  }, [loadConfig, wakeEnabled, wakePhrase, settings?.voiceActivation]);

  const onDetected = useCallback(() => {
    transition({ type: 'wake' });
    if (voice.speaking) stopSpeaking();
    const handled = emitVoiceCommand({ type: 'wake' });
    if (!handled && location.pathname !== '/chat') {
      void navigate('/chat');
    }
  }, [location.pathname, navigate, stopSpeaking, transition, voice.speaking]);

  // Only run detection when nothing else owns the microphone.
  const detectorActive =
    wakeEnabled && micEnabled && !!config && (state === 'idle' || state === 'interrupted') && !voice.speaking;

  const detector = useWakeWord({
    active: detectorActive,
    config,
    sensitivity,
    onDetected,
  });

  const pressed = useRef(false);
  useEffect(() => {
    if (!voicePrefs || !micEnabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || pressed.current) return;
      if (!matchesShortcut(event, pttShortcut)) return;
      const target = event.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (typing && !(event.ctrlKey || event.altKey || event.metaKey)) return;
      event.preventDefault();
      pressed.current = true;
      // Push-to-talk always interrupts playback; the new request wins.
      stopSpeaking();
      transition({ type: 'interrupt' });
      transition({ type: 'listen' });
      const handled = emitVoiceCommand({ type: 'ptt-start' });
      if (!handled && location.pathname !== '/chat') void navigate('/chat');
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (!pressed.current) return;
      pressed.current = false;
      void event;
      emitVoiceCommand({ type: 'ptt-end' });
    };
    const onBlur = () => {
      if (!pressed.current) return;
      pressed.current = false;
      emitVoiceCommand({ type: 'ptt-end' });
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [location.pathname, micEnabled, navigate, pttShortcut, stopSpeaking, transition, voicePrefs]);

  const setMicEnabled = useCallback(
    async (enabled: boolean) => {
      await updatePrefs({ voice: { microphoneEnabled: enabled } });
      if (!enabled) {
        stopSpeaking();
        setState('disabled');
      } else {
        setState('idle');
      }
    },
    [stopSpeaking, updatePrefs],
  );

  const setWakeEnabled = useCallback(
    async (enabled: boolean) => {
      await updatePrefs({ voice: { wakeEnabled: enabled } });
      if (enabled) void loadConfig();
    },
    [loadConfig, updatePrefs],
  );

  const value = useMemo<VoiceActivationValue>(
    () => ({
      state,
      label: describeActivation(state, { wakeEnabled }),
      wakeState: wakeEnabled ? detector.state : 'off',
      wakeError: detector.error ?? configError,
      wakeReason: config?.reason ?? null,
      wakeEnabled,
      micEnabled,
      handsFree,
      pttShortcut,
      setMicEnabled,
      setWakeEnabled,
      refreshWakeConfig: loadConfig,
    }),
    [
      config?.reason,
      configError,
      detector.error,
      detector.state,
      handsFree,
      loadConfig,
      micEnabled,
      pttShortcut,
      setMicEnabled,
      setWakeEnabled,
      state,
      wakeEnabled,
    ],
  );

  return <VoiceActivationContext.Provider value={value}>{children}</VoiceActivationContext.Provider>;
}

export function useVoiceActivation(): VoiceActivationValue {
  const context = useContext(VoiceActivationContext);
  if (!context) throw new Error('useVoiceActivation must be used inside VoiceActivationProvider');
  return context;
}
