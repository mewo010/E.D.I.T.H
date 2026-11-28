import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { CoreState, Reminder, SearchResult, Task } from '@shared/types';
import {
  Activity,
  ArrowRight,
  Bell,
  Brain,
  Check,
  Clock,
  Code2,
  Database,
  Globe,
  ListTodo,
  Mic,
  RefreshCw,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
  Waves,
  X,
} from 'lucide-react';
import { AICore } from '../components/AICore';
import { Chip, Empty, Panel, Spinner, StatusDot } from '../components/ui';
import { useApp } from '../context/AppContext';
import { useSpeechRecognition } from '../hooks/useSpeech';
import { api } from '../lib/api';
import { formatDateTime, formatTime, isOverdue, isToday, relativeTime, untilTime } from '../lib/format';

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return 'Working late';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

function ClockPanel() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <Panel className="overflow-hidden">
      <div className="px-4 py-3.5">
        <div className="flex items-center justify-between">
          <span className="hud-label">Local time</span>
          <Chip>
            <Clock size={9} /> live
          </Chip>
        </div>
        <p className="mt-1 font-mono text-[32px] leading-none tracking-[0.04em] text-ink glow-text">
          {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
        </p>
        <p className="mt-1.5 text-[11.5px] text-muted">
          {now.toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
        </p>
        <p className="mt-0.5 font-mono text-[10px] text-muted/60">
          {Intl.DateTimeFormat().resolvedOptions().timeZone}
        </p>
        <div className="mt-2.5 flex gap-[3px]" aria-hidden>
          {Array.from({ length: 24 }).map((_, index) => (
            <span
              key={index}
              className={`h-1.5 flex-1 ${index < now.getHours() ? 'bg-cyan/45' : 'bg-cyan/10'}`}
            />
          ))}
        </div>
      </div>
    </Panel>
  );
}

