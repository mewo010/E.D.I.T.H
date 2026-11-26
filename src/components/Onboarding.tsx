import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Brain,
  Check,
  ExternalLink,
  KeyRound,
  Mic,
  Rocket,
  Sparkles,
  UserRound,
} from 'lucide-react';
import type { GeneralPrefs } from '@shared/types';
import { Chip, Field, Spinner, StatusDot, Toggle } from './ui';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';

type KeyState = { status: 'idle' | 'saving' | 'ok' | 'error'; message?: string };

const STEPS = [
  { id: 'identity', label: 'Identity', icon: UserRound, title: 'Who am I speaking with?' },
  { id: 'groq', label: 'Connect Groq', icon: Sparkles, title: 'Connect the intelligence engine' },
  { id: 'research', label: 'Live research', icon: KeyRound, title: 'Optional: live web research' },
  { id: 'preferences', label: 'Preferences', icon: Mic, title: 'Make it yours' },
] as const;

export function Onboarding() {
  const { prefs, settings, updatePrefs, refreshSettings, refreshStatus } = useApp();
  const [step, setStep] = useState(0);
  const [finishing, setFinishing] = useState(false);

  const [userName, setUserName] = useState('');
  const [assistantName, setAssistantName] = useState('E.D.I.T.H.');
  const [groqKey, setGroqKey] = useState('');
  const [groqState, setGroqState] = useState<KeyState>({ status: 'idle' });
  const [searchProvider, setSearchProvider] = useState<'tavily' | 'brave'>('tavily');
  const [searchKey, setSearchKey] = useState('');
  const [searchState, setSearchState] = useState<KeyState>({ status: 'idle' });
  const [theme, setTheme] = useState<GeneralPrefs['theme']>('dark');
  const [startupPage, setStartupPage] = useState<GeneralPrefs['startupPage']>('dashboard');
  const [autoSpeak, setAutoSpeak] = useState(false);

  useEffect(() => {
    if (!prefs) return;
    setUserName((current) => current || (prefs.general.userName === 'Operator' ? '' : prefs.general.userName));
    setAssistantName(prefs.general.assistantName);
    setTheme(prefs.general.theme);
    setStartupPage(prefs.general.startupPage);
    setAutoSpeak(prefs.voice.autoSpeak);
  }, [prefs]);

  const current = STEPS[step];
  const isLast = step === STEPS.length - 1;
  const canContinue = useMemo(() => (step === 0 ? assistantName.trim().length > 0 : true), [assistantName, step]);

  const saveGroqKey = async () => {
    const key = groqKey.trim();
    if (key.length < 8) {
      setGroqState({ status: 'error', message: 'That does not look like a Groq key. It starts with gsk_.' });
      return;
    }
    setGroqState({ status: 'saving' });
    try {
      const result = await api.setCredential('groq', key);
      setGroqKey('');
      await Promise.all([refreshSettings(), refreshStatus()]);
      if (result.test?.ok) {
        setGroqState({ status: 'ok', message: `${result.test.message} (${result.test.latencyMs}ms)` });
      } else {
        setGroqState({
          status: 'error',
          message: result.test?.message ?? 'Key stored, but it could not be verified. Check the key and try again.',
        });
      }
    } catch (error) {
      setGroqState({ status: 'error', message: (error as Error).message });
    }
  };

  const saveSearchKey = async () => {
    const key = searchKey.trim();
    if (key.length < 8) {
      setSearchState({ status: 'error', message: 'Enter a search key, or skip this step.' });
      return;
    }
    setSearchState({ status: 'saving' });
    try {
      await api.setCredential(searchProvider, key);
      setSearchKey('');
      await Promise.all([refreshSettings(), refreshStatus()]);
      setSearchState({
        status: 'ok',
        message: `${searchProvider === 'tavily' ? 'Tavily' : 'Brave'} key stored. Live research is available.`,
      });
    } catch (error) {
      setSearchState({ status: 'error', message: (error as Error).message });
    }
  };

  const finish = async (skipped = false) => {
    if (!prefs) return;
    setFinishing(true);
    try {
      await updatePrefs({
        general: {
          ...prefs.general,
          userName: skipped ? prefs.general.userName : userName.trim() || 'Operator',
          assistantName: skipped ? prefs.general.assistantName : assistantName.trim() || 'E.D.I.T.H.',
          theme: skipped ? prefs.general.theme : theme,
          startupPage: skipped ? prefs.general.startupPage : startupPage,
          onboarded: true,
        },
        voice: { ...prefs.voice, autoSpeak: skipped ? prefs.voice.autoSpeak : autoSpeak },
      });
      await Promise.all([refreshSettings(), refreshStatus()]);
    } finally {
      setFinishing(false);
    }
  };

  if (!prefs) return null;

  return (
    <div className="relative flex min-h-screen items-center justify-center px-4 py-8">
      <div className="pointer-events-none absolute inset-0 bg-radial-hud" aria-hidden />

      <div className="relative grid w-full max-w-4xl gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
        {/* Step rail */}
        <aside className="panel h-fit p-3">
          <p className="px-2 pb-2 font-tech text-[10px] uppercase tracking-[0.26em] text-muted/70">Setup</p>
          <ol className="space-y-1">
            {STEPS.map((item, index) => {
              const Icon = item.icon;
              const active = index === step;
              const complete = index < step;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => (index <= step ? setStep(index) : undefined)}
                    className={`flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[12px] transition ${
                      active ? 'bg-cyan/15 text-ink' : 'text-muted hover:bg-white/[0.03]'
                    }`}
                  >
                    <Icon size={13} className={active ? 'text-cyan' : complete ? 'text-pos' : 'text-muted/70'} />
                    <span className="flex-1">{item.label}</span>
                    {complete && <Check size={12} className="text-pos" />}
                  </button>
                </li>
              );
            })}
          </ol>
          <button
            type="button"
            onClick={() => void finish(true)}
            disabled={finishing}
            className="mt-3 w-full px-2.5 text-left text-[10.5px] text-muted/60 transition hover:text-cyan"
          >
            Skip setup
          </button>
        </aside>

        <section className="panel overflow-hidden">
          <header className="flex items-center gap-2 border-b border-cyan/10 px-5 py-3">
            <StatusDot tone="ok" pulse />
            <p className="font-tech text-[10.5px] uppercase tracking-[0.24em] text-muted">
              First run · step {step + 1} of {STEPS.length}
            </p>
            <Chip tone="muted">v{settings?.environment.version ?? '1.0.0'}</Chip>
          </header>

          <div className="space-y-4 p-5">
            <div>
              <h1 className="font-tech text-lg font-semibold text-ink">{current.title}</h1>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                {step === 0 && 'E.D.I.T.H. is your local assistant: chat, spoken conversation, memory, tasks, notes and a developer workspace. Everything is stored on this machine.'}
                {step === 1 && 'Groq runs the model. Create a free API key, paste it here, and E.D.I.T.H. verifies it before saving. Keys are encrypted on the server and never reach the browser again.'}
                {step === 2 && 'Live web research needs a Tavily or Brave Search key. Without one, E.D.I.T.H. says research is unavailable instead of inventing results. You can add this later in Settings → Integrations.'}
                {step === 3 && 'Last details. You can change all of this later in Settings.'}
              </p>
            </div>

            {step === 0 && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Your name" hint="How the assistant addresses you.">
                  <input
                    className="field"
                    value={userName}
                    maxLength={60}
                    autoFocus
                    onChange={(event) => setUserName(event.target.value)}
                    placeholder="e.g. Alex"
                  />
                </Field>
                <Field label="Assistant name" hint="Used across the interface and the system prompt.">
                  <input
                    className="field"
                    value={assistantName}
                    maxLength={40}
                    onChange={(event) => setAssistantName(event.target.value)}
                    placeholder="E.D.I.T.H."
                  />
                </Field>
              </div>
            )}

            {step === 1 && (
              <div className="space-y-3">
                <div className="rounded-lg border border-cyan/10 bg-cyan/[0.03] p-3">
                  <p className="flex items-center gap-1.5 text-[12px] text-ink">
                    <Rocket size={13} className="text-cyan" /> Get a key
                  </p>
                  <p className="mt-1 text-[11.5px] leading-snug text-muted/80">
                    Sign in at the Groq console and create an API key. The free tier is enough for daily use.
                  </p>
                  <a
                    href="https://console.groq.com/keys"
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2 inline-flex items-center gap-1 text-[11.5px] text-cyan hover:underline"
                  >
                    console.groq.com/keys <ExternalLink size={11} />
                  </a>
                </div>

                <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
                  <Field label="Groq API key" hint="Starts with gsk_. Stored encrypted with AES-256-GCM.">
                    <input
                      type="password"
                      className="field font-mono"
                      autoComplete="off"
                      spellCheck={false}
                      value={groqKey}
                      onChange={(event) => setGroqKey(event.target.value)}
                      placeholder="gsk_…"
                    />
                  </Field>
                  <button
                    type="button"
                    className="btn-primary h-[38px]"
                    onClick={() => void saveGroqKey()}
                    disabled={groqState.status === 'saving' || !groqKey.trim()}
                  >
                    {groqState.status === 'saving' ? <Spinner className="h-4 w-4" /> : <KeyRound size={14} />} Save &amp; verify
                  </button>
                </div>

                {groqState.message && (
                  <p
                    className={`rounded-lg border px-3 py-2 text-[11.5px] leading-snug ${
                      groqState.status === 'ok'
                        ? 'border-pos/30 bg-pos/10 text-pos'
                        : 'border-neg/30 bg-neg/10 text-neg'
                    }`}
                  >
                    {groqState.message}
                  </p>
                )}

                <p className="text-[10.5px] leading-snug text-muted/60">
                  You can skip this and add the key later in Settings → AI, but chat stays offline until a key exists.
                </p>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-3">
                <div className="grid gap-2 sm:grid-cols-[160px_1fr]">
                  <Field label="Provider">
                    <select
                      className="field"
                      value={searchProvider}
                      onChange={(event) => setSearchProvider(event.target.value as 'tavily' | 'brave')}
                    >
                      <option value="tavily">Tavily</option>
                      <option value="brave">Brave Search</option>
                    </select>
                  </Field>
                  <Field label="Search API key">
                    <input
                      type="password"
                      className="field font-mono"
                      autoComplete="off"
                      spellCheck={false}
                      value={searchKey}
                      onChange={(event) => setSearchKey(event.target.value)}
                      placeholder={searchProvider === 'tavily' ? 'tvly-…' : 'your Brave key'}
                    />
                  </Field>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => void saveSearchKey()}
                    disabled={searchState.status === 'saving' || !searchKey.trim()}
                  >
                    {searchState.status === 'saving' ? <Spinner className="h-4 w-4" /> : <KeyRound size={14} />} Save key
                  </button>
                  <span className="text-[11px] text-muted/60">Optional — you can also do this later.</span>
                </div>
                {searchState.message && (
                  <p
                    className={`rounded-lg border px-3 py-2 text-[11.5px] leading-snug ${
                      searchState.status === 'ok'
                        ? 'border-pos/30 bg-pos/10 text-pos'
                        : 'border-neg/30 bg-neg/10 text-neg'
                    }`}
                  >
                    {searchState.message}
                  </p>
                )}
              </div>
            )}

            {step === 3 && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Theme">
                  <select
                    className="field"
                    value={theme}
                    onChange={(event) => setTheme(event.target.value as GeneralPrefs['theme'])}
                  >
                    <option value="dark">Holographic navy</option>
                    <option value="midnight">Deep midnight</option>
                  </select>
                </Field>
                <Field label="Open on startup">
                  <select
                    className="field"
                    value={startupPage}
                    onChange={(event) => setStartupPage(event.target.value as GeneralPrefs['startupPage'])}
                  >
                    <option value="dashboard">Command center</option>
                    <option value="chat">Conversations</option>
                  </select>
                </Field>
                <div className="sm:col-span-2 rounded-lg border border-cyan/10 bg-cyan/[0.03] px-3 py-1">
                  <Toggle
                    checked={autoSpeak}
                    onChange={setAutoSpeak}
                    label="Speak replies aloud"
                    description="Reads new answers with your system voice. Live voice mode always speaks."
                  />
                </div>
                <div className="sm:col-span-2 grid gap-2 sm:grid-cols-3">
                  {[
                    { icon: <Sparkles size={13} />, title: 'Chat', text: 'Streaming replies with tool use.' },
                    { icon: <Mic size={13} />, title: 'Live voice', text: 'Hands-free speak-and-listen loop.' },
                    { icon: <Brain size={13} />, title: 'Memory', text: 'Facts you approve, kept locally.' },
                  ].map((item) => (
                    <div key={item.title} className="rounded-lg border border-cyan/10 bg-cyan/[0.02] p-2.5">
                      <p className="flex items-center gap-1.5 text-[11.5px] font-medium text-ink">
                        <span className="text-cyan">{item.icon}</span> {item.title}
                      </p>
                      <p className="mt-1 text-[10.5px] leading-snug text-muted/75">{item.text}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <footer className="flex items-center justify-between gap-2 border-t border-cyan/10 px-5 py-3">
            <button
              type="button"
              className="btn-ghost"
              onClick={() => setStep((currentStep) => Math.max(0, currentStep - 1))}
              disabled={step === 0 || finishing}
            >
              <ArrowLeft size={14} /> Back
            </button>
            {isLast ? (
              <button type="button" className="btn-primary" onClick={() => void finish()} disabled={finishing}>
                {finishing ? <Spinner className="h-4 w-4" /> : <Rocket size={14} />} Enter E.D.I.T.H.
              </button>
            ) : (
              <button
                type="button"
                className="btn-primary"
                onClick={() => setStep((currentStep) => Math.min(STEPS.length - 1, currentStep + 1))}
                disabled={!canContinue}
              >
                Continue <ArrowRight size={14} />
              </button>
            )}
          </footer>
        </section>
      </div>
    </div>
  );
}
