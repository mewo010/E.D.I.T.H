/**
 * Voice I/O.
 *
 * Recognition: browser Web Speech API (Chromium only, no background listening).
 *
 * Synthesis: a provider-aware engine. Saved preferences choose between a
 * neural provider (OpenAI speech or ElevenLabs, synthesised server-side so the
 * key never reaches the browser) and the local browser voice. Replies are
 * normalised for speech, split into sentence chunks, and streamed: the next
 * chunk is fetched while the current one plays, so speech starts long before
 * the whole answer exists and can be interrupted instantly.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SpeechChunk } from '../lib/api';
import { speakChunk } from '../lib/api';
import { browserStyleModulation, normalizeForSpeech, pickBrowserVoice, splitForSpeech } from '@shared/speech';
import type { VoicePrefs, VoiceStyle } from '@shared/types';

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
  /** Keep the microphone open between utterances (hands-free conversations). */
  continuous?: boolean;
  /** Raw SpeechRecognition error code, so callers can react to fatal ones. */
  onError?: (code: string) => void;
}): RecognitionState {
  const { lang, onFinal, onInterim, onStart, onEnd, continuous = false, onError } = options;
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const handlersRef = useRef({ onFinal, onInterim, onStart, onEnd, onError });
  handlersRef.current = { onFinal, onInterim, onStart, onEnd, onError };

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
        handlersRef.current.onError?.(event.error);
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
      recognition.continuous = continuous;
      recognition.start();
    } catch (err) {
      // InvalidStateError fires if start() is called twice; ignore it.
      if ((err as Error).name !== 'InvalidStateError') {
        setError((err as Error).message);
      }
    }
  }, [continuous, ensure, lang]);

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

// ── Synthesis ─────────────────────────────────────────────────────────────

/** @deprecated Use `normalizeForSpeech` from `@shared/speech`; kept for callers. */
export function speechFriendly(text: string): string {
  return normalizeForSpeech(text);
}

export interface SynthesisState {
  /** Any engine can speak (browser voice or a configured neural provider). */
  supported: boolean;
  browserSupported: boolean;
  /** At least one neural provider has a key on the server. */
  neuralReady: boolean;
  /** Engine used by the most recent utterance. */
  engineInUse: 'neural' | 'browser' | null;
  voices: SpeechSynthesisVoice[];
  speaking: boolean;
  paused: boolean;
  activeVoiceName: string | null;
  /** Non-fatal problem from the last attempt (e.g. provider failure + fallback). */
  lastError: string | null;
  speak: (text: string, prefs: VoicePrefs, onDone?: () => void, style?: VoiceStyle) => void;
  stop: () => void;
  pause: () => void;
  resume: () => void;
  clearError: () => void;
}

const CHUNK_CHARS = 380;

function clampRate(value: number): number {
  return Number.isFinite(value) ? Math.min(2, Math.max(0.5, value)) : 1;
}

