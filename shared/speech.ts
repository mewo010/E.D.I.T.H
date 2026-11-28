/**
 * Text preparation for speech synthesis.
 *
 * Shared by the client (before a line is spoken) and covered by unit tests.
 * The goal is to remove Markdown scaffolding and expand the few constructs
 * that text-to-speech engines read badly, without rewriting the sentence.
 * Numbers are deliberately left as digits: modern neural voices read "1,240"
 * and "18%" correctly, while spelling them out here would break other cases.
 */
import type { VoiceStyle } from './types.js';

export const SPEECH_STYLES: VoiceStyle[] = ['calm', 'info', 'success', 'warning', 'urgent'];

const ABBREVIATIONS: Array<[RegExp, string]> = [
  [/\be\.g\./gi, 'for example'],
  [/\bi\.e\./gi, 'that is'],
  [/\betc\.?/gi, 'et cetera'],
  [/\bvs\.?/gi, 'versus'],
  [/\bapprox\./gi, 'approximately'],
  [/\bw\/o\b/gi, 'without'],
  [/\bw\//gi, 'with'],
  [/\bdept\./gi, 'department'],
  [/\bfig\./gi, 'figure'],
  [/(?<=\b[A-Z])\.(?=[A-Z]\.)/g, ''], // U.S. → US
  [/\s*&\s*/g, ' and '],
  [/\s*→\s*/g, ' to '],
  [/\s*≤\s*/g, ' less than or equal to '],
  [/\s*≥\s*/g, ' greater than or equal to '],
];

const UNITS: Array<[RegExp, string]> = [
  [/\b(\d+(?:\.\d+)?)\s?GB\b/g, '$1 gigabytes'],
  [/\b(\d+(?:\.\d+)?)\s?MB\b/g, '$1 megabytes'],
  [/\b(\d+(?:\.\d+)?)\s?KB\b/g, '$1 kilobytes'],
  [/\b(\d+(?:\.\d+)?)\s?TB\b/g, '$1 terabytes'],
  [/\b(\d+(?:\.\d+)?)\s?GHz\b/g, '$1 gigahertz'],
  [/\b(\d+(?:\.\d+)?)\s?MHz\b/g, '$1 megahertz'],
  [/\b(\d+(?:\.\d+)?)\s?ms\b/g, '$1 milliseconds'],
  [/\b(\d+(?:\.\d+)?)\s?kg\b/g, '$1 kilograms'],
  [/\b(\d+(?:\.\d+)?)\s?km\b/g, '$1 kilometres'],
];

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** `2026-11-26` → `26 November 2026`. Invalid dates are left untouched. */
export function expandIsoDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return iso;
  return `${day} ${MONTHS[month - 1]} ${match[1]}`;
}

/** `14:05` → `2:05 pm`; already-12-hour or out-of-range values are untouched. */
export function expandClockTime(time: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match) return time;
  const hours = Number(match[1]);
  const minutes = match[2];
  if (hours > 23) return time;
  const suffix = hours < 12 ? 'am' : 'pm';
  const twelve = hours % 12 === 0 ? 12 : hours % 12;
  return `${twelve}:${minutes} ${suffix}`;
}

/**
 * Acronyms and units that a general-purpose G2P model tends to pronounce as a
 * word ("cup" for CPU) rather than letter by letter. Spacing the capitals is
 * the reliable way to get "C P U" from both Kokoro and the system voices.
 */
const LETTER_WORDS = new Set([
  'AI',
  'API',
  'APIs',
  'BIOS',
  'CLI',
  'CPU',
  'CPUs',
  'CSS',
  'DNS',
  'GPU',
  'GPUs',
  'HTML',
  'HTTP',
  'HTTPS',
  'IP',
  'JSON',
  'LAN',
  'LLM',
  'MAC',
  'OS',
  'PC',
  'RAM',
  'SQL',
  'SSD',
  'SSH',
  'TTS',
  'UI',
  'URL',
  'USB',
  'VPN',
  'WAN',
  'Wi-Fi',
]);

