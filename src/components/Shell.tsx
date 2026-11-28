import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  Brain,
  Code2,
  Cpu,
  LayoutDashboard,
  ListTodo,
  Menu,
  MessagesSquare,
  Mic,
  MicOff,
  Monitor,
  Settings as SettingsIcon,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useVoiceActivation } from './VoiceActivation';
import { desktopApi } from '../lib/api';
import { StatusDot } from './ui';

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/chat', label: 'Conversations', icon: MessagesSquare },
  { to: '/memory', label: 'Memory', icon: Brain },
  { to: '/productivity', label: 'Productivity', icon: ListTodo },
  { to: '/developer', label: 'Developer', icon: Code2 },
  { to: '/desktop', label: 'PC Control', icon: Monitor },
  { to: '/settings', label: 'Settings', icon: SettingsIcon },
];

const TITLES: Record<string, { title: string; subtitle: string }> = {
  '/': { title: 'Command Center', subtitle: 'System overview and direct access' },
  '/chat': { title: 'Conversations', subtitle: 'Reasoning, research and execution' },
  '/memory': { title: 'Memory Core', subtitle: 'Approved long-term knowledge' },
  '/productivity': { title: 'Productivity', subtitle: 'Tasks, reminders, notes and projects' },
  '/developer': { title: 'Developer Workspace', subtitle: 'Code generation, review and analysis' },
  '/desktop': { title: 'PC Control', subtitle: 'Applications, windows, files, screen and system' },
  '/settings': { title: 'System Settings', subtitle: 'Configuration, integrations and security' },
};

function NavItem({
  item,
  index,
  onNavigate,
}: {
  item: (typeof NAV)[number];
  index: number;
  onNavigate?: () => void;
}) {
  const { status } = useApp();
  const Icon = item.icon;
  const badge =
    item.to === '/productivity' && status?.counts.tasksOpen
      ? status.counts.tasksOpen
      : item.to === '/memory' && status?.counts.memories
        ? status.counts.memories
        : null;
  return (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      className={({ isActive }) =>
        `group relative flex items-center gap-2.5 px-3 py-2.5 text-[11.5px] uppercase tracking-[0.16em] transition ${
          isActive
            ? 'bg-cyan/[0.08] text-ink shadow-[inset_0_0_0_1px_rgba(0,200,255,0.2)]'
            : 'text-muted/85 hover:bg-white/[0.03] hover:text-ink'
        }`
      }
    >
      {({ isActive }) => (
        <>
          <span
            className={`absolute left-0 top-1/2 h-full w-[2px] -translate-y-1/2 transition-all ${
              isActive ? 'bg-cyan shadow-glow' : 'bg-transparent'
            }`}
          />
          <span className={`font-mono text-[9px] ${isActive ? 'text-cyan/90' : 'text-muted/40'}`}>
            {String(index + 1).padStart(2, '0')}
          </span>
          <Icon size={15} className={isActive ? 'text-cyan' : 'text-muted group-hover:text-cyan/80'} />
          <span className="flex-1 font-tech font-medium">{item.label}</span>
          {badge !== null && (
            <span className="rounded bg-cyan/10 px-1.5 py-0.5 font-mono text-[10px] text-cyan">{badge}</span>
          )}
        </>
      )}
    </NavLink>
  );
}

function Brand() {
  const { prefs } = useApp();
  return (
    <div className="relative flex items-center gap-3 px-4 pb-5 pt-5">
      {/* Reactor mark: rotating outer ring around a lit core. */}
      <div className="relative flex h-10 w-10 shrink-0 items-center justify-center">
        <span className="absolute inset-0 rounded-full border border-cyan/25" />
        <span className="absolute inset-[3px] animate-spin-slow rounded-full border border-dashed border-cyan/40" />
        <span className="absolute inset-0 rounded-full bg-cyan/20 blur-md" />
        <Cpu size={17} className="relative text-cyan" />
      </div>
      <div className="min-w-0">
        <p className="truncate font-tech text-[16px] font-bold tracking-[0.3em] text-ink glow-text">
          {prefs?.general.assistantName ?? 'E.D.I.T.H.'}
        </p>
        <p className="truncate font-tech text-[8.5px] uppercase tracking-[0.28em] text-cyan/50">
          Mark LVII · Interface
        </p>
      </div>
    </div>
  );
}