export default function Dashboard() {
  const { status, prefs, refreshStatus, toast, stopSpeaking, voice, recognitionSupported } = useApp();
  const navigate = useNavigate();
  const [input, setInput] = useState('');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [researchQuery, setResearchQuery] = useState('');
  const [researchResults, setResearchResults] = useState<SearchResult[] | null>(null);
  const [researching, setResearching] = useState(false);
  const [researchError, setResearchError] = useState<string | null>(null);
  const [notifyPermission, setNotifyPermission] = useState<NotificationPermission | 'unsupported'>(
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  );
  const notifiedRef = useRef<Set<string>>(new Set());
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const aiReady = status?.ai.configured ?? false;

  const loadData = async () => {
    try {
      const [taskResult, reminderResult] = await Promise.all([api.tasks('?status=todo'), api.reminders()]);
      setTasks(taskResult.tasks);
      setReminders(reminderResult.reminders);
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setLoadingData(false);
    }
  };

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const recognition = useSpeechRecognition({
    lang: prefs?.voice.language ?? 'en-US',
    onFinal: (text) => setInput((current) => (current ? `${current} ${text}` : text)),
  });

  const overdueReminders = reminders.filter((r) => isOverdue(r.remindAt));

  // Fire OS/browser notifications for reminders that come due while the app is open.
  useEffect(() => {
    if (notifyPermission !== 'granted') return;
    const notifyDue = () => {
      const now = Date.now();
      for (const reminder of reminders) {
        const due = new Date(reminder.remindAt).getTime();
        if (reminder.dismissed || Number.isNaN(due)) continue;
        if (due <= now && now - due < 300_000 && !notifiedRef.current.has(reminder.id)) {
          notifiedRef.current.add(reminder.id);
          try {
            new Notification('E.D.I.T.H. reminder', { body: reminder.title, icon: '/edith.svg', tag: reminder.id });
          } catch {
            /* notifications unsupported at runtime */
          }
        }
      }
    };
    notifyDue();
    const timer = setInterval(notifyDue, 20_000);
    return () => clearInterval(timer);
  }, [reminders, notifyPermission]);

  const requestNotifications = useCallback(async () => {
    if (typeof Notification === 'undefined') {
      toast('This browser does not support desktop notifications.', 'error');
      return;
    }
    const permission = await Notification.requestPermission();
    setNotifyPermission(permission);
    if (permission === 'granted') toast('Desktop notifications enabled', 'success');
    else toast('Notification permission was not granted.', 'info');
  }, [toast]);

  const coreState: CoreState = recognition.listening ? 'listening' : voice.speaking ? 'speaking' : 'idle';

  const focusedTasks = useMemo(() => {
    const dueToday = tasks.filter((t) => isToday(t.dueDate));
    const important = tasks.filter((t) => !isToday(t.dueDate) && (t.priority === 'high' || t.priority === 'critical'));
    return [...dueToday, ...important].slice(0, 4);
  }, [tasks]);

  const submit = () => {
    const text = input.trim();
    if (!text) return;
    if (!aiReady) {
      toast('Groq is not configured yet. Add an API key in Settings → AI.', 'error');
      navigate('/settings?section=ai');
      return;
    }
    navigate(`/chat?prompt=${encodeURIComponent(text)}`);
  };

  const runResearch = async () => {
    const query = researchQuery.trim();
    if (query.length < 2) return;
    setResearching(true);
    setResearchError(null);
    try {
      const result = await api.webSearch(query);
      setResearchResults(result.results);
    } catch (error) {
      setResearchError((error as Error).message);
      setResearchResults(null);
    } finally {
      setResearching(false);
    }
  };

  const completeTask = async (task: Task) => {
    setTasks((current) => current.filter((t) => t.id !== task.id));
    try {
      await api.updateTask(task.id, { status: 'done' });
      toast(`Task completed: ${task.title}`, 'success');
      void refreshStatus();
    } catch (error) {
      toast((error as Error).message, 'error');
      void loadData();
    }
  };

  const refreshAll = async () => {
    await Promise.all([refreshStatus(), loadData()]);
    toast('System status refreshed', 'success');
  };

  const lastSuccess = status?.ai.lastSuccessAt;

  return (
    <div className="grid gap-3 p-3 sm:p-4 xl:grid-cols-[270px_minmax(0,1fr)_300px] 2xl:grid-cols-[290px_minmax(0,1fr)_320px]">
      {/* ── LEFT ───────────────────────────────────────────── */}
      <div className="order-2 space-y-4 xl:order-1">
        <Panel
          title="System Status"
          action={
            <button type="button" onClick={refreshAll} className="btn-icon h-6 w-6" aria-label="Refresh status">
              <RefreshCw size={12} />
            </button>
          }
        >
          <div className="space-y-0.5 px-3 py-2.5">
            {[
              {
                icon: <Database size={12} />,
                label: 'Datastore',
                value: 'SQLite online',
                tone: status ? ('ok' as const) : ('idle' as const),
              },
              {
                icon: <Sparkles size={12} />,
                label: 'AI engine',
                value: aiReady ? status?.ai.model ?? 'Groq' : 'not configured',
                tone: aiReady ? ('ok' as const) : ('warn' as const),
              },
              {
                icon: <Activity size={12} />,
                label: 'API link',
                value: lastSuccess ? `ok · ${relativeTime(lastSuccess)}` : aiReady ? 'untested' : 'inactive',
                tone: lastSuccess ? ('ok' as const) : aiReady ? ('warn' as const) : ('idle' as const),
              },
              {
                icon: <Waves size={12} />,
                label: 'Voice module',
                value: recognitionSupported
                  ? voice.supported
                    ? 'I/O ready'
                    : 'input only'
                  : 'unsupported browser',
                tone: recognitionSupported ? ('ok' as const) : ('warn' as const),
              },
              {
                icon: <Brain size={12} />,
                label: 'Memory core',
                value: `${status?.counts.memories ?? 0} entries`,
                tone: 'ok' as const,
              },
              {
                icon: <Clock size={12} />,
                label: 'Server uptime',
                value: status ? `${Math.floor(status.server.uptimeSeconds / 60)}m` : '—',
                tone: status ? ('ok' as const) : ('idle' as const),
              },
            ].map((row) => (
              <div key={row.label} className="flex items-center gap-2 py-[5px]">
                <span className="text-muted/70">{row.icon}</span>
                <span className="flex-1 text-[12px] text-muted">{row.label}</span>
                <StatusDot tone={row.tone} />
                <span className="max-w-[110px] truncate font-mono text-[10.5px] text-ink/80">{row.value}</span>
              </div>
            ))}
          </div>
          {status?.ai.lastError && (
            <div className="mx-3 mb-3 rounded border border-neg/25 bg-neg/10 px-2 py-1.5 text-[10.5px] leading-snug text-neg/90">
              {status.ai.lastError}
            </div>
          )}
        </Panel>

        <Panel title="Quick Actions">
          <div className="grid grid-cols-2 gap-1.5 p-2.5">
            {[
              { label: 'New chat', icon: <Sparkles size={13} />, to: '/chat?new=1' },
              { label: 'Add task', icon: <ListTodo size={13} />, to: '/productivity?tab=tasks' },
              { label: 'Memory', icon: <Brain size={13} />, to: '/memory' },
              { label: 'Developer', icon: <Code2 size={13} />, to: '/developer' },
            ].map((action) => (
              <button
                key={action.label}
                type="button"
                onClick={() => navigate(action.to)}
                className="flex items-center gap-2 rounded-lg border border-cyan/10 bg-cyan/[0.03] px-2.5 py-2 text-left text-[11.5px] text-ink/80 transition hover:border-cyan/30 hover:bg-cyan/[0.08] hover:text-ink"
              >
                <span className="text-cyan">{action.icon}</span>
                {action.label}
              </button>
            ))}
          </div>
        </Panel>

        <Panel
          title="Web Intelligence"
          action={
            <Chip tone={status?.integrations.find((i) => i.provider === 'tavily' || i.provider === 'brave')?.status === 'connected' ? 'pos' : 'muted'}>
              <Globe size={9} /> {status?.integrations.find((i) => i.provider === 'tavily' || i.provider === 'brave')?.status === 'connected' ? 'online' : 'offline'}
            </Chip>
          }
        >
          <div className="p-2.5">
            <div className="flex gap-1.5">
              <input
                className="field-sm"
                placeholder="Search the live web…"
                value={researchQuery}
                onChange={(event) => setResearchQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void runResearch();
                }}
                aria-label="Web research query"
              />
              <button
                type="button"
                onClick={() => void runResearch()}
                disabled={researching || researchQuery.trim().length < 2}
                className="btn-ghost px-2"
                aria-label="Run web search"
              >
                {researching ? <Spinner className="h-3.5 w-3.5" /> : <ArrowRight size={14} />}
              </button>
            </div>
            {researchError && (
              <p className="mt-2 text-[11px] leading-snug text-warn/90">
                {researchError}{' '}
                <button type="button" className="underline" onClick={() => navigate('/settings?section=integrations')}>
                  Configure
                </button>
              </p>
            )}
            {researchResults && (
              <ul className="mt-2 space-y-1.5">
                {researchResults.slice(0, 3).map((result) => (
                  <li key={result.url}>
                    <a
                      href={result.url}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="block truncate text-[11.5px] text-cyan hover:underline"
                    >
                      {result.title}
                    </a>
                    <p className="line-clamp-2 text-[10.5px] leading-snug text-muted/80">{result.snippet}</p>
                  </li>
                ))}
                {researchResults.length === 0 && <li className="text-[11px] text-muted">No results returned.</li>}
              </ul>
            )}
            {!researchResults && !researchError && (
              <p className="mt-2 text-[10.5px] leading-snug text-muted/60">
                Live research requires a Tavily or Brave key. E.D.I.T.H. never fabricates sources.
              </p>
            )}
          </div>
        </Panel>
      </div>

      {/* ── CENTER ─────────────────────────────────────────── */}
      <div className="order-1 flex min-h-[560px] flex-col xl:order-2">
        <div className="flex flex-col items-center px-2 pt-1 text-center">
          <p className="font-tech text-[10px] uppercase tracking-[0.4em] text-muted/70">
            {greeting()}, {prefs?.general.userName ?? 'Operator'}
          </p>
          <h2 className="mt-1.5 font-tech text-xl font-semibold tracking-wide text-ink sm:text-2xl">
            {prefs?.general.assistantName ?? 'E.D.I.T.H.'} is standing by
          </h2>
          <p className="mt-1 max-w-md text-[12px] leading-relaxed text-muted">
            {aiReady
              ? 'Ask anything, issue a command, or speak. Tools are available for tasks, notes, memory and research.'
              : 'Core intelligence is offline. Connect a Groq API key to bring the assistant online.'}
          </p>
        </div>

        <div className="flex flex-1 flex-col items-center justify-center gap-5 py-4">
          <div className="relative">
            <AICore state={coreState} size={380} onClick={() => inputRef.current?.focus()} />
          </div>

          {overdueReminders.length > 0 && (
            <div className="flex w-full max-w-lg items-start gap-2 rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-[11.5px] text-warn">
              <Bell size={14} className="mt-0.5 shrink-0" />
              <p>
                {overdueReminders.length} reminder{overdueReminders.length > 1 ? 's' : ''} past due: {overdueReminders[0].title}
                {overdueReminders.length > 1 ? ` +${overdueReminders.length - 1} more` : ''}.{' '}
                <button type="button" className="underline" onClick={() => navigate('/productivity?tab=reminders')}>
                  Review
                </button>
              </p>
            </div>
          )}

          {!aiReady && (
            <div className="w-full max-w-lg rounded-lg border border-cyan/20 bg-cyan/[0.05] p-3">
              <p className="flex items-center gap-2 font-tech text-[11px] uppercase tracking-[0.18em] text-cyan">
                <Settings2 size={13} /> Setup required
              </p>
              <p className="mt-1 text-[12px] leading-relaxed text-muted">
                Add your Groq API key in Settings → AI. The key is encrypted on the server and never reaches
                the browser.
              </p>
              <button type="button" className="btn-ghost mt-2 py-1 text-[11.5px]" onClick={() => navigate('/settings?section=ai')}>
                Open AI configuration
              </button>
            </div>
          )}
        </div>

        {/* Command bar */}
        <div className="mx-auto w-full max-w-3xl px-1 pb-2">
          <div className="panel corner-frame p-2.5">
            <div className="flex items-end gap-2">
              <button
                type="button"
                onClick={() => (recognition.listening ? recognition.stop() : recognition.start())}
                disabled={!aiReady}
                className={`btn h-10 w-10 shrink-0 rounded-lg ${
                  recognition.listening
                    ? 'animate-pulse border border-cyan/60 bg-cyan/20 text-cyan'
                    : 'border border-cyan/15 bg-white/[0.02] text-muted hover:text-cyan'
                }`}
                aria-label={recognition.listening ? 'Stop listening' : 'Start voice input'}
                aria-pressed={recognition.listening}
                title={recognitionSupported ? 'Voice input' : 'Speech recognition unsupported in this browser'}
              >
                <Mic size={17} />
              </button>
              <textarea
                ref={inputRef}
                value={recognition.interim ? `${input} ${recognition.interim}`.trim() : input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    submit();
                  }
                }}
                rows={1}
                placeholder={aiReady ? 'Issue a command or ask a question…' : 'Configure Groq to begin'}
                aria-label="Command input"
                className="max-h-32 min-h-10 flex-1 resize-none bg-transparent px-1 py-2 text-[13.5px] text-ink outline-none placeholder:text-muted/50"
              />
              <button
                type="button"
                onClick={submit}
                disabled={!input.trim() || !aiReady}
                className="btn-primary h-10 w-10 shrink-0 rounded-lg p-0"
                aria-label="Send message"
              >
                <Send size={16} />
              </button>
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-cyan/10 px-1 pt-1.5">
              <div className="flex min-w-0 items-center gap-2 text-[10px] text-muted/70">
                <StatusDot tone={recognition.listening ? 'warn' : recognitionSupported ? 'ok' : 'idle'} pulse={recognition.listening} />
                <span className="truncate font-tech uppercase tracking-[0.14em]">
                  {recognition.listening
                    ? 'Listening — speak now'
                    : recognitionSupported
                      ? 'Voice input ready'
                      : 'Voice input unsupported in this browser'}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {voice.speaking && (
                  <button
                    type="button"
                    onClick={stopSpeaking}
                    className="inline-flex items-center gap-1 rounded border border-pos/30 bg-pos/10 px-1.5 py-0.5 font-tech text-[9.5px] uppercase tracking-wider text-pos"
                  >
                    <VolumeX size={10} /> stop
                  </button>
                )}
                <span className="inline-flex items-center gap-1 font-tech text-[9.5px] uppercase tracking-wider text-muted/60">
                  <Volume2 size={10} />
                  {prefs?.voice.autoSpeak ? 'auto-speech on' : 'speech manual'}
                </span>
              </div>
            </div>
          </div>
          {recognition.error && <p className="mt-1.5 px-1 text-[11px] text-warn">{recognition.error}</p>}
        </div>
      </div>

      {/* ── RIGHT ──────────────────────────────────────────── */}
      <div className="order-3 space-y-4">
        <ClockPanel />

        <Panel
          title="Daily Tasks"
          action={
            <button type="button" onClick={() => navigate('/productivity?tab=tasks')} className="text-[10px] text-cyan/70 hover:text-cyan">
              all
            </button>
          }
        >
          <div className="px-3 py-2">
            {loadingData ? (
              <div className="flex justify-center py-4">
                <Spinner className="h-4 w-4 text-cyan/60" />
              </div>
            ) : focusedTasks.length === 0 ? (
              <p className="py-2 text-[11.5px] text-muted/70">No tasks due today. Queue is clear.</p>
            ) : (
              <ul className="divide-y divide-cyan/[0.07]">
                {focusedTasks.map((task) => (
                  <li key={task.id} className="flex items-start gap-2 py-1.5">
                    <button
                      type="button"
                      onClick={() => void completeTask(task)}
                      className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border border-cyan/30 text-transparent transition hover:border-cyan hover:text-cyan"
                      aria-label={`Complete ${task.title}`}
                    >
                      <Check size={11} />
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] text-ink/90">{task.title}</p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-[10px] text-muted/60">
                        <span className={task.priority === 'critical' ? 'text-neg' : task.priority === 'high' ? 'text-warn' : ''}>
                          {task.priority}
                        </span>
                        <span>·</span>
                        <span>{task.dueDate ? (isToday(task.dueDate) ? 'today' : formatDateTime(task.dueDate)) : 'no due date'}</span>
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Panel>

        <Panel
          title="Reminders"
          action={
            <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
              {notifyPermission === 'default' && (
                <button type="button" onClick={() => void requestNotifications()} className="text-[10px] text-cyan/80 hover:text-cyan">
                  enable alerts
                </button>
              )}
              <button type="button" onClick={() => navigate('/productivity?tab=reminders')} className="text-[10px] text-cyan/70 hover:text-cyan">
                manage
              </button>
            </div>
          }
        >
          <div className="px-3 py-2">
            {reminders.length === 0 ? (
              <p className="py-2 text-[11.5px] text-muted/70">No active reminders.</p>
            ) : (
              <ul className="space-y-2">
                {reminders.slice(0, 3).map((reminder) => (
                  <li key={reminder.id} className="flex items-start gap-2">
                    <Bell size={12} className={`mt-0.5 shrink-0 ${isOverdue(reminder.remindAt) ? 'text-warn' : 'text-cyan/70'}`} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] text-ink/90">{reminder.title}</p>
                      <p className="font-mono text-[10px] text-muted/60">
                        {formatTime(reminder.remindAt)} · {untilTime(reminder.remindAt)}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Panel>

        <Panel
          title="Recent Activity"
          action={
            <span className="flex items-center gap-1 font-tech text-[9px] uppercase tracking-wider text-muted/50">
              <ShieldCheck size={10} /> audited
            </span>
          }
        >
          <div className="px-3 py-2">
            {!status?.activity.length ? (
              <Empty title="No activity yet" subtitle="Actions and tool calls will be logged here." />
            ) : (
              <ul className="space-y-2">
                {status.activity.slice(0, 6).map((entry) => (
                  <li key={entry.id} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-cyan/60" />
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-[11.5px] leading-snug text-ink/80">{entry.message}</p>
                      <p className="font-mono text-[9.5px] uppercase tracking-wide text-muted/50">
                        {entry.kind} · {relativeTime(entry.createdAt)}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Panel>

        {status && status.integrations.some((i) => i.status === 'error') && (
          <Panel title="Notifications">
            <div className="space-y-2 px-3 py-2.5">
              {status.integrations
                .filter((i) => i.status === 'error')
                .map((integration) => (
                  <div key={integration.provider} className="flex items-start gap-2">
                    <X size={13} className="mt-0.5 shrink-0 text-neg" />
                    <p className="text-[11px] leading-snug text-muted">
                      <span className="text-ink/90">{integration.name}</span>: {integration.detail}
                    </p>
                  </div>
                ))}
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
}