export function expandTechnical(text: string): string {
  let out = text;
  out = out.replace(/\b([A-Z]{2,5})s\b/g, (match, letters: string) =>
    LETTER_WORDS.has(`${letters}s`) ? `${letters.split('').join(' ')}s` : match,
  );
  out = out.replace(/\b([A-Z]{2,5})\b/g, (match) =>
    LETTER_WORDS.has(match) ? match.split('').join(' ') : match,
  );
  out = out.replace(/\bWi\s?Fi\b/gi, 'why fye');
  return out;
}

const ORDINALS: Record<string, string> = {
  '1st': 'first',
  '2nd': 'second',
  '3rd': 'third',
  '4th': 'fourth',
  '5th': 'fifth',
  '6th': 'sixth',
  '7th': 'seventh',
  '8th': 'eighth',
  '9th': 'ninth',
  '10th': 'tenth',
  '11th': 'eleventh',
  '12th': 'twelfth',
};

/** Only small ordinals are spelled out; larger ones read correctly as digits. */
export function expandOrdinals(text: string): string {
  return text.replace(/\b(1[0-2]th|[1-9](?:st|nd|rd|th))\b/gi, (match) => {
    const key = match.toLowerCase();
    return ORDINALS[key] ?? match;
  });
}

/**
 * File paths are read segment by segment instead of as one unbroken token:
 * `C:\Users\me\app.ts` becomes "C colon Users me app dot T S".
 */
