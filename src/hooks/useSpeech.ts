/**
 * Voice I/O built on the browser Web Speech APIs.
 *
 * Reality check (surfaced in the UI): recognition is only available in
 * Chromium-family browsers and requires a secure context + microphone
 * permission. Firefox has no SpeechRecognition implementation. E.D.I.T.H.
 * never claims background/always-on listening — recognition only runs while
 * the user explicitly starts it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { VoicePrefs } from '@shared/types';

// Minimal typings for the vendor-prefixed Web Speech API.
interface SpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}
interface SpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternative;
}
interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: { length: number; [index: number]: SpeechRecognitionResult };
}
interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
  message?: string;
}
interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
}
type RecognitionCtor = new () => SpeechRecognitionLike;

function getRecognitionCtor(): RecognitionCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export interface RecognitionState {
  supported: boolean;
  listening: boolean;
  interim: string;
  error: string | null;
  start: () => void;
  stop: () => void;
  cancel: () => void;
  clearError: () => void;
}

export function useSpeechRecognition(options: {
  lang: string;
  onFinal: (text: string) => void;
  onInterim?: (text: string) => void;
  onStart?: () => void;
  onEnd?: () => void;
}): RecognitionState {
  const { lang, onFinal, onInterim, onStart, onEnd } = options;
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const handlersRef = useRef({ onFinal, onInterim, onStart, onEnd });
  handlersRef.current = { onFinal, onInterim, onStart, onEnd };

  const supported = useMemo(() => getRecognitionCtor() !== null, []);

  const ensure = useCallback((): SpeechRecognitionLike | null => {
    const Ctor = getRecognitionCtor();
    if (!Ctor) return null;
    if (!recognitionRef.current) {
      const recognition = new Ctor();
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      recognition.onstart = () => {
        setListening(true);
        setError(null);
        handlersRef.current.onStart?.();
      };
      recognition.onresult = (event) => {
        let finalText = '';
        let interimText = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const transcript = result[0]?.transcript ?? '';
          if (result.isFinal) finalText += transcript;
          else interimText += transcript;
        }
        if (interimText) {
          setInterim(interimText);
          handlersRef.current.onInterim?.(interimText);
        }
        if (finalText.trim()) {
          setInterim('');
          handlersRef.current.onFinal(finalText.trim());
        }
      };
      recognition.onerror = (event) => {
        const messages: Record<string, string> = {
          'not-allowed': 'Microphone permission denied. Enable it in your browser settings.',
          'service-not-allowed': 'Speech service blocked by the browser.',
          'no-speech': 'No speech detected. Try again closer to the microphone.',
          'audio-capture': 'No microphone was found.',
          network: 'Speech recognition needs a network connection in this browser.',
          aborted: '',
        };
        const message = messages[event.error] ?? `Speech recognition error: ${event.error}`;
        if (message) setError(message);
        setListening(false);
      };
      recognition.onend = () => {
        setListening(false);
        setInterim('');
        handlersRef.current.onEnd?.();
      };
      recognitionRef.current = recognition;
    }
    return recognitionRef.current;
  }, []);

  const start = useCallback(() => {
    const recognition = ensure();
    if (!recognition) {
      setError('Speech recognition is not supported in this browser. Chrome, Edge or a Chromium-based browser is required.');
      return;
    }
    try {
      recognition.lang = lang;
      recognition.start();
    } catch (err) {
      // InvalidStateError fires if start() is called twice; ignore it.
      if ((err as Error).name !== 'InvalidStateError') {
        setError((err as Error).message);
      }
    }
  }, [ensure, lang]);

  const stop = useCallback(() => {
    recognitionRef.current?.stop();
  }, []);

  const cancel = useCallback(() => {
    recognitionRef.current?.abort();
    setInterim('');
    setListening(false);
  }, []);

  useEffect(() => {
    return () => {
      recognitionRef.current?.abort();
      recognitionRef.current = null;
    };
  }, []);

  return { supported, listening, interim, error, start, stop, cancel, clearError: () => setError(null) };
}

export interface SynthesisState {
  supported: boolean;
  voices: SpeechSynthesisVoice[];
  speaking: boolean;
  paused: boolean;
  speak: (text: string, prefs: VoicePrefs) => void;
  stop: () => void;
  pause: () => void;
  resume: () => void;
  activeVoiceName: string | null;
}

/** Strip Markdown so spoken output stays natural. */
export function speechFriendly(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_>]/g, '')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 4000);
}

export function useSpeechSynthesis(): SynthesisState {
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [speaking, setSpeaking] = useState(false);
  const [paused, setPaused] = useState(false);
  const [activeVoiceName, setActiveVoiceName] = useState<string | null>(null);

  useEffect(() => {
    if (!supported) return;
    const load = () => setVoices(window.speechSynthesis.getVoices());
    load();
    window.speechSynthesis.addEventListener('voiceschanged', load);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', load);
      window.speechSynthesis.cancel();
    };
  }, [supported]);

  const speak = useCallback(
    (text: string, prefs: VoicePrefs) => {
      if (!supported || !text.trim()) return;
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(speechFriendly(text));
      utterance.lang = prefs.language || 'en-US';
      utterance.rate = Math.min(2, Math.max(0.5, prefs.rate));
      utterance.pitch = Math.min(2, Math.max(0, prefs.pitch));
      const available = window.speechSynthesis.getVoices();
      const chosen =
        available.find((v) => v.voiceURI === prefs.voiceURI) ??
        available.find((v) => v.lang === prefs.language && v.localService) ??
        available.find((v) => v.lang.startsWith(prefs.language.split('-')[0]));
      if (chosen) utterance.voice = chosen;
      utterance.onstart = () => {
        setSpeaking(true);
        setActiveVoiceName(chosen?.name ?? null);
      };
      utterance.onend = () => {
        setSpeaking(false);
        setPaused(false);
        setActiveVoiceName(null);
      };
      utterance.onerror = () => {
        setSpeaking(false);
        setPaused(false);
      };
      window.speechSynthesis.speak(utterance);
    },
    [supported],
  );

  const stop = useCallback(() => {
    if (!supported) return;
    window.speechSynthesis.cancel();
    setSpeaking(false);
    setPaused(false);
  }, [supported]);

  const pause = useCallback(() => {
    if (!supported) return;
    window.speechSynthesis.pause();
    setPaused(true);
  }, [supported]);

  const resume = useCallback(() => {
    if (!supported) return;
    window.speechSynthesis.resume();
    setPaused(false);
  }, [supported]);

  return { supported, voices, speaking, paused, speak, stop, pause, resume, activeVoiceName };
}
