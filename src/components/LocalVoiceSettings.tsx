/**
 * Local neural voice controls: download state, British voice selection, style
 * and pause behaviour. Everything here is real — the download button starts
 * the actual ONNX model fetch, and the test button synthesises on this device.
 */
import { useState } from 'react';
import { Check, Download, Gauge, Volume2 } from 'lucide-react';
import type { VoicePrefs, VoiceStyle } from '@shared/types';
import { LOCAL_STYLE_PROFILES } from '@shared/speech';
import { Chip, Field, Panel, Spinner, StatusDot } from '../components/ui';
import { useApp } from '../context/AppContext';
import { LOCAL_MODEL_BYTES, LOCAL_VOICES, loadLocalVoice } from '../lib/tts/localVoice';

const SAMPLE =
  'Good evening. All systems are nominal. I have prepared your development workspace, and the processor is idling at four percent.';

function sizeLabel(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

export function LocalVoiceSettings({
  voicePrefs,
  setVoicePrefs,
}: {
  voicePrefs: VoicePrefs;
  setVoicePrefs: (next: VoicePrefs) => void;
}) {
  const { voice, toast } = useApp();
  const local = voice.local;
  const [starting, setStarting] = useState(false);
  const [testing, setTesting] = useState(false);

  const install = async () => {
    setStarting(true);
    try {
      await loadLocalVoice();
      toast('Local neural voice installed — it now works offline on this device.', 'success');
    } catch (error) {
      toast(`The model could not be loaded: ${(error as Error).message}`, 'error');
    } finally {
      setStarting(false);
    }
  };

  const test = () => {
    setTesting(true);
    voice.speak(SAMPLE, { ...voicePrefs, engine: 'local' }, () => setTesting(false), voicePrefs.style);
    window.setTimeout(() => setTesting(false), 30_000);
  };

  const busy = local.status === 'loading' || starting;
  const ready = local.status === 'ready' || local.installed;

  return (
    <Panel
      title="On-device neural voice"
      action={
        <Chip tone={ready ? 'pos' : local.status === 'error' ? 'neg' : 'muted'}>
          {ready ? 'installed' : local.status === 'error' ? 'error' : 'not downloaded'}
        </Chip>
      }
    >
      <div className="space-y-4 p-4">
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-cyan/10 bg-cyan/[0.03] px-3 py-2.5">
          <StatusDot tone={ready ? 'ok' : busy ? 'warn' : 'idle'} />
          <p className="text-[11.5px] text-ink">
            {ready
              ? 'Ready — runs on this machine’s CPU, no API key, works offline.'
              : busy
                ? `Downloading the model… ${local.progress}%`
                : 'Kokoro 82M runs locally through WebAssembly. One download, then no key, no account and no network.'}
          </p>
          <span className="ml-auto font-mono text-[10px] text-muted">{sizeLabel(LOCAL_MODEL_BYTES)}</span>
        </div>

        {busy && (
          <div className="h-1.5 overflow-hidden rounded-full bg-cyan/10">
            <div
              className="h-full rounded-full bg-cyan transition-[width] duration-300"
              style={{ width: `${Math.max(4, local.progress)}%` }}
            />
          </div>
        )}
        {local.detail && <p className="text-[10.5px] leading-snug text-muted/80">{local.detail}</p>}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Local voice" hint="All five are British English. George is the deep, measured default.">
            <select
              className="field"
              value={voicePrefs.localVoice}
              onChange={(event) => setVoicePrefs({ ...voicePrefs, localVoice: event.target.value })}
            >
              {LOCAL_VOICES.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name} — {entry.accent}, {entry.gender}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Model" hint="Quantised int8 build: small, fast on CPU, no GPU required.">
            <div className="field flex items-center gap-2 font-mono text-[10.5px] text-muted">
              <Gauge size={13} className="text-cyan" /> Kokoro 82M · q8 · WASM
            </div>
          </Field>
          <Field label={`Pause between sentences — ${voicePrefs.pauseMs} ms`} hint="Keeps delivery calm without slowing the words themselves.">
            <input
              type="range"
              min={0}
              max={500}
              step={20}
              value={voicePrefs.pauseMs}
              onChange={(event) => setVoicePrefs({ ...voicePrefs, pauseMs: Number(event.target.value) })}
              className="w-full accent-cyan"
            />
          </Field>
          <div>
            <p className="mb-1.5 font-tech text-[10px] uppercase tracking-[0.16em] text-muted">Delivery style</p>
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(LOCAL_STYLE_PROFILES) as VoiceStyle[]).map((style) => (
                <button
                  key={style}
                  type="button"
                  onClick={() => setVoicePrefs({ ...voicePrefs, style })}
                  className={`rounded border px-2 py-1 text-[10.5px] transition ${
                    voicePrefs.style === style
                      ? 'border-cyan/50 bg-cyan/10 text-ink'
                      : 'border-cyan/10 text-muted hover:border-cyan/30'
                  }`}
                >
                  {LOCAL_STYLE_PROFILES[style].label}
                </button>
              ))}
            </div>
            <p className="mt-1 text-[10px] leading-snug text-muted/70">
              Styles change pace and pauses — the voice identity stays the same.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-primary" onClick={() => void install()} disabled={busy || !local.supported}>
            {busy ? <Spinner className="h-4 w-4" /> : ready ? <Check size={14} /> : <Download size={14} />}
            {ready ? 'Re-check model' : busy ? 'Downloading…' : 'Download & install model'}
          </button>
          <button type="button" className="btn-ghost" onClick={test} disabled={!local.supported || testing}>
            {testing ? <Spinner className="h-4 w-4" /> : <Volume2 size={14} />} Test local voice
          </button>
          <span className="text-[10px] text-muted/70">
            {local.supported ? 'WebAssembly audio available' : 'This browser cannot run the local engine'}
          </span>
        </div>

        {!ready && (
          <p className="rounded border border-warn/20 bg-warn/[0.07] px-2.5 py-2 text-[10.5px] leading-snug text-warn/85">
            Until the model is downloaded, replies use the engine you selected. “Auto” prefers a downloaded local
            model, then a legacy provider, then the system voice — and always reports which one spoke.
          </p>
        )}
      </div>
    </Panel>
  );
}