export function expandPaths(text: string): string {
  // Only tokens that look like paths (a drive or at least one separator
  // between name segments) are rewritten, so prose is left alone.
  return text.replace(
    /(^|[\s("'`])((?:[A-Za-z]:)?[\\/]?[\w.@-]+(?:[\\/][\w.@-]+)+)/g,
    (_match, prefix: string, path: string) => {
      const spoken = path
        .replace(/([A-Za-z]):[\\/]/g, '$1 colon ')
        .replace(/[\\/]+/g, ' slash ')
        .replace(/\s+/g, ' ')
        .trim();
      return `${prefix}${spoken}`;
    },
  );
}

function expandArithmetic(text: string): string {
  return text
    .replace(/(\d)\s*\+\s*(\d)/g, '$1 plus $2')
    .replace(/(\d)\s*=\s*(\d)/g, '$1 equals $2')
    .replace(/(\d)\s*×\s*(\d)/g, '$1 times $2')
    .replace(/(\d)\s*÷\s*(\d)/g, '$1 divided by $2');
}

function expandCurrencyAndUnits(text: string): string {
  let out = text
    .replace(/\$\s?(\d[\d,]*(?:\.\d+)?)/g, '$1 dollars')
    .replace(/£\s?(\d[\d,]*(?:\.\d+)?)/g, '$1 pounds')
    .replace(/€\s?(\d[\d,]*(?:\.\d+)?)/g, '$1 euros');
  for (const [pattern, replacement] of UNITS) out = out.replace(pattern, replacement);
  return out;
}

/**
 * Strip Markdown, expand dates/times/units, and produce one natural line of
 * prose. Code blocks are summarised rather than read aloud.
 */
export function normalizeForSpeech(text: string, max = 4000): string {
  if (!text) return '';
  let out = text;

  out = out.replace(/```[\s\S]*?```/g, ' Code block omitted. ');
  out = out.replace(/`([^`]+)`/g, '$1');
  out = out.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1');
  out = out.replace(/\bhttps?:\/\/\S+/g, 'link');
  out = out.replace(/<[^>]+>/g, ' ');

  out = out.replace(/^#{1,6}\s+/gm, '');
  out = out.replace(/^\s*>\s?/gm, '');
  out = out.replace(/^\s*[-*+]\s+/gm, '');
  out = out.replace(/^\s*\d+[.)]\s+/gm, '');
  out = out.replace(/\|/g, ' ');

  // Sentence punctuation at line boundaries keeps list items from running on.
  out = out.replace(/\n{2,}/g, '. ');
  out = out.replace(/\n/g, '. ');

  out = out.replace(/[*_~]/g, '');
  out = out.replace(/\s+/g, ' ').trim();
  out = out.replace(/(?:\.\s*){3,}/g, '. ');
  out = out.replace(/\.\s*\./g, '.');

  out = out.replace(/\bv(\d+(?:\.\d+){1,3})\b/gi, 'version $1');
  for (const [pattern, replacement] of ABBREVIATIONS) out = out.replace(pattern, replacement);
  out = expandTechnical(out);
  out = expandOrdinals(out);
  out = expandPaths(out);
  out = out.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ');

  out = out.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (match) => expandIsoDate(match));
  out = out.replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g, (match) => expandClockTime(match));
  out = out.replace(/\b(\d+(?:\.\d+)?)\s?%/g, '$1 percent');
  out = expandCurrencyAndUnits(out);
  out = expandArithmetic(out);

  // Common file extensions are spelled out so the voice does not skip the dot.
  out = out.replace(/\.(tsx|ts|jsx|js|json|md|css|html|py|rs|toml|yml|yaml)\b/gi, (_m, ext: string) => {
    return ` dot ${ext.toUpperCase()}`;
  });

  out = out.replace(/\s+/g, ' ').trim();
  // Text that was only formatting (bullets, rules, blank lines) is silent.
  if (!/[A-Za-z0-9]/.test(out)) return '';
  return out.slice(0, max);
}

/**
 * Split spoken text into utterance-sized chunks so playback can begin while
 * the rest is still being synthesised. Sentence boundaries are preferred;
 * overly long sentences fall back to commas and finally a hard cut.
 */
export function splitForSpeech(text: string, maxChars = 400): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const sentences = splitSentences(clean);
  const chunks: string[] = [];
  let current = '';

  const pushCurrent = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };

  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      pushCurrent();
      for (const piece of splitLongSentence(sentence, maxChars)) chunks.push(piece);
      continue;
    }
    if ((current + ' ' + sentence).trim().length > maxChars) pushCurrent();
    current = `${current} ${sentence}`.trim();
  }
  pushCurrent();
  return chunks;
}

const NON_TERMINAL = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'sr',
  'jr',
  'st',
  'vs',
  'etc',
  'e.g',
  'i.e',
  'approx',
  'fig',
  'dept',
  'no',
]);

function splitSentences(text: string): string[] {
  const parts = text.split(/(?<=[.!?])\s+/);
  const out: string[] = [];
  for (const part of parts) {
    const previous = out[out.length - 1];
    const lastWord = previous?.match(/([A-Za-z.]+)\.$/)?.[1]?.toLowerCase();
    // Re-attach a fragment that only ended because of an abbreviation, a
    // single-letter initial or a decimal number.
    if (previous && (lastWord === undefined || NON_TERMINAL.has(lastWord) || /\b\d+$/.test(previous))) {
      out[out.length - 1] = `${previous} ${part}`;
    } else {
      out.push(part);
    }
  }
  return out;
}

function splitLongSentence(sentence: string, maxChars: number): string[] {
  const pieces: string[] = [];
  let current = '';
  for (const clause of sentence.split(/(?<=[,;:])\s+/)) {
    if (clause.length > maxChars) {
      if (current.trim()) pieces.push(current.trim());
      current = '';
      // Wrap on word boundaries so a hard split never cuts a word in half.
      let line = '';
      for (const word of clause.split(/\s+/)) {
        if ((line + ' ' + word).trim().length > maxChars) {
          if (line.trim()) pieces.push(line.trim());
          line = word;
        } else {
          line = `${line} ${word}`.trim();
        }
      }
      if (line.trim()) pieces.push(line.trim());
      continue;
    }
    if ((current + ' ' + clause).trim().length > maxChars) {
      if (current.trim()) pieces.push(current.trim());
      current = clause;
    } else {
      current = `${current} ${clause}`.trim();
    }
  }
  if (current.trim()) pieces.push(current.trim());
  return pieces.filter(Boolean);
}

/**
 * Browser-engine modulation per delivery style. Neural providers receive a
 * proper style profile server-side; this only shapes the fallback voice.
 */
/**
 * Delivery profiles for the on-device neural engine. Kotoro exposes speed and
 * a fixed voice timbre, so a style changes pace, pause length and emphasis
 * punctuation — never the identity of the voice.
 */
export interface LocalStyleProfile {
  id: VoiceStyle;
  label: string;
  speed: number;
  pauseScale: number;
  /** True when the style benefits from clearer sentence breaks. */
  deliberate: boolean;
}

export const LOCAL_STYLE_PROFILES: Record<VoiceStyle, LocalStyleProfile> = {
  calm: { id: 'calm', label: 'Calm', speed: 0.97, pauseScale: 1.15, deliberate: false },
  info: { id: 'info', label: 'Informative', speed: 1, pauseScale: 1, deliberate: false },
  success: { id: 'success', label: 'Confident', speed: 1.03, pauseScale: 0.85, deliberate: false },
  warning: { id: 'warning', label: 'Warning', speed: 0.94, pauseScale: 1.3, deliberate: true },
  urgent: { id: 'urgent', label: 'Urgent', speed: 1.07, pauseScale: 0.7, deliberate: false },
};

export function localStyle(style: VoiceStyle | undefined): LocalStyleProfile {
  return LOCAL_STYLE_PROFILES[(style as VoiceStyle) ?? 'calm'] ?? LOCAL_STYLE_PROFILES.calm;
}

/**
 * One chunk of the spoken timeline. `pauseAfterMs` is inserted by the audio
 * scheduler, which is what removes the dead air between generated chunks.
 */
export interface SpeechSegment {
  text: string;
  pauseAfterMs: number;
  style: VoiceStyle;
  speed: number;
}

export interface SpeechPlanOptions {
  style?: VoiceStyle;
  /** Hard cap per generation request; smaller chunks start sooner. */
  maxChars?: number;
  /** Base inter-sentence silence in milliseconds. */
  pauseMs?: number;
  /** When false the whole reply is one segment. */
  streaming?: boolean;
}

/**
 * Build the exact sequence of generation requests and the silence between
 * them. Comma/semicolon boundaries become a shorter pause than full stops, so
 * delivery keeps a natural rhythm instead of a uniform gap between blobs.
 */
export function planSpeech(text: string, options: SpeechPlanOptions = {}): SpeechSegment[] {
  const style = options.style ?? 'calm';
  const profile = localStyle(style);
  const pause = Math.max(0, options.pauseMs ?? 140) * profile.pauseScale;
  const maxChars = Math.max(80, options.maxChars ?? 420);
  const streaming = options.streaming !== false;
  const speed = profile.speed;

  const normalized = normalizeForSpeech(text);
  if (!normalized) return [];
  if (!streaming) return [{ text: normalized, pauseAfterMs: 0, style, speed }];

  // One generation request per sentence: that is what gives Kokoro natural
  // sentence pauses instead of long merged paragraphs. Only an oversized
  // sentence is split further.
  const pieces = normalized
    .split(/(?<=[.!?])\s+/)
    .flatMap((sentence) => (sentence.length > maxChars ? splitForSpeech(sentence, maxChars) : [sentence]))
    .map((piece) => piece.trim())
    .filter(Boolean);
  return pieces.map((piece, index) => {
    const isLast = index === pieces.length - 1;
    const endsWithClause = /[,;:]\s*$/.test(piece);
    const pauseAfter = isLast ? 0 : endsWithClause ? pause * 0.55 : pause;
    const spoken = profile.deliberate ? piece.replace(/,(\s+)/g, ',$1') : piece;
    return { text: spoken, pauseAfterMs: Math.round(pauseAfter), style, speed };
  });
}

/**
 * Rate changes a style is allowed to make on the system voice. Pitch is
 * deliberately absent: shifting `SpeechSynthesisUtterance.pitch` changes the
 * timbre of the voice (it is not a natural emphasis), so a style must never
 * touch it. Pitch comes from the operator and nowhere else.
 */
export function browserStyleModulation(style: VoiceStyle): { rate: number; pitch: number; volume: number } {
  switch (style) {
    case 'warning':
      return { rate: 0.94, pitch: 1, volume: 1 };
    case 'urgent':
      return { rate: 1.08, pitch: 1, volume: 1 };
    case 'success':
      return { rate: 1.02, pitch: 1, volume: 1 };
    case 'info':
      return { rate: 1, pitch: 1, volume: 1 };
    case 'calm':
    default:
      return { rate: 0.97, pitch: 1, volume: 1 };
  }
}

/**
 * One definition of what a valid speaking rate is, shared by every engine.
 *
 * The operator's slider is the only speed control. A rate saved as a
 * percentage by an older build (100, 120) is normalised instead of being
 * clamped to the ceiling, which is what made speech sound like a tape on
 * fast-forward.
 */
export const SPEECH_RATE_MIN = 0.6;
export const SPEECH_RATE_MAX = 1.5;

export function clampSpeechRate(rate: unknown): number {
  const value = typeof rate === 'number' && Number.isFinite(rate) ? rate : 1;
  const normalised = value > 4 ? value / 100 : value;
  return Math.min(SPEECH_RATE_MAX, Math.max(SPEECH_RATE_MIN, normalised));
}

/** Pitch is only ever the operator's, clamped to what browsers accept sanely. */
export function clampSpeechPitch(pitch: unknown): number {
  const value = typeof pitch === 'number' && Number.isFinite(pitch) ? pitch : 1;
  return Math.min(1.6, Math.max(0.4, value));
}

/**
 * The exact speed the on-device (Kokoro) engine is asked for. Kokoro's
 * `speed` parameter changes duration only — the voice keeps its pitch — so
 * the style may nudge it a few percent on top of the operator's rate.
 */
export function localSpeechSpeed(rate: unknown, style?: VoiceStyle): number {
  const base = clampSpeechRate(rate) * localStyle(style).speed;
  return Math.min(SPEECH_RATE_MAX, Math.max(SPEECH_RATE_MIN, Number(base.toFixed(3))));
}

/** Final parameters for a system-voice utterance, from one place. */
export function browserVoiceParams(
  prefs: { rate: number; pitch: number; volume: number },
  style: VoiceStyle,
): { rate: number; pitch: number; volume: number } {
  const modulation = browserStyleModulation(style);
  const volume = Number.isFinite(prefs.volume) ? prefs.volume : 1;
  return {
    rate: clampSpeechRate(clampSpeechRate(prefs.rate) * modulation.rate),
    pitch: clampSpeechPitch(prefs.pitch),
    volume: Math.min(1, Math.max(0, volume * modulation.volume)),
  };
}

/** Choose the best local voice: exact saved URI, then British English, then language. */
export function pickBrowserVoice<T extends { voiceURI: string; lang: string; name: string; localService?: boolean }>(
  voices: T[],
  voiceURI: string | null,
  language: string,
): T | undefined {
  if (voiceURI) {
    const exact = voices.find((v) => v.voiceURI === voiceURI);
    if (exact) return exact;
  }
  const base = (language || 'en-US').split('-')[0];
  const british = voices.find((v) => /^en[-_]GB$/i.test(v.lang) && v.localService !== false);
  if (base === 'en' && british) return british;
  const sameLanguage = voices.find((v) => v.lang === language && v.localService !== false);
  if (sameLanguage) return sameLanguage;
  return voices.find((v) => v.lang.startsWith(base));
}
