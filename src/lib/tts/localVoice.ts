/**
 * On-device neural voice (Kokoro 82M, ONNX, WebAssembly).
 *
 * Runs entirely in the renderer on the CPU: no API key, no account, and after
 * the model has been downloaded once it works offline from the browser cache.
 * Everything here is real inference — there is no canned audio.
 */
import type { LocalVoiceInfo } from '@shared/types';
import type { GenerateOptions } from 'kokoro-js';

export const LOCAL_MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
export const LOCAL_MODEL_LABEL = 'Kokoro 82M (quantised, CPU)';
/** Approximate one-time download of the quantised model + voices. */
export const LOCAL_MODEL_BYTES = 92 * 1024 * 1024;

/**
 * British voices ship with Kokoro. `bm_george` is the default: a deep,
 * measured male British voice that best matches the assistant character.
 */
export const LOCAL_VOICES: LocalVoiceInfo[] = [
  {
    id: 'bm_george',
    name: 'George',
    accent: 'British English',
    gender: 'male',
    description: 'Deep, calm British male. Default — measured, articulate, cinematic.',
  },
  {
    id: 'bm_fable',
    name: 'Fable',
    accent: 'British English',
    gender: 'male',
    description: 'British male with a lighter, more conversational delivery.',
  },
  {
    id: 'bm_lewis',
    name: 'Lewis',
    accent: 'British English',
    gender: 'male',
    description: 'British male, slightly darker and slower in character.',
  },
  {
    id: 'bf_emma',
    name: 'Emma',
    accent: 'British English',
    gender: 'female',
    description: 'British female; clear and composed.',
  },
  {
    id: 'bf_isabella',
    name: 'Isabella',
    accent: 'British English',
    gender: 'female',
    description: 'British female with a softer, warmer tone.',
  },
];

export type LocalVoiceStatus = 'unsupported' | 'idle' | 'loading' | 'ready' | 'error';

export interface LocalVoiceState {
  supported: boolean;
  status: LocalVoiceStatus;
  progress: number;
  detail: string | null;
  voiceId: string;
  /** Model was loaded successfully at least once in this session. */
  installed: boolean;
}

type Listener = (state: LocalVoiceState) => void;

const listeners = new Set<Listener>();

let state: LocalVoiceState = {
  supported: typeof window !== 'undefined' && 'AudioContext' in window,
  status: 'idle',
  progress: 0,
  detail: null,
  voiceId: LOCAL_VOICES[0].id,
  installed: false,
};

type KokoroInstance = import('kokoro-js').KokoroTTS;
let instance: KokoroInstance | null = null;
let loading: Promise<KokoroInstance> | null = null;

function emit(patch: Partial<LocalVoiceState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener(state);
}

export function getLocalVoiceState(): LocalVoiceState {
  return state;
}

export function subscribeLocalVoice(listener: Listener): () => void {
  listeners.add(listener);
  listener(state);
  return () => listeners.delete(listener);
}

/** Remember which British voice the operator selected this session. */
export function setLocalVoiceId(voiceId: string): void {
  if (!LOCAL_VOICES.some((voice) => voice.id === voiceId)) return;
  emit({ voiceId });
}

export function localVoiceName(voiceId: string): string {
  const voice = LOCAL_VOICES.find((entry) => entry.id === voiceId);
  return voice ? `${voice.name} · ${voice.name === 'George' ? 'British' : voice.accent}` : voiceId;
}

function describeProgress(payload: unknown): number {
  if (!payload || typeof payload !== 'object') return state.progress;
  const data = payload as { progress?: number; status?: string; file?: string };
  if (data.status === 'done') return Math.max(state.progress, 96);
  if (typeof data.progress === 'number' && Number.isFinite(data.progress)) {
    return Math.min(95, Math.max(state.progress, Math.round(data.progress)));
  }
  return state.progress;
}

/**
 * Download (once) and initialise the model. Concurrent callers share one
 * promise so a double-click cannot start two 90 MB downloads.
 */
export function loadLocalVoice(): Promise<KokoroInstance> {
  if (instance) return Promise.resolve(instance);
  if (loading) return loading;
  if (!state.supported) {
    emit({ status: 'unsupported', detail: 'This browser cannot run WebAssembly audio.' });
    return Promise.reject(new Error('This browser cannot run the local voice engine.'));
  }

  emit({ status: 'loading', progress: 0, detail: 'Downloading the local voice model (one time)…' });
  loading = (async () => {
    const { KokoroTTS } = await import('kokoro-js');
    const tts = await KokoroTTS.from_pretrained(LOCAL_MODEL, {
      dtype: 'q8',
      // CPU/WASM is deliberate: every Windows machine has it, and the
      // quantised 82M model is fast enough for conversational speech.
      device: 'wasm',
      progress_callback: (payload: unknown) => {
        const progress = describeProgress(payload);
        if (progress !== state.progress) emit({ progress });
      },
    });
    instance = tts;
    emit({
      status: 'ready',
      progress: 100,
      installed: true,
      detail: 'Local neural voice ready — runs on this device, works offline.',
    });
    return tts;
  })()
    .catch((error: unknown) => {
      const message = (error as Error)?.message || 'The local voice model could not be loaded.';
      emit({ status: 'error', detail: message });
      throw error;
    })
    .finally(() => {
      loading = null;
    });

  return loading;
}

export interface LocalAudio {
  samples: Float32Array;
  sampleRate: number;
}

/** Synthesise one chunk on-device. Throws when the engine is unavailable. */
export async function synthesizeLocal(
  text: string,
  options: { voiceId?: string; speed?: number } = {},
): Promise<LocalAudio> {
  const tts = await loadLocalVoice();
  const voice = LOCAL_VOICES.some((entry) => entry.id === options.voiceId)
    ? (options.voiceId as string)
    : state.voiceId;
  const speed = Math.min(1.5, Math.max(0.6, options.speed ?? 1));
  const audio = await tts.generate(text, { voice: voice as GenerateOptions['voice'], speed });
  // Kokoro always emits 24 kHz mono; the rate comes back with the audio but a
  // missing value must never reach the scheduler as NaN (that would play the
  // buffer at the device rate and both speed it up and shift its pitch).
  const rate = Number((audio as { sampling_rate?: number }).sampling_rate);
  return {
    samples: audio.audio as Float32Array,
    sampleRate: Number.isFinite(rate) && rate >= 8000 ? rate : 24_000,
  };
}

/** Release the model (used when the operator switches back to another engine). */
export function unloadLocalVoice(): void {
  instance = null;
  emit({ status: 'idle', installed: false, detail: null, progress: 0 });
}