function VoiceStatusControl() {
  const { micEnabled, setMicEnabled, label, wakeEnabled, wakeState, wakeError } = useVoiceActivation();
  return (
    <button
      type="button"
      onClick={() => void setMicEnabled(!micEnabled)}
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-tech text-[10px] uppercase tracking-[0.14em] transition ${
        micEnabled
          ? wakeEnabled && wakeState === 'listening'
            ? 'border-pos/35 bg-pos/10 text-pos'
            : 'border-cyan/20 bg-cyan/[0.05] text-cyan'
          : 'border-neg/35 bg-neg/10 text-neg'
      }`}
      aria-pressed={micEnabled}
      title={
        micEnabled
          ? wakeEnabled
            ? wakeError ?? 'Microphone active — click to mute all listening'
            : 'Microphone ready — click to mute all listening'
          : 'Microphone muted — click to allow push-to-talk and the wake word'
      }
    >
      {micEnabled ? <Mic size={11} /> : <MicOff size={11} />}
      <span className="hidden md:inline">{label}</span>
      {micEnabled && wakeEnabled && wakeState === 'listening' && <StatusDot tone="ok" pulse />}
    </button>
  );
}

function EmergencyStopButton() {
  const { status, toast, refreshStatus } = useApp();
  if (!status?.desktop.enabled) return null;
  const stopped = status.desktop.emergencyStopped;
  return (
    <button
      type="button"
      className={`btn-icon ${stopped ? 'text-neg' : 'hover:text-neg'}`}
      title={stopped ? 'Emergency stop engaged — open PC Control to clear it' : 'Emergency stop: block every PC action now'}
      aria-label={stopped ? 'Emergency stop engaged' : 'Emergency stop'}
      onClick={() => {
        if (stopped) return;
        void desktopApi
          .emergencyStop()
          .then(() => {
            toast('Emergency stop engaged — PC control is blocked', 'success');
            void refreshStatus();
          })
          .catch((error: Error) => toast(error.message, 'error'));
      }}
    >
      <ShieldAlert size={16} className={stopped ? 'text-neg' : ''} />
    </button>
  );
}

function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="hidden text-right sm:block">
      <p className="font-mono text-[17px] leading-none tracking-[0.06em] text-ink glow-text">
        {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
      </p>
      <p className="mt-1 font-tech text-[8.5px] uppercase tracking-[0.24em] text-cyan/50">
        {now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}
      </p>
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { status, toasts, dismissToast, settings, prefs } = useApp();
  const { micEnabled } = useVoiceActivation();
  const location = useLocation();
  const navigate = useNavigate();
  const [drawer, setDrawer] = useState(false);

  useEffect(() => {
    setDrawer(false);
  }, [location.pathname]);

  const base = `/${location.pathname.split('/')[1] ?? ''}`;
  const meta = TITLES[base] ?? TITLES['/'];
  const aiReady = status?.ai.configured;
  const providerLabel = status?.ai.model ?? 'not configured';

  return (
    <div className="flex min-h-screen">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[236px] flex-col border-r border-cyan/10 bg-abyss/70 backdrop-blur-xl lg:flex">
        <Brand />
        <div className="mx-4 mb-3 flex items-center gap-2">
          <span className="h-px flex-1 bg-gradient-to-r from-cyan/40 to-transparent" />
          <span className="font-mono text-[8px] uppercase tracking-[0.3em] text-muted/40">sys</span>
        </div>
        <nav className="flex-1 space-y-0.5 px-2.5" aria-label="Primary">
          {NAV.map((item, index) => (
            <NavItem key={item.to} item={item} index={index} />
          ))}
        </nav>
        <div className="border-t border-cyan/10 p-3">
          <div className="rounded-lg border border-cyan/10 bg-cyan/[0.03] p-2.5">
            <div className="flex items-center justify-between">
              <span className="hud-label">AI Engine</span>
              <StatusDot tone={aiReady ? 'ok' : 'warn'} pulse={!!aiReady} />
            </div>
            <p className="mt-1.5 truncate font-mono text-[11px] text-ink/80">{providerLabel}</p>
            <p className="mt-0.5 text-[10px] text-muted/70">
              {aiReady ? 'Groq link nominal' : 'Add an API key to enable'}
            </p>
            <button
              type="button"
              onClick={() => navigate('/settings')}
              className="mt-2 w-full rounded border border-cyan/15 py-1 text-[10.5px] uppercase tracking-wider text-cyan/80 transition hover:bg-cyan/10"
            >
              Configure
            </button>
          </div>
          <p className="mt-2 flex items-center justify-between font-mono text-[9.5px] text-muted/50">
            <span>v{settings?.environment.version ?? '1.0.0'}</span>
            <span className="flex items-center gap-1">
              <ShieldCheck size={10} /> local-first
            </span>
          </p>
        </div>
      </aside>

      {/* Mobile drawer */}
      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-void/80 backdrop-blur-sm" onClick={() => setDrawer(false)} />
          <aside className="relative flex h-full w-[264px] flex-col border-r border-cyan/15 bg-abyss">
            <div className="flex items-center justify-between pr-2">
              <Brand />
              <button type="button" className="btn-icon" onClick={() => setDrawer(false)} aria-label="Close menu">
                <X size={16} />
              </button>
            </div>
            <nav className="flex-1 space-y-0.5 px-2.5" aria-label="Primary">
              {NAV.map((item, index) => (
                <NavItem key={item.to} item={item} index={index} onNavigate={() => setDrawer(false)} />
              ))}
            </nav>
            <div className="border-t border-cyan/10 p-3 text-[11px] text-muted">
              <span className="flex items-center gap-1.5">
                <StatusDot tone={aiReady ? 'ok' : 'warn'} /> {providerLabel}
              </span>
            </div>
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col lg:pl-[236px]">
        <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-cyan/15 bg-void/80 px-4 py-2.5 backdrop-blur-xl sm:px-6">
          <button
            type="button"
            className="btn-icon lg:hidden"
            onClick={() => setDrawer(true)}
            aria-label="Open navigation"
          >
            <Menu size={18} />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="hidden h-[3px] w-6 bg-cyan shadow-glow sm:block" />
              <h1 className="truncate font-tech text-[15px] font-semibold uppercase tracking-[0.26em] text-ink">
                {meta.title}
              </h1>
            </div>
            <p className="mt-0.5 hidden truncate font-tech text-[9.5px] uppercase tracking-[0.2em] text-muted/70 sm:block">
              {meta.subtitle}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden items-center gap-1.5 rounded-md border border-cyan/15 bg-cyan/[0.05] px-2 py-1 font-tech text-[10px] uppercase tracking-[0.16em] text-cyan xl:inline-flex">
              <Activity size={11} /> {aiReady ? 'systems nominal' : 'setup required'}
            </span>
            <VoiceStatusControl />
            <EmergencyStopButton />
            <Clock />
            <NavLink
              to="/settings"
              className="btn-icon"
              aria-label="Settings"
              title="Settings"
            >
              <SettingsIcon size={17} />
            </NavLink>
            <NavLink
              to="/settings"
              className="flex items-center gap-2 rounded-lg border border-cyan/15 bg-cyan/[0.04] pl-1 pr-2.5 py-1 transition hover:border-cyan/35"
              aria-label="Profile and session controls"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-md bg-cyan/15 font-tech text-[10px] font-bold text-cyan">
                {(prefs?.general.userName ?? 'OP').slice(0, 2).toUpperCase()}
              </span>
              <span className="hidden max-w-[110px] truncate text-[11.5px] text-ink/80 sm:block">
                {prefs?.general.userName ?? 'Operator'}
              </span>
            </NavLink>
          </div>
        </header>

        <main className="min-w-0 flex-1">{children}</main>

        {/* Foot rail, as on the reference HUD: the live subsystems, always visible. */}
        <footer className="hidden items-center justify-between border-t border-cyan/15 bg-void/70 px-5 py-1.5 font-tech text-[9px] uppercase tracking-[0.24em] text-muted/55 md:flex">
          <span className="flex items-center gap-5">
            <span className="flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 rounded-full ${aiReady ? 'bg-pos' : 'bg-warn'}`} />
              engine · {aiReady ? 'linked' : 'offline'}
            </span>
            <span className="flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 rounded-full ${micEnabled ? 'bg-cyan' : 'bg-muted/50'}`} />
              mic · {micEnabled ? 'live' : 'muted'}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-pos" />
              datastore · sqlite
            </span>
          </span>
          <span className="flex items-center gap-5">
            <span className="text-muted/40">protocol · lvii</span>
            <span className="text-cyan/45">v{settings?.environment.version ?? '1.0.0'}</span>
          </span>
        </footer>
      </div>

      {/* Toasts */}
      <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[min(92vw,380px)] flex-col gap-2">
        {toasts.map((toastItem) => (
          <div
            key={toastItem.id}
            role="status"
            className={`pointer-events-auto flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-[12.5px] shadow-glow backdrop-blur-xl ${
              toastItem.kind === 'error'
                ? 'border-neg/40 bg-neg/15 text-ink'
                : toastItem.kind === 'success'
                  ? 'border-pos/40 bg-pos/15 text-ink'
                  : 'border-cyan/25 bg-panel/95 text-ink'
            }`}
          >
            <span className="mt-0.5">
              {toastItem.kind === 'error' ? (
                <X size={14} className="text-neg" />
              ) : toastItem.kind === 'success' ? (
                <ShieldCheck size={14} className="text-pos" />
              ) : (
                <Cpu size={14} className="text-cyan" />
              )}
            </span>
            <p className="flex-1 leading-snug">{toastItem.message}</p>
            <button
              type="button"
              onClick={() => dismissToast(toastItem.id)}
              className="text-muted hover:text-ink"
              aria-label="Dismiss notification"
            >
              <X size={13} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
