/**
 * Wake word, push-to-talk, hands-free and microphone privacy settings.
 *
 * Everything here persists through the existing settings API, so the choices
 * survive restarts. The panel reports the real engine state: when there is no
 * Picovoice key or keyword model it says so instead of showing a fake "armed"
 * badge.
 */
import { useEffect, useRef, useState } from 'react';
import { KeyRound, Mic, MicOff, Radio, Trash2, Upload } from 'lucide-react';
import { BUILT_IN_WAKE_KEYWORDS, wakeKeywordKind } from '@shared/desktop';
import { Chip, Field, Panel, Spinner, StatusDot, Toggle } from './ui';
import { useApp } from '../context/AppContext';
import { useVoiceActivation } from './VoiceActivation';
import { api, wakeApi } from '../lib/api';

export function VoiceActivationSettings() {
  const { prefs, settings, updatePrefs, refreshSettings, toast } = useApp();
  const activation = useVoiceActivation();
  const voice = prefs?.voice;
  const [key, setKey] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [phrase, setPhrase] = useState(voice?.wakePhrase ?? 'hey edith');
  const [shortcut, setShortcut] = useState(voice?.pushToTalkShortcut ?? 'Control+Shift+Space');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (voice?.wakePhrase) setPhrase(voice.wakePhrase);
    if (voice?.pushToTalkShortcut) setShortcut(voice.pushToTalkShortcut);
  }, [voice?.pushToTalkShortcut, voice?.wakePhrase]);

  useEffect(() => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    let cancelled = false;
    const load = () =>
      navigator.mediaDevices
        .enumerateDevices()
        .then((list) => {
          if (!cancelled) setDevices(list.filter((device) => device.kind === 'audioinput'));
        })
        .catch(() => undefined);
    void load();
    navigator.mediaDevices.addEventListener?.('devicechange', load);
    return () => {
      cancelled = true;
      navigator.mediaDevices.removeEventListener?.('devicechange', load);
    };
  }, []);

  if (!voice) return null;
  const wakeStatus = settings?.voiceActivation;
  const kind = wakeKeywordKind(voice.wakePhrase);

  const saveKey = async () => {
    const value = key.trim();
    if (value.length < 8) {
      toast('Enter a Picovoice access key.', 'error');
      return;
    }
    setSavingKey(true);
    try {
      await api.setCredential('picovoice', value);
      setKey('');
      await refreshSettings();
      await activation.refreshWakeConfig();
      toast('Picovoice key saved (encrypted). Detection runs on this device.', 'success');
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setSavingKey(false);
    }
  };

  const removeKey = async () => {
    try {
      await api.deleteCredential('picovoice');
      await refreshSettings();
      await activation.refreshWakeConfig();
      toast('Picovoice key removed', 'success');
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  const uploadKeyword = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 512 * 1024) {
      toast('Keyword models are limited to 512 KB.', 'error');
      return;
    }
    setUploading(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? '').split(',')[1] ?? '');
        reader.onerror = () => reject(new Error('Could not read that file.'));
        reader.readAsDataURL(file);
      });
      await wakeApi.saveKeyword(base64);
      await refreshSettings();
      await activation.refreshWakeConfig();
      toast('Custom wake-word model saved', 'success');
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <Panel title="Voice activation">
      <div className="space-y-4 p-4">
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-cyan/10 bg-cyan/[0.03] px-3 py-2">
          <StatusDot
            tone={
              !activation.micEnabled
                ? 'error'
                : activation.wakeState === 'listening'
                  ? 'ok'
                  : activation.wakeState === 'error' || activation.wakeState === 'unavailable'
                    ? 'warn'
                    : 'idle'
            }
            pulse={activation.wakeState === 'listening'}
          />
          <p className="text-[12px] text-ink">
            {activation.label}
            {activation.wakeEnabled && (
              <span className="ml-2 font-mono text-[10px] text-muted">
                wake {activation.wakeState}
              </span>
            )}
          </p>
          <Chip tone={activation.micEnabled ? 'pos' : 'neg'}>{activation.micEnabled ? 'microphone on' : 'muted'}</Chip>
          <button
            type="button"
            className="ml-auto btn-ghost py-1 text-[10.5px]"
            onClick={() => void activation.setMicEnabled(!activation.micEnabled)}
          >
            {activation.micEnabled ? <MicOff size={12} /> : <Mic size={12} />}
            {activation.micEnabled ? 'Mute microphone' : 'Unmute microphone'}
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Wake phrase" hint={`Built-in keywords: ${BUILT_IN_WAKE_KEYWORDS.slice(0, 5).join(', ')}. Any other phrase needs a custom Porcupine .ppn model.`}>
            <input className="field font-mono" value={phrase} maxLength={40} onChange={(event) => setPhrase(event.target.value)} />
          </Field>
          <Field label="Push-to-talk shortcut" hint="Format: Control+Shift+Space. Works while the app is focused.">
            <input className="field font-mono" value={shortcut} maxLength={40} onChange={(event) => setShortcut(event.target.value)} />
          </Field>
          <Field label={`Wake sensitivity — ${(voice.wakeSensitivity * 100).toFixed(0)}%`} hint="Lower values reduce false triggers; higher values catch quieter speech.">
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={voice.wakeSensitivity}
              onChange={(event) => void updatePrefs({ voice: { wakeSensitivity: Number(event.target.value) } })}
              className="w-full accent-cyan"
            />
          </Field>
          <Field label="Recognition language" hint="Used for wake-word gating and speech recognition.">
            <input
              className="field font-mono"
              value={voice.language}
              maxLength={20}
              onChange={(event) => void updatePrefs({ voice: { language: event.target.value } })}
            />
          </Field>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn-ghost py-1.5 text-[11.5px]"
            onClick={() =>
              void updatePrefs({ voice: { wakePhrase: phrase.trim() || 'hey edith', pushToTalkShortcut: shortcut.trim() || 'Control+Shift+Space' } }).then(
                () => activation.refreshWakeConfig(),
              )
            }
          >
            Save activation settings
          </button>
          <span className="font-mono text-[10px] text-muted/60">
            detected phrase kind: {kind}
          </span>
        </div>

        <div className="rounded-lg border border-cyan/10 bg-cyan/[0.02] p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Radio size={13} className="text-cyan" />
            <p className="text-[12px] text-ink">Local engine — Picovoice Porcupine (WebAssembly)</p>
            <Chip tone={wakeStatus?.wakeConfigured ? 'pos' : 'muted'}>{wakeStatus?.wakeConfigured ? 'key stored' : 'no key'}</Chip>
            {kind === 'custom' && (
              <Chip tone={wakeStatus?.keywordFile ? 'pos' : 'warn'}>{wakeStatus?.keywordFile ? 'model uploaded' : 'model missing'}</Chip>
            )}
          </div>
          <p className="mt-1 text-[10.5px] leading-snug text-muted/70">
            Detection happens on this computer; microphone audio is never uploaded for wake-word detection. The access key is a
            client key by design and is delivered only to this authenticated app.
          </p>
          {wakeStatus?.reason && (
            <p className="mt-2 rounded border border-warn/25 bg-warn/10 px-2 py-1.5 text-[10.5px] leading-snug text-warn/90">
              {wakeStatus.reason}
            </p>
          )}
          {activation.wakeError && activation.wakeError !== wakeStatus?.reason && (
            <p className="mt-2 rounded border border-neg/25 bg-neg/10 px-2 py-1.5 text-[10.5px] leading-snug text-neg/90">
              {activation.wakeError}
            </p>
          )}
          <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end">
            <Field label="Picovoice access key" className="flex-1" hint="Create a free key at console.picovoice.ai. Stored encrypted.">
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                className="field font-mono"
                value={key}
                onChange={(event) => setKey(event.target.value)}
                placeholder={wakeStatus?.wakeConfigured ? 'replace stored key' : 'paste access key'}
              />
            </Field>
            <button type="button" className="btn-primary h-[38px]" disabled={savingKey || !key.trim()} onClick={() => void saveKey()}>
              {savingKey ? <Spinner className="h-4 w-4" /> : <KeyRound size={14} />} Save
            </button>
            {wakeStatus?.wakeConfigured && (
              <button type="button" className="btn-ghost h-[38px]" onClick={() => void removeKey()}>
                <Trash2 size={14} /> Remove
              </button>
            )}
          </div>
          {kind === 'custom' && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept=".ppn,application/octet-stream"
                className="hidden"
                onChange={(event) => void uploadKeyword(event.target.files?.[0])}
              />
              <button type="button" className="btn-ghost py-1.5 text-[11px]" disabled={uploading} onClick={() => fileRef.current?.click()}>
                {uploading ? <Spinner className="h-3.5 w-3.5" /> : <Upload size={12} />} Upload .ppn model
              </button>
              {wakeStatus?.keywordFile && (
                <button
                  type="button"
                  className="btn-ghost py-1.5 text-[11px]"
                  onClick={() =>
                    void wakeApi.removeKeyword().then(async () => {
                      await refreshSettings();
                      await activation.refreshWakeConfig();
                      toast('Keyword model removed', 'success');
                    })
                  }
                >
                  <Trash2 size={12} /> Remove model
                </button>
              )}
              <span className="text-[10px] text-muted/60">Train “{voice.wakePhrase}” in the Picovoice console.</span>
            </div>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Microphone" hint="Used by speech recognition. Wake detection follows the system default input.">
            <select
              className="field"
              value={voice.microphoneDeviceId ?? ''}
              onChange={(event) => void updatePrefs({ voice: { microphoneDeviceId: event.target.value || null } })}
            >
              <option value="">System default</option>
              {devices.map((device, index) => (
                <option key={device.deviceId || index} value={device.deviceId}>
                  {device.label || `Microphone ${index + 1}`}
                </option>
              ))}
            </select>
          </Field>
          <div className="rounded-lg border border-cyan/10 bg-abyss/40 px-3 py-2">
            <p className="text-[11px] text-ink/80">Interruption</p>
            <p className="mt-0.5 text-[10px] leading-snug text-muted/70">
              Speaking while E.D.I.T.H. talks — or pressing {voice.pushToTalkShortcut} — stops playback immediately and cancels the
              audio still being generated.
            </p>
          </div>
        </div>

        <div className="space-y-1">
          <Toggle
            checked={voice.microphoneEnabled}
            onChange={(next) => void activation.setMicEnabled(next)}
            label="Allow microphone capture"
            description="Master switch. When off, the wake engine is released and speech recognition cannot start."
          />
          <Toggle
            checked={voice.wakeEnabled}
            onChange={(next) => void activation.setWakeEnabled(next)}
            label="Wake word listening"
            description="Runs the local detector in the background while the app is open. Off by default."
          />
          <Toggle
            checked={voice.handsFree}
            onChange={(next) => void updatePrefs({ voice: { handsFree: next } })}
            label="Hands-free conversation"
            description="Return to listening after every spoken reply."
          />
          <Toggle
            checked={voice.autoSubmitTranscript}
            onChange={(next) => void updatePrefs({ voice: { autoSubmitTranscript: next } })}
            label="Send push-to-talk transcripts automatically"
            description="When off, the transcript is placed in the composer for review."
          />
          <Toggle
            checked={voice.interruptOnSpeech}
            onChange={(next) => void updatePrefs({ voice: { interruptOnSpeech: next } })}
            label="Interrupt playback when I speak"
            description="Stops speech as soon as speech is detected. Disable to let replies finish before listening."
          />
        </div>

        <p className="rounded border border-cyan/10 bg-abyss/60 px-2.5 py-2 text-[10.5px] leading-snug text-muted/70">
          Privacy: listening is never hidden — the header shows the microphone state, muting releases the device, and recognition
          audio is handled by your browser’s speech service only after you activate it. Wake-word audio stays on this machine.
        </p>
      </div>
    </Panel>
  );
}