export function useSpeechSynthesis(config: { neuralReady?: boolean } = {}): SynthesisState {
  const neuralReady = Boolean(config.neuralReady);
  const browserSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [speaking, setSpeaking] = useState(false);
  const [paused, setPaused] = useState(false);
  const [activeVoiceName, setActiveVoiceName] = useState<string | null>(null);
  const [engineInUse, setEngineInUse] = useState<'neural' | 'browser' | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);

  // Invalidates callbacks of a cancelled utterance: speechSynthesis.cancel()
  // still fires 'end' on the old one, which must not resume listening early.
  const utteranceSeq = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const audioDoneRef = useRef<(() => void) | null>(null);
  const neuralReadyRef = useRef(neuralReady);
  neuralReadyRef.current = neuralReady;

  useEffect(() => {
    if (!browserSupported) return;
    const load = () => setVoices(window.speechSynthesis.getVoices());
    load();
    window.speechSynthesis.addEventListener('voiceschanged', load);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', load);
      window.speechSynthesis.cancel();
    };
  }, [browserSupported]);

  const teardownPlayback = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.src = '';
      audioRef.current = null;
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    audioDoneRef.current?.();
    audioDoneRef.current = null;
    if (browserSupported) window.speechSynthesis.cancel();
    setPaused(false);
  }, [browserSupported]);

  const playAudio = useCallback(
    (chunk: SpeechChunk, prefs: VoicePrefs) =>
      new Promise<void>((resolve) => {
        const url = URL.createObjectURL(chunk.blob);
        objectUrlRef.current = url;
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.volume = Math.min(1, Math.max(0, Number.isFinite(prefs.volume) ? prefs.volume : 1));
        // Providers that apply speed themselves are played at natural rate.
        audio.playbackRate = chunk.speedApplied ? 1 : clampRate(prefs.rate);
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          audioDoneRef.current = null;
          if (objectUrlRef.current === url) {
            URL.revokeObjectURL(url);
            objectUrlRef.current = null;
          }
          if (audioRef.current === audio) audioRef.current = null;
          resolve();
        };
        audioDoneRef.current = finish;
        audio.onended = finish;
        audio.onerror = () => {
          setLastError('The generated audio could not be played.');
          finish();
        };
        void audio.play().catch((error: unknown) => {
          setLastError(`Audio playback was blocked: ${(error as Error).message}`);
          finish();
        });
      }),
    [],
  );

  const speakWithBrowser = useCallback(
    (text: string, prefs: VoicePrefs, onDone: (() => void) | undefined, style: VoiceStyle, seq: number) => {
      if (!browserSupported || !text.trim()) {
        onDone?.();
        return;
      }
      const modulation = browserStyleModulation(style);
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = prefs.language || 'en-GB';
      utterance.rate = clampRate(prefs.rate * modulation.rate);
      utterance.pitch = Math.min(2, Math.max(0, prefs.pitch * modulation.pitch));
      utterance.volume = Math.min(1, Math.max(0, prefs.volume * modulation.volume));
      const available = window.speechSynthesis.getVoices();
      const chosen = pickBrowserVoice(available, prefs.voiceURI, utterance.lang);
      if (chosen) utterance.voice = chosen;
      setEngineInUse('browser');
      utterance.onstart = () => {
        if (seq !== utteranceSeq.current) return;
        setSpeaking(true);
        setActiveVoiceName(chosen?.name ?? null);
      };
      utterance.onend = () => {
        if (seq !== utteranceSeq.current) return;
        setSpeaking(false);
        setPaused(false);
        setActiveVoiceName(null);
        onDone?.();
      };
      utterance.onerror = () => {
        if (seq !== utteranceSeq.current) return;
        setSpeaking(false);
        setPaused(false);
        onDone?.();
      };
      window.speechSynthesis.speak(utterance);
    },
    [browserSupported],
  );

  const speak = useCallback(
    (text: string, prefs: VoicePrefs, onDone?: () => void, style?: VoiceStyle) => {
      const seq = ++utteranceSeq.current;
      teardownPlayback();
      setLastError(null);

      const normalized = normalizeForSpeech(text);
      if (!normalized) {
        onDone?.();
        return;
      }
      const chosenStyle: VoiceStyle = style ?? prefs.style ?? 'calm';
      const wantsNeural = prefs.engine !== 'browser' && neuralReadyRef.current;

      if (!wantsNeural) {
        if (prefs.engine === 'neural' && !neuralReadyRef.current) {
          setLastError('No neural voice provider is configured — using the system voice.');
        }
        speakWithBrowser(normalized, prefs, onDone, chosenStyle, seq);
        return;
      }

      setEngineInUse('neural');
      setActiveVoiceName(prefs.neuralVoiceId ?? prefs.provider);
      const chunks = prefs.streamChunks ? splitForSpeech(normalized, CHUNK_CHARS) : [normalized];
      const controller = new AbortController();
      abortRef.current = controller;
      setSpeaking(true);

      const fetchChunk = (index: number) =>
        speakChunk(
          {
            text: chunks[index],
            style: chosenStyle,
            provider: prefs.provider,
            voiceId: prefs.neuralVoiceId,
            speed: clampRate(prefs.rate),
          },
          controller.signal,
        );

      void (async () => {
        let pending: Promise<SpeechChunk> = fetchChunk(0);
        for (let index = 0; index < chunks.length; index++) {
          let chunk: SpeechChunk;
          try {
            chunk = await pending;
          } catch (error) {
            if (controller.signal.aborted || seq !== utteranceSeq.current) return;
            const message = (error as Error).message || 'Neural speech failed.';
            setLastError(`${message} Falling back to the system voice.`);
            const remaining = chunks.slice(index).join(' ');
            speakWithBrowser(remaining, prefs, onDone, chosenStyle, seq);
            return;
          }
          if (seq !== utteranceSeq.current) return;

          // Begin synthesising the next chunk before playing this one.
          const next = index + 1 < chunks.length ? fetchChunk(index + 1) : null;
          if (next) next.catch(() => undefined);

          await playAudio(chunk, prefs);
          if (seq !== utteranceSeq.current) return;
          if (!next) break;
          pending = next;
        }
        setSpeaking(false);
        setPaused(false);
        setActiveVoiceName(null);
        onDone?.();
      })();
    },
    [playAudio, speakWithBrowser, teardownPlayback],
  );

  const stop = useCallback(() => {
    utteranceSeq.current += 1;
    teardownPlayback();
    setSpeaking(false);
    setActiveVoiceName(null);
  }, [teardownPlayback]);

  const pause = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      setPaused(true);
      return;
    }
    if (browserSupported) {
      window.speechSynthesis.pause();
      setPaused(true);
    }
  }, [browserSupported]);

  const resume = useCallback(() => {
    if (audioRef.current) {
      void audioRef.current.play().catch(() => undefined);
      setPaused(false);
      return;
    }
    if (browserSupported) {
      window.speechSynthesis.resume();
      setPaused(false);
    }
  }, [browserSupported]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
      if (browserSupported) window.speechSynthesis.cancel();
    };
  }, [browserSupported]);

  return {
    supported: browserSupported || neuralReady,
    browserSupported,
    neuralReady,
    engineInUse,
    voices,
    speaking,
    paused,
    activeVoiceName,
    lastError,
    speak,
    stop,
    pause,
    resume,
    clearError: () => setLastError(null),
  };
}
