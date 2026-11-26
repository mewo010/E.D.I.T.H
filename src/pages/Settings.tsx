import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { AiPrefs, GeneralPrefs, MemoryPrefs, SessionInfo, VoicePrefs } from '@shared/types';
import {
  AlertTriangle,
  Brain,
  Check,
  Cpu,
  Database,
  Globe,
  KeyRound,
  Languages,
  Lock,
  Mic,
  Plug,
  RefreshCw,
  Save,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Volume2,
} from 'lucide-react';
import { Chip, Field, Panel, SavedFlash, Spinner, StatusDot, Toggle } from '../components/ui';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import { formatDateTime, relativeTime } from '../lib/format';

const SECTIONS = [
  { id: 'general', label: 'General', icon: Cpu },
  { id: 'ai', label: 'AI Engine', icon: Sparkles },
  { id: 'voice', label: 'Voice', icon: Mic },
  { id: 'memory', label: 'Memory', icon: Brain },
  { id: 'integrations', label: 'Integrations', icon: Plug },
  { id: 'security', label: 'Security', icon: ShieldCheck },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

// Fallback only; the server is the source of truth for available models.
const MODELS = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-argon'];

const PROVIDER_META = {
  gemini: { name: 'Google Gemini', description: 'Primary reasoning engine. Required for chat, voice replies and tool use.' },
  tavily: { name: 'Tavily Search', description: 'Live web research. Preferred provider when configured.' },
  brave: { name: 'Brave Search', description: 'Alternative live web research provider.' },
} as const;

export default function Settings() {
  const { prefs, status, settings, updatePrefs, refreshSettings, refreshStatus, toast, voice, recognitionSupported } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const sectionParam = searchParams.get('section') as SectionId | null;
  const section: SectionId = SECTIONS.some((s) => s.id === sectionParam) ? (sectionParam as SectionId) : 'general';

  const [general, setGeneral] = useState<GeneralPrefs | null>(null);
  const [ai, setAi] = useState<AiPrefs | null>(null);
  const [voicePrefs, setVoicePrefs] = useState<VoicePrefs | null>(null);
  const [memory, setMemory] = useState<MemoryPrefs | null>(null);
  const [savedSection, setSavedSection] = useState<string | null>(null);

  const [keys, setKeys] = useState<Record<'gemini' | 'tavily' | 'brave', string>>({ gemini: '', tavily: '', brave: '' });
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string; latencyMs: number } | null>(null);
  const [modelList, setModelList] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);

  useEffect(() => {
    if (!prefs) return;
    setGeneral(prefs.general);
    setAi(prefs.ai);
    setVoicePrefs(prefs.voice);
    setMemory(prefs.memory);
  }, [prefs]);

  useEffect(() => {
    if (section !== 'security') return;
    api
      .sessions()
      .then((result) => setSessions(result.sessions))
      .catch((error) => toast((error as Error).message, 'error'));
  }, [section, toast]);

  const flash = (id: string) => {
    setSavedSection(id);
    setTimeout(() => setSavedSection(null), 1800);
  };

  const saveGeneral = async () => {
    if (!general) return;
    await updatePrefs({ general });
    toast('General preferences saved', 'success');
    flash('general');
  };

  const saveAi = async () => {
    if (!ai) return;
    await updatePrefs({ ai });
    toast('AI configuration saved', 'success');
    flash('ai');
  };

  const saveVoice = async () => {
    if (!voicePrefs) return;
    await updatePrefs({ voice: voicePrefs });
    toast('Voice preferences saved', 'success');
    flash('voice');
  };

  const saveMemoryPrefs = async () => {
    if (!memory) return;
    await updatePrefs({ memory });
    toast('Memory preferences saved', 'success');
    flash('memory');
  };

  const saveKey = async (provider: 'gemini' | 'tavily' | 'brave') => {
    const key = keys[provider].trim();
    if (key.length < 8) {
      toast('Enter a valid API key before saving.', 'error');
      return;
    }
    setSavingKey(provider);
    try {
      const result = await api.setCredential(provider, key);
      setKeys((current) => ({ ...current, [provider]: '' }));
      await Promise.all([refreshSettings(), refreshStatus()]);
      if (result.test) {
        setTestResult({ ok: result.test.ok, message: result.test.message, latencyMs: result.test.latencyMs });
        if (result.test.ok) toast('Gemini key saved and verified', 'success');
        else toast(`Key saved, but verification failed: ${result.test.message}`, 'error');
      } else {
        toast(`${PROVIDER_META[provider].name} key saved (encrypted)`, 'success');
      }
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setSavingKey(null);
    }
  };

  const removeKey = async (provider: 'gemini' | 'tavily' | 'brave') => {
    try {
      await api.deleteCredential(provider);
      await Promise.all([refreshSettings(), refreshStatus()]);
      toast(`${PROVIDER_META[provider].name} credential removed`, 'success');
      setTestResult(null);
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  const testConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await api.testConnection();
      setTestResult(result);
      await Promise.all([refreshSettings(), refreshStatus()]);
      toast(result.ok ? 'Connection verified' : result.message, result.ok ? 'success' : 'error');
    } catch (error) {
      setTestResult({ ok: false, message: (error as Error).message, latencyMs: 0 });
    } finally {
      setTesting(false);
    }
  };

  const fetchModels = async () => {
    setLoadingModels(true);
    try {
      const result = await api.models();
      setModelList(result.models);
      toast(`${result.models.length} models available`, 'success');
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setLoadingModels(false);
    }
  };

  const revokeSession = async (id: string) => {
    try {
      await api.revokeSession(id);
      setSessions((current) => current.filter((s) => s.id !== id));
      toast('Session revoked', 'success');
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  const geminiInfo = settings?.credentials.gemini;

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-5">
      <div className="grid gap-4 lg:grid-cols-[210px_minmax(0,1fr)]">
        {/* Section nav */}
        <nav className="flex gap-1 overflow-x-auto rounded-lg border border-cyan/10 bg-panel/40 p-1 lg:h-fit lg:flex-col lg:overflow-visible" aria-label="Settings sections">
          {SECTIONS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSearchParams({ section: item.id }, { replace: true })}
                className={`flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-[12.5px] transition lg:w-full ${
                  section === item.id ? 'bg-cyan/15 text-ink' : 'text-muted hover:bg-white/[0.03] hover:text-ink'
                }`}
              >
                <Icon size={14} className={section === item.id ? 'text-cyan' : ''} />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="min-w-0 space-y-4">
          {/* ── GENERAL ── */}
          {section === 'general' && general && (
            <Panel title="General" action={<SavedFlash show={savedSection === 'general'} />}>
              <div className="grid gap-3 p-4 sm:grid-cols-2">
                <Field label="Assistant name" hint="Displayed across the interface and used in the system prompt.">
                  <input
                    className="field"
                    value={general.assistantName}
                    maxLength={40}
                    onChange={(event) => setGeneral({ ...general, assistantName: event.target.value })}
                  />
                </Field>
                <Field label="Your name" hint="How E.D.I.T.H. addresses you.">
                  <input
                    className="field"
                    value={general.userName}
                    maxLength={60}
                    onChange={(event) => setGeneral({ ...general, userName: event.target.value })}
                  />
                </Field>
                <Field label="Theme">
                  <select
                    className="field"
                    value={general.theme}
                    onChange={(event) => setGeneral({ ...general, theme: event.target.value as GeneralPrefs['theme'] })}
                  >
                    <option value="dark">Holographic navy</option>
                    <option value="midnight">Deep midnight</option>
                  </select>
                </Field>
                <Field label="Startup page">
                  <select
                    className="field"
                    value={general.startupPage}
                    onChange={(event) => setGeneral({ ...general, startupPage: event.target.value as GeneralPrefs['startupPage'] })}
                  >
                    <option value="dashboard">Command center</option>
                    <option value="chat">Conversations</option>
                  </select>
                </Field>
                <Field label="Interface language" hint="Language tag used for the interface and speech defaults.">
                  <input
                    className="field"
                    value={general.language}
                    maxLength={10}
                    onChange={(event) => setGeneral({ ...general, language: event.target.value })}
                  />
                </Field>
                <div className="sm:col-span-2">
                  <Toggle
                    checked={general.reducedMotion}
                    onChange={(next) => setGeneral({ ...general, reducedMotion: next })}
                    label="Reduce motion"
                    description="Disables core animation and transition effects. Your OS reduced-motion preference is always respected."
                  />
                </div>
              </div>
              <div className="flex justify-end border-t border-cyan/10 px-4 py-3">
                <button type="button" className="btn-primary" onClick={() => void saveGeneral()}>
                  <Save size={14} /> Save changes
                </button>
              </div>
            </Panel>
          )}

          {/* ── AI ── */}
          {section === 'ai' && ai && (
            <>
              <Panel title="Gemini Connection" action={<SavedFlash show={savedSection === 'ai'} />}>
                <div className="space-y-3 p-4">
                  <div className="flex flex-wrap items-center gap-3 rounded-lg border border-cyan/10 bg-cyan/[0.03] px-3 py-2.5">
                    <StatusDot tone={geminiInfo?.configured ? 'ok' : 'warn'} pulse={!!geminiInfo?.configured} />
                    <div className="min-w-0 flex-1">
                      <p className="text-[12.5px] text-ink">
                        {geminiInfo?.configured ? 'API key configured' : 'No API key configured'}
                        {geminiInfo?.configured && (
                          <span className="ml-2 font-mono text-[10px] text-muted">{geminiInfo.hint} · {geminiInfo.source}</span>
                        )}
                      </p>
                      <p className="mt-0.5 text-[10.5px] text-muted/70">
                        Last success: {status?.ai.lastSuccessAt ? formatDateTime(status.ai.lastSuccessAt) : 'never'}
                      </p>
                    </div>
                    <Chip tone={status?.ai.lastError ? 'neg' : geminiInfo?.configured ? 'pos' : 'muted'}>
                      {status?.ai.lastError ? 'error' : geminiInfo?.configured ? 'ready' : 'inactive'}
                    </Chip>
                  </div>

                  {status?.ai.lastError && (
                    <p className="rounded border border-neg/25 bg-neg/10 px-2.5 py-2 text-[11px] leading-snug text-neg/90">
                      {status.ai.lastError}
                    </p>
                  )}

                  <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end">
                    <Field label="Gemini API key" hint="Encrypted with AES-256-GCM on the server. Never sent to the browser or written to logs.">
                      <input
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        value={keys.gemini}
                        onChange={(event) => setKeys({ ...keys, gemini: event.target.value })}
                        placeholder="AIza…"
                        className="field font-mono"
                      />
                    </Field>
                    <button
                      type="button"
                      className="btn-primary h-[38px]"
                      onClick={() => void saveKey('gemini')}
                      disabled={savingKey === 'gemini' || !keys.gemini.trim()}
                    >
                      {savingKey === 'gemini' ? <Spinner className="h-4 w-4" /> : <KeyRound size={14} />} Save & verify
                    </button>
                    <button type="button" className="btn-ghost h-[38px]" onClick={() => void testConnection()} disabled={testing || !geminiInfo?.configured}>
                      {testing ? <Spinner className="h-4 w-4" /> : <RefreshCw size={14} />} Test
                    </button>
                  </div>

                  {geminiInfo?.configured && (
                    <button
                      type="button"
                      onClick={() => void removeKey('gemini')}
                      className="inline-flex items-center gap-1 text-[11px] text-muted transition hover:text-neg"
                    >
                      <Trash2 size={11} /> Remove stored key
                    </button>
                  )}

                  {testResult && (
                    <div
                      className={`rounded-lg border px-3 py-2 text-[11.5px] ${
                        testResult.ok ? 'border-pos/30 bg-pos/10 text-pos' : 'border-neg/30 bg-neg/10 text-neg'
                      }`}
                    >
                      <p className="flex items-center gap-1.5 font-medium">
                        {testResult.ok ? <Check size={13} /> : <AlertTriangle size={13} />}
                        {testResult.message}
                        <span className="ml-auto font-mono text-[10px] opacity-70">{testResult.latencyMs}ms</span>
                      </p>
                    </div>
                  )}
                </div>
              </Panel>

              <Panel title="Model & Generation">
                <div className="grid gap-3 p-4 sm:grid-cols-2">
                  <Field label="Model" hint="Model names must be available to your API key.">
                    <div className="flex gap-1.5">
                      <input
                        className="field font-mono text-[12px]"
                        list="model-options"
                        value={ai.model}
                        onChange={(event) => setAi({ ...ai, model: event.target.value })}
                      />
                      <datalist id="model-options">
                        {[...new Set([...(settings?.models ?? MODELS), ...modelList])].map((model) => (
                          <option key={model} value={model} />
                        ))}
                      </datalist>
                      <button
                        type="button"
                        className="btn-ghost px-2"
                        onClick={() => void fetchModels()}
                        disabled={loadingModels || !geminiInfo?.configured}
                        aria-label="Fetch available models"
                        title="Fetch models available to this key"
                      >
                        {loadingModels ? <Spinner className="h-3.5 w-3.5" /> : <RefreshCw size={13} />}
                      </button>
                    </div>
                  </Field>
                  <Field label={`Temperature — ${ai.temperature.toFixed(2)}`} hint="Lower is more deterministic. 0.6–0.9 suits an assistant.">
                    <input
                      type="range"
                      min={0}
                      max={2}
                      step={0.05}
                      value={ai.temperature}
                      onChange={(event) => setAi({ ...ai, temperature: Number(event.target.value) })}
                      className="w-full accent-cyan"
                    />
                  </Field>
                  <Field label="Max output tokens">
                    <input
                      type="number"
                      min={128}
                      max={8192}
                      step={64}
                      value={ai.maxOutputTokens}
                      onChange={(event) => setAi({ ...ai, maxOutputTokens: Number(event.target.value) })}
                      className="field"
                    />
                  </Field>
                  <Field label={`Top P — ${ai.topP.toFixed(2)}`}>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={ai.topP}
                      onChange={(event) => setAi({ ...ai, topP: Number(event.target.value) })}
                      className="w-full accent-cyan"
                    />
                  </Field>
                  <Field
                    label="Thinking budget"
                    hint="Leave empty for the model default. 0 disables thinking on models that support it."
                  >
                    <input
                      type="number"
                      min={0}
                      max={24576}
                      step={128}
                      value={ai.thinkingBudget ?? ''}
                      onChange={(event) =>
                        setAi({ ...ai, thinkingBudget: event.target.value === '' ? null : Number(event.target.value) })
                      }
                      className="field"
                      placeholder="model default"
                    />
                  </Field>
                  <div className="sm:col-span-2">
                    <Toggle
                      checked={ai.enableTools}
                      onChange={(next) => setAi({ ...ai, enableTools: next })}
                      label="Enable tool calling"
                      description="Lets the assistant use the calculator, tasks, notes, memory and web search. Actions that store or change data still respect approval rules."
                    />
                  </div>
                  <Field label="Persona / system instruction" className="sm:col-span-2" hint="Shapes tone and behaviour. Safety and honesty rules are always appended server-side.">
                    <textarea
                      className="field min-h-[80px] resize-y"
                      value={ai.systemPersona}
                      maxLength={1200}
                      onChange={(event) => setAi({ ...ai, systemPersona: event.target.value })}
                    />
                  </Field>
                </div>
                <div className="flex items-center justify-between border-t border-cyan/10 px-4 py-3">
                  <button
                    type="button"
                    className="text-[11px] text-muted transition hover:text-cyan"
                    onClick={() => void updatePrefs({ ai: { ...ai, model: settings?.defaultModel ?? MODELS[0], temperature: 0.7, topP: 0.95, maxOutputTokens: 4096 } })}
                  >
                    Reset generation defaults
                  </button>
                  <button type="button" className="btn-primary" onClick={() => void saveAi()}>
                    <Save size={14} /> Save AI settings
                  </button>
                </div>
              </Panel>
            </>
          )}

          {/* ── VOICE ── */}
          {section === 'voice' && voicePrefs && (
            <Panel title="Voice" action={<SavedFlash show={savedSection === 'voice'} />}>
              <div className="space-y-3 p-4">
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="rounded-lg border border-cyan/10 bg-cyan/[0.03] px-3 py-2">
                    <p className="flex items-center gap-1.5 text-[11.5px] text-ink">
                      <Mic size={12} className="text-cyan" /> Speech recognition
                      <Chip tone={recognitionSupported ? 'pos' : 'warn'}>{recognitionSupported ? 'supported' : 'unavailable'}</Chip>
                    </p>
                    <p className="mt-1 text-[10.5px] leading-snug text-muted/70">
                      {recognitionSupported
                        ? 'Runs only while you hold the listening button. Audio is processed by your browser’s speech service.'
                        : 'This browser has no SpeechRecognition API. Use Chrome, Edge or another Chromium browser. Firefox does not implement it.'}
                    </p>
                  </div>
                  <div className="rounded-lg border border-cyan/10 bg-cyan/[0.03] px-3 py-2">
                    <p className="flex items-center gap-1.5 text-[11.5px] text-ink">
                      <Volume2 size={12} className="text-cyan" /> Speech synthesis
                      <Chip tone={voice.supported ? 'pos' : 'warn'}>{voice.supported ? 'ready' : 'unavailable'}</Chip>
                    </p>
                    <p className="mt-1 text-[10.5px] leading-snug text-muted/70">
                      {voice.supported
                        ? `${voice.voices.length} system voices detected. Quality depends on your operating system.`
                        : 'This browser cannot speak responses.'}
                    </p>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Voice" hint="Voice availability is controlled by the operating system and browser.">
                    <select
                      className="field"
                      value={voicePrefs.voiceURI ?? ''}
                      onChange={(event) => setVoicePrefs({ ...voicePrefs, voiceURI: event.target.value || null })}
                    >
                      <option value="">System default</option>
                      {voice.voices.map((v) => (
                        <option key={v.voiceURI} value={v.voiceURI}>
                          {v.name} ({v.lang})
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Language tag" hint="BCP-47 tag used for recognition and synthesis, e.g. en-US.">
                    <input
                      className="field font-mono"
                      value={voicePrefs.language}
                      maxLength={20}
                      onChange={(event) => setVoicePrefs({ ...voicePrefs, language: event.target.value })}
                    />
                  </Field>
                  <Field label={`Speech rate — ${voicePrefs.rate.toFixed(2)}x`}>
                    <input
                      type="range"
                      min={0.5}
                      max={2}
                      step={0.05}
                      value={voicePrefs.rate}
                      onChange={(event) => setVoicePrefs({ ...voicePrefs, rate: Number(event.target.value) })}
                      className="w-full accent-cyan"
                    />
                  </Field>
                  <Field label={`Pitch — ${voicePrefs.pitch.toFixed(2)}`}>
                    <input
                      type="range"
                      min={0}
                      max={2}
                      step={0.05}
                      value={voicePrefs.pitch}
                      onChange={(event) => setVoicePrefs({ ...voicePrefs, pitch: Number(event.target.value) })}
                      className="w-full accent-cyan"
                    />
                  </Field>
                  <div className="sm:col-span-2">
                    <Toggle
                      checked={voicePrefs.autoSpeak}
                      onChange={(next) => setVoicePrefs({ ...voicePrefs, autoSpeak: next })}
                      label="Speak responses automatically"
                      description="When enabled, new replies are read aloud. Auto-speech never blocks the text response."
                    />
                  </div>
                </div>
                <p className="rounded border border-cyan/10 bg-abyss/60 px-2.5 py-2 text-[10.5px] leading-snug text-muted/70">
                  <Languages size={11} className="mr-1 inline" />
                  E.D.I.T.H. does not listen in the background. Recognition starts only on an explicit action and stops when
                  it ends. An external speech provider can be added behind the same hook interface.
                </p>
              </div>
              <div className="flex justify-between border-t border-cyan/10 px-4 py-3">
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => voice.speak('Voice module online. Systems nominal.', voicePrefs)}
                  disabled={!voice.supported}
                >
                  <Volume2 size={14} /> Test voice
                </button>
                <button type="button" className="btn-primary" onClick={() => void saveVoice()}>
                  <Save size={14} /> Save voice settings
                </button>
              </div>
            </Panel>
          )}

          {/* ── MEMORY ── */}
          {section === 'memory' && memory && (
            <Panel title="Memory" action={<SavedFlash show={savedSection === 'memory'} />}>
              <div className="space-y-2 p-4">
                <div className="mb-2 flex items-center gap-3 rounded-lg border border-cyan/10 bg-cyan/[0.03] px-3 py-2.5">
                  <Brain size={16} className="text-cyan" />
                  <div className="flex-1">
                    <p className="text-[12.5px] text-ink">{status?.counts.memories ?? 0} saved memories</p>
                    <p className="text-[10.5px] text-muted/70">Stored locally in SQLite. Credentials are refused at write time.</p>
                  </div>
                  <a href="/memory" className="btn-ghost py-1.5 text-[11.5px]">
                    Manage
                  </a>
                </div>
                <Toggle
                  checked={memory.includeInPrompt}
                  onChange={(next) => setMemory({ ...memory, includeInPrompt: next })}
                  label="Inject memory into prompts"
                  description="When off, the assistant receives no saved memory context."
                />
                <Toggle
                  checked={memory.autoRetrieve}
                  onChange={(next) => setMemory({ ...memory, autoRetrieve: next })}
                  label="Allow memory search tool"
                  description="Lets the assistant search memory on demand when the tool system is enabled."
                />
                <Field label="Maximum memories injected" hint="Newest and pinned entries are prioritised.">
                  <input
                    type="number"
                    min={0}
                    max={40}
                    value={memory.maxInjected}
                    onChange={(event) => setMemory({ ...memory, maxInjected: Number(event.target.value) })}
                    className="field sm:w-32"
                  />
                </Field>
                <div className="rounded border border-cyan/10 bg-abyss/60 px-2.5 py-2 text-[10.5px] leading-snug text-muted/70">
                  <Lock size={11} className="mr-1 inline" />
                  New memories proposed by the assistant require explicit approval and appear in the confirmation dialog.
                </div>
              </div>
              <div className="flex justify-end border-t border-cyan/10 px-4 py-3">
                <button type="button" className="btn-primary" onClick={() => void saveMemoryPrefs()}>
                  <Save size={14} /> Save memory settings
                </button>
              </div>
            </Panel>
          )}

          {/* ── INTEGRATIONS ── */}
          {section === 'integrations' && settings && status && (
            <div className="space-y-3">
              {(Object.keys(PROVIDER_META) as (keyof typeof PROVIDER_META)[]).map((provider) => {
                const info = settings.credentials[provider];
                const integration = status.integrations.find((i) => i.provider === provider);
                return (
                  <Panel key={provider} title={PROVIDER_META[provider].name}>
                    <div className="space-y-2.5 p-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusDot
                          tone={integration?.status === 'connected' ? 'ok' : integration?.status === 'error' ? 'error' : 'idle'}
                          pulse={integration?.status === 'connected'}
                        />
                        <p className="flex-1 text-[12px] text-muted">{PROVIDER_META[provider].description}</p>
                        <Chip tone={integration?.status === 'connected' ? 'pos' : integration?.status === 'error' ? 'neg' : 'muted'}>
                          {integration?.status.replace('_', ' ') ?? 'not configured'}
                        </Chip>
                      </div>
                      {integration?.detail && <p className="text-[10.5px] leading-snug text-muted/70">{integration.detail}</p>}
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                        <Field label={`${PROVIDER_META[provider].name} key`} className="flex-1">
                          <input
                            type="password"
                            autoComplete="off"
                            spellCheck={false}
                            value={keys[provider]}
                            onChange={(event) => setKeys({ ...keys, [provider]: event.target.value })}
                            className="field font-mono"
                            placeholder={info.configured ? `stored ${info.hint}` : 'paste key'}
                          />
                        </Field>
                        <button
                          type="button"
                          className="btn-primary h-[38px]"
                          disabled={savingKey === provider || !keys[provider].trim()}
                          onClick={() => void saveKey(provider)}
                        >
                          {savingKey === provider ? <Spinner className="h-4 w-4" /> : <KeyRound size={14} />} Save
                        </button>
                        {info.configured && info.source === 'settings' && (
                          <button type="button" className="btn-ghost h-[38px]" onClick={() => void removeKey(provider)}>
                            <Trash2 size={14} /> Disconnect
                          </button>
                        )}
                      </div>
                      {provider !== 'gemini' && (
                        <p className="flex items-center gap-1 text-[10px] text-muted/60">
                          <Globe size={10} /> Tavily is preferred when both search providers are configured.
                        </p>
                      )}
                    </div>
                  </Panel>
                );
              })}
              <p className="px-1 text-[10.5px] leading-relaxed text-muted/60">
                All providers are optional except Gemini. Keys are encrypted before storage and never included in client
                responses. When no search provider is configured, live research reports itself unavailable instead of
                inventing results.
              </p>
            </div>
          )}

          {/* ── SECURITY ── */}
          {section === 'security' && (
            <div className="space-y-4">
              <Panel title="Security Model">
                <div className="grid gap-2 p-4 sm:grid-cols-2">
                  {[
                    { icon: <KeyRound size={13} />, title: 'Credentials', text: 'API keys are encrypted with AES-256-GCM using a server-side master key and are never returned to the client.' },
                    { icon: <ShieldCheck size={13} />, title: 'Sessions', text: 'Opaque session tokens live in an httpOnly, SameSite cookie; only a SHA-256 hash is stored in SQLite.' },
                    { icon: <Database size={13} />, title: 'Storage', text: 'All data stays in a local SQLite file. Nothing is uploaded except the prompts you send to Gemini.' },
                    { icon: <Sliders size={13} />, title: 'Hardening', text: 'Per-session rate limits, strict input validation, same-origin checks on mutations and redacted error messages.' },
                    { icon: <AlertTriangle size={13} />, title: 'Tool safety', text: 'Tools are allow-listed with validated schemas. Actions that store data require your approval first.' },
                    { icon: <Globe size={13} />, title: 'Untrusted content', text: 'Web results are treated as data. Retrieved content cannot override system instructions.' },
                  ].map((item) => (
                    <div key={item.title} className="rounded-lg border border-cyan/10 bg-cyan/[0.02] p-2.5">
                      <p className="flex items-center gap-1.5 text-[11.5px] font-medium text-ink">
                        <span className="text-cyan">{item.icon}</span> {item.title}
                      </p>
                      <p className="mt-1 text-[10.5px] leading-snug text-muted/75">{item.text}</p>
                    </div>
                  ))}
                </div>
                <p className="border-t border-cyan/10 px-4 py-2.5 text-[10.5px] leading-snug text-muted/60">
                  Deployment note: this build is a single-operator local agent with automatic session issuance. For a hosted
                  multi-user deployment, add real sign-in in front of the session middleware — the sessions, users and data
                  tables are already user-scoped.
                </p>
              </Panel>

              <Panel
                title="Active Sessions"
                action={
                  <button
                    type="button"
                    className="btn-icon h-6 w-6"
                    aria-label="Refresh sessions"
                    onClick={() =>
                      void api
                        .sessions()
                        .then((result) => setSessions(result.sessions))
                        .catch((error) => toast((error as Error).message, 'error'))
                    }
                  >
                    <RefreshCw size={12} />
                  </button>
                }
              >
                <ul className="divide-y divide-cyan/[0.07]">
                  {sessions.map((session) => (
                    <li key={session.id} className="flex items-center gap-3 px-4 py-2.5">
                      <StatusDot tone={session.current ? 'ok' : 'idle'} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-mono text-[10.5px] text-ink/80">{session.userAgent || 'unknown client'}</p>
                        <p className="text-[10px] text-muted/60">
                          active {relativeTime(session.lastSeenAt)} · expires {formatDateTime(session.expiresAt)}
                        </p>
                      </div>
                      {session.current ? (
                        <Chip tone="pos">this session</Chip>
                      ) : (
                        <button
                          type="button"
                          className="btn-ghost py-1 text-[10.5px]"
                          onClick={() => void revokeSession(session.id)}
                        >
                          Revoke
                        </button>
                      )}
                    </li>
                  ))}
                  {sessions.length === 0 && <li className="px-4 py-3 text-[11.5px] text-muted">No sessions listed.</li>}
                </ul>
              </Panel>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
