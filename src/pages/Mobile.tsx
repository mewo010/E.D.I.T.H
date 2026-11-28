/**
 * E.D.I.T.H. mobile companion (Android PWA).
 *
 * Its own mobile-first shell — not a compressed desktop page — with a pairing
 * gate, live PC telemetry, chat, approved PC control, screenshots, Wake-on-LAN
 * and connection settings. It authenticates only with the paired device token;
 * no API key or server session cookie is used or stored here.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Activity,
  ArrowLeft,
  Bell,
  Camera,
  ChevronRight,
  Cpu,
  Eye,
  FolderOpen,
  Github,
  Home,
  Keyboard,
  LayoutGrid,
  MessageSquare,
  Mic,
  MicOff,
  Monitor,
  Power,
  QrCode,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { streamChat } from '../lib/api';
import type { Message } from '@shared/types';
import { connectionLabel, type MobileNotification, type MobileStatus, type QuickAction } from '@shared/mobile';
import {
  MobileAuthError,
  clearSession,
  deviceLabel,
  devicePlatform,
  loadSession,
  mobileApi,
  saveSession,
  type StoredSession,
} from '../lib/mobile/client';
import { useSpeechRecognition, useSpeechSynthesis } from '../hooks/useSpeech';
import { ensureNotificationPermission, notificationSupport, notifyAlert, notifyOnce, registerServiceWorker } from '../lib/mobile/notify';

type Tab = 'home' | 'chat' | 'control' | 'screen' | 'connect';

const TABS: { id: Tab; label: string; icon: typeof Home }[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'control', label: 'Control', icon: LayoutGrid },
  { id: 'screen', label: 'Screen', icon: Monitor },
  { id: 'connect', label: 'Connect', icon: Wifi },
];

function tabFromUrl(): Tab {
  const value = new URLSearchParams(window.location.search).get('tab');
  return TABS.some((tab) => tab.id === value) ? (value as Tab) : 'home';
}

// ── Pairing ───────────────────────────────────────────────────────────────

interface PairPayload {
  u?: string;
  p?: string;
  t?: string;
  h?: string;
}

function decodePair(value: string): PairPayload | null {
  try {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
    return JSON.parse(atob(padded)) as PairPayload;
  } catch {
    return null;
  }
}

async function pairRequest<T>(base: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${base.replace(/\/$/, '')}/api${path}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(payload.error ?? `Pairing failed (${res.status})`);
  return payload;
}

function PairGate({ onPaired }: { onPaired: (session: StoredSession) => void }) {
  const [step, setStep] = useState<'enter' | 'waiting' | 'error'>('enter');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [hostName, setHostName] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanSupported, setScanSupported] = useState(false);
  const [status, setStatus] = useState<string>('pending');
  // Bumped once a prepared offer is in the ref. The polling effect waits for
  // it, because `setStep('waiting')` renders before the network round-trip has
  // stored the attempt — with only [step] as a dependency the effect ran once
  // with an empty ref and never started, so the phone never redeemed the
  // approved offer and both sides waited forever.
  const [attempt, setAttempt] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pending = useRef<{ base: string; handshake: Record<string, unknown>; id: string; secret: string } | null>(null);

  const base = useMemo(() => window.location.origin, []);

  useEffect(() => {
    setScanSupported(typeof window !== 'undefined' && 'BarcodeDetector' in window && Boolean(navigator.mediaDevices));
    const fragment = window.location.hash.replace(/^#/, '');
    const queryPair = new URLSearchParams(window.location.search).get('pair');
    const raw = queryPair || (fragment.startsWith('p=') ? fragment.slice(2) : '');
    if (raw) {
      const decoded = decodePair(decodeURIComponent(raw));
      if (decoded?.p && decoded.t) {
        window.history.replaceState({}, '', '/m');
        void startHandshake(decoded.u || base, {
          pairId: decoded.p,
          secret: decoded.t,
          deviceName: deviceLabel(),
          platform: devicePlatform(),
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startHandshake = async (origin: string, handshake: Record<string, unknown>) => {
    setMessage(null);
    setStep('waiting');
    try {
      const prepared = await pairRequest<{ id: string; hostName: string; status: string }>(origin, '/mobile/pairing/prepare', handshake);
      setHostName(prepared.hostName);
      setStatus(prepared.status);
      pending.current = { base: origin, handshake, id: prepared.id, secret: String(handshake.secret ?? '') };
      setAttempt((value) => value + 1);
    } catch (error) {
      setStep('error');
      setMessage((error as Error).message);
    }
  };

  const submitCode = async () => {
    const value = code.trim().toUpperCase();
    if (value.length < 6) {
      setMessage('Enter the 8-character code shown on the desktop.');
      return;
    }
    await startHandshake(base, {
      code: value,
      deviceName: deviceLabel(),
      platform: devicePlatform(),
    });
  };

  const scan = async () => {
    setMessage(null);
    setScanning(true);
    try {
      const detector = new (window as unknown as { BarcodeDetector: new (options: { formats: string[] }) => { detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]> } }).BarcodeDetector({
        formats: ['qr_code'],
      });
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      const started = Date.now();
      const tick = async () => {
        if (!videoRef.current || !streamRef.current) return;
        if (Date.now() - started > 45_000) {
          stopScan();
          setMessage('No QR code detected. Enter the manual code instead.');
          return;
        }
        try {
          const found = await detector.detect(videoRef.current);
          const raw = found[0]?.rawValue;
          if (raw) {
            const decoded = decodePair(raw);
            stopScan();
            if (decoded?.p && decoded.t) {
              await startHandshake(decoded.u || base, {
                pairId: decoded.p,
                secret: decoded.t,
                deviceName: deviceLabel(),
                platform: devicePlatform(),
              });
              return;
            }
          }
        } catch {
          /* keep scanning */
        }
        window.setTimeout(() => void tick(), 600);
      };
      await tick();
    } catch (error) {
      setScanning(false);
      setMessage(`Camera unavailable: ${(error as Error).message}`);
      stopScan();
    }
  };

  const stopScan = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setScanning(false);
  };

  // Poll the desktop for approval, then redeem the offer exactly once.
  useEffect(() => {
    if (step !== 'waiting' || !pending.current) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      const state = pending.current;
      if (!state || cancelled) return;
      try {
        if (state.secret) {
          const view = await pairRequest<{ status: string; remainingSeconds: number }>(
            state.base,
            `/mobile/pairing/${encodeURIComponent(state.id)}/state?secret=${encodeURIComponent(state.secret)}`,
          );
          if (cancelled) return;
          setStatus(view.status);
          if (view.status === 'expired' || view.remainingSeconds === 0) {
            setStep('error');
            setMessage('The pairing code expired. Generate a new one on the desktop.');
            return;
          }
          if (view.status === 'denied') {
            setStep('error');
            setMessage('The desktop refused this pairing request.');
            return;
          }
        }
        const result = await pairRequest<{ token: string; device: StoredSession['device'] }>(
          state.base,
          '/mobile/pairing/complete',
          state.handshake,
        );
        if (cancelled) return;
        const session: StoredSession = {
          token: result.token,
          device: result.device,
          origin: window.location.origin,
          pairedAt: new Date().toISOString(),
        };
        saveSession(session);
        onPaired(session);
      } catch (error) {
        const text = (error as Error).message;
        // Waiting for approval is the normal path, not an error.
        if (!/approval|pending|scan/i.test(text)) {
          if (cancelled) return;
          setStep('error');
          setMessage(text);
        }
      }
    }, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      stopScan();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, attempt, onPaired]);

  return (
    <div className="flex min-h-screen flex-col justify-between bg-abyss px-5 pb-8 pt-14 text-ink">
      <div>
        <div className="flex items-center gap-3">
          <span className="relative flex h-11 w-11 items-center justify-center rounded-full border border-cyan/40">
            <span className="h-3 w-3 rounded-full bg-cyan shadow-[0_0_18px_4px_rgba(0,200,255,0.55)]" />
          </span>
          <div>
            <p className="font-tech text-[10px] uppercase tracking-[0.36em] text-cyan/70">E.D.I.T.H.</p>
            <h1 className="text-lg font-medium leading-tight">Connect to your desktop</h1>
          </div>
        </div>

        {step === 'enter' && (
          <div className="mt-8 space-y-4">
            <p className="text-[13px] leading-relaxed text-muted">
              Open <span className="text-ink">Settings → Mobile devices</span> on the PC, start pairing, then scan the QR
              code or type the 8-character code. The desktop must approve the request.
            </p>
            <button type="button" className="btn-primary w-full justify-center py-3" onClick={() => void scan()} disabled={scanning || !scanSupported}>
              <QrCode size={16} /> {scanning ? 'Scanning…' : 'Scan QR code'}
            </button>
            {scanning && <video ref={videoRef} className="aspect-square w-full rounded-xl border border-cyan/20 object-cover" muted playsInline />}
            {!scanSupported && (
              <p className="text-[11px] text-muted/70">
                This browser has no QR detector — type the code instead. (Chrome on Android supports scanning.)
              </p>
            )}
            <div className="panel p-4">
              <label className="font-tech text-[10px] uppercase tracking-[0.2em] text-muted" htmlFor="pair-code">
                Manual pairing code
              </label>
              <div className="mt-2 flex gap-2">
                <input
                  id="pair-code"
                  className="field text-center font-mono text-lg uppercase tracking-[0.3em]"
                  value={code}
                  maxLength={12}
                  onChange={(event) => setCode(event.target.value)}
                  placeholder="ABCD2345"
                  autoCapitalize="characters"
                  autoComplete="one-time-code"
                />
                <button type="button" className="btn-primary px-4" onClick={() => void submitCode()}>
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
            {message && <p className="text-[12px] text-neg">{message}</p>}
          </div>
        )}

        {step === 'waiting' && (
          <div className="mt-10 space-y-4 text-center">
            <div className="mx-auto flex h-24 w-24 items-center justify-center rounded-full border border-cyan/30">
              <span className="h-10 w-10 animate-ping rounded-full bg-cyan/30" />
            </div>
            <h2 className="text-base">Approve on {hostName ?? 'the desktop'}</h2>
            <p className="text-[12.5px] leading-relaxed text-muted">
              A pairing request appeared in Settings → Mobile devices. Approve it there, then this screen connects
              automatically. Status: <span className="font-mono text-cyan">{status}</span>
            </p>
            <button
              type="button"
              className="btn-ghost w-full justify-center"
              onClick={() => {
                pending.current = null;
                setStep('enter');
              }}
            >
              <ArrowLeft size={14} /> Use a different code
            </button>
          </div>
        )}

        {step === 'error' && (
          <div className="mt-10 space-y-4">
            <div className="rounded-xl border border-neg/25 bg-neg/10 p-4 text-[12.5px] text-neg/90">{message}</div>
            <button type="button" className="btn-primary w-full justify-center" onClick={() => setStep('enter')}>
              Try again
            </button>
          </div>
        )}
      </div>

      <p className="text-center text-[10.5px] leading-relaxed text-muted/60">
        Pairing needs approval on the PC. No API key is stored on this phone, and the device token can be revoked at any
        time.
      </p>
    </div>
  );
}

// ── Small building blocks ─────────────────────────────────────────────────

function Stat({ label, value, hint, icon: Icon }: { label: string; value: string; hint?: string; icon: typeof Cpu }) {
  return (
    <div className="rounded-xl border border-cyan/10 bg-cyan/[0.03] p-3">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.14em] text-muted">
        <Icon size={12} className="text-cyan/80" /> {label}
      </div>
      <p className="mt-1 font-tech text-lg text-ink">{value}</p>
      {hint && <p className="text-[10px] text-muted/60">{hint}</p>}
    </div>
  );
}

function Sheet({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/70 backdrop-blur-sm" onClick={onClose}>
      <div
        className="max-h-[85vh] w-full overflow-y-auto rounded-t-2xl border-t border-cyan/20 bg-abyss p-5 pb-8"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-tech text-[11px] uppercase tracking-[0.22em] text-cyan/80">{title}</h3>
          <button type="button" className="text-muted" onClick={onClose} aria-label="Close">
            <ArrowLeft size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

// ── Shell ─────────────────────────────────────────────────────────────────

export default function MobileApp() {
  const [session, setSession] = useState<StoredSession | null>(() => loadSession());
  const [tab, setTab] = useState<Tab>(tabFromUrl);
  const [status, setStatus] = useState<MobileStatus | null>(null);
  const [notifications, setNotifications] = useState<MobileNotification[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const previousOnline = useRef<boolean | null>(null);
  const previousPc = useRef<boolean | null>(null);

  const token = session?.token ?? null;

  const refresh = useCallback(async () => {
    if (!token) return;
    try {
      const next = await mobileApi.status(token);
      setStatus(next);
      setError(null);
      if (previousPc.current === false && next.pc.online) {
        void notifyAlert('pc_online', 'PC connected', `${next.device.name} is talking to ${next.pc.platform}.`);
      }
      if (previousPc.current === true && !next.pc.online) {
        void notifyAlert('pc_offline', 'PC unreachable', 'E.D.I.T.H. lost contact with the desktop.');
      }
      previousPc.current = next.pc.online;
      const feed = await mobileApi.notifications(token);
      setNotifications(feed.notifications);
      for (const entry of feed.notifications.filter((item) => !item.readAt).slice(0, 3)) {
        void notifyOnce(entry.id, entry.title, entry.body, entry.kind);
      }
    } catch (caught) {
      if (caught instanceof MobileAuthError) {
        clearSession();
        setSession(null);
        setError(caught.message);
        return;
      }
      setError((caught as Error).message);
      previousPc.current = false;
    }
  }, [token]);

  useEffect(() => {
    if (!token) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 9000);
    return () => window.clearInterval(timer);
  }, [refresh, token]);

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  useEffect(() => {
    if (!status) return;
    if (previousOnline.current === null) {
      previousOnline.current = online;
      return;
    }
    if (previousOnline.current !== online) {
      previousOnline.current = online;
      if (online) void refresh();
    }
  }, [online, refresh, status]);

  const pair = useCallback((next: StoredSession) => {
    setSession(next);
    setError(null);
    void registerServiceWorker();
  }, []);

  const signOut = useCallback(() => {
    if (session) void mobileApi.revokeSelf(session.token, session.device.id).catch(() => undefined);
    clearSession();
    setSession(null);
    setStatus(null);
  }, [session]);

  if (!session) return <PairGate onPaired={pair} />;

  return (
    <div className="flex min-h-screen flex-col bg-abyss text-ink">
      <header className="sticky top-0 z-30 border-b border-cyan/10 bg-abyss/95 px-4 pb-2 pt-[max(12px,env(safe-area-inset-top))] backdrop-blur">
        <div className="flex items-center gap-3">
          <span className={`h-2 w-2 rounded-full ${status?.pc.online ? 'bg-pos shadow-[0_0_10px_2px_rgba(0,255,170,0.5)]' : 'bg-neg'}`} />
          <div className="min-w-0 flex-1">
            <p className="font-tech text-[9.5px] uppercase tracking-[0.3em] text-cyan/70">E.D.I.T.H.</p>
            <p className="truncate text-[12.5px] text-ink">
              {status ? `${status.pc.platform} · ${connectionLabel(status.connection)}` : 'Connecting…'}
            </p>
          </div>
          <button
            type="button"
            className="relative rounded-full border border-cyan/15 p-2"
            onClick={() => void refresh()}
            aria-label="Refresh status"
          >
            <RefreshCw size={15} className={status ? 'text-cyan' : 'animate-spin text-muted'} />
            {(status?.unreadNotifications ?? 0) > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-cyan px-1 text-[9px] font-semibold text-abyss">
                {status?.unreadNotifications}
              </span>
            )}
          </button>
        </div>
        {!online && (
          <p className="mt-2 flex items-center gap-1.5 rounded-md border border-warn/25 bg-warn/10 px-2 py-1 text-[10.5px] text-warn">
            <WifiOff size={11} /> No network. Showing the last known state.
          </p>
        )}
        {error && online && (
          <p className="mt-2 rounded-md border border-neg/25 bg-neg/10 px-2 py-1 text-[10.5px] text-neg/90">{error}</p>
        )}
      </header>

      <main className="flex-1 overflow-y-auto px-4 pb-28 pt-4">
        {tab === 'home' && <HomeTab session={session} status={status} notifications={notifications} onRefresh={refresh} onNavigate={setTab} />}
        {tab === 'chat' && <ChatTab session={session} />}
        {tab === 'control' && <ControlTab session={session} status={status} onRefresh={refresh} />}
        {tab === 'screen' && <ScreenTab session={session} />}
        {tab === 'connect' && <ConnectTab session={session} status={status} onSignOut={signOut} onRefresh={refresh} />}
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-cyan/10 bg-abyss/95 pb-[max(8px,env(safe-area-inset-bottom))] backdrop-blur">
        <div className="mx-auto flex max-w-md items-stretch justify-between px-2">
          {TABS.map((entry) => {
            const Icon = entry.icon;
            const active = tab === entry.id;
            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => setTab(entry.id)}
                className={`flex flex-1 flex-col items-center gap-1 py-2.5 text-[9.5px] uppercase tracking-[0.12em] transition ${
                  active ? 'text-cyan' : 'text-muted/70'
                }`}
                aria-current={active ? 'page' : undefined}
              >
                <Icon size={19} strokeWidth={active ? 2.1 : 1.6} />
                {entry.label}
              </button>
            );
          })}
        </div>
      </nav>
      {status?.emergencyStopped && (
        <div className="fixed inset-x-3 bottom-20 z-50 flex items-center gap-2 rounded-lg border border-neg/40 bg-neg/15 px-3 py-2 text-[11px] text-neg">
          <ShieldAlert size={14} /> All PC control blocked.
          <button
            type="button"
            className="ml-auto rounded border border-neg/40 px-2 py-0.5"
            onClick={() => void mobileApi.clearEmergencyStop(session.token).then(() => refresh())}
          >
            Clear stop
          </button>
        </div>
      )}
    </div>
  );
}

// ── Home ──────────────────────────────────────────────────────────────────

function HomeTab({
  session,
  status,
  notifications,
  onRefresh,
  onNavigate,
}: {
  session: StoredSession;
  status: MobileStatus | null;
  notifications: MobileNotification[];
  onRefresh: () => Promise<void>;
  onNavigate: (tab: Tab) => void;
}) {
  const [quick, setQuick] = useState<{ id: string; label: string; description: string; kind: string }[]>([]);
  const [wake, setWake] = useState<{ phase: string; detail: string } | null>(null);
  const [waking, setWaking] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [sheet, setSheet] = useState<{ action: QuickAction; approve: () => void } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    void mobileApi
      .settings(session.token)
      .then((result) => {
        const enabled = new Set(result.quickActions);
        setQuick(result.available.filter((action) => enabled.has(action.id)));
      })
      .catch(() => undefined);
  }, [session.token]);

  const flash = (text: string) => {
    setToast(text);
    window.setTimeout(() => setToast(null), 4000);
  };

  const runAction = async (action: QuickAction) => {
    if (action.kind === 'wake') {
      await wakePc();
      return;
    }
    if (action.kind === 'status') {
      await onRefresh();
      flash('Status refreshed.');
      return;
    }
    if (action.kind === 'screenshot') {
      onNavigate('screen');
      return;
    }
    if (action.kind === 'stop') {
      await mobileApi.emergencyStop(session.token);
      flash('Emergency stop engaged. All PC control is blocked.');
      await onRefresh();
      return;
    }
    if (!action.op) return;
    const destructive = /delete|move|close|rename|write/.test(action.op);
    if (destructive) {
      setSheet({ action, approve: () => void executeAction(action) });
      return;
    }
    await executeAction(action);
  };

  const executeAction = async (action: QuickAction) => {
    if (!action.op) return;
    setBusyAction(action.id);
    try {
      const result = await mobileApi.execute(session.token, action.op, action.args ?? {}, true);
      flash(result.summary);
      await onRefresh();
    } catch (error) {
      flash((error as Error).message);
    } finally {
      setBusyAction(null);
      setSheet(null);
    }
  };

  const wakePc = async () => {
    setWaking(true);
    setWake({ phase: 'pending', detail: 'Sending the wake packet…' });
    try {
      const result = await mobileApi.wake(session.token, status?.wake.timeoutMs);
      setWake({ phase: result.phase, detail: result.detail });
      const health = status?.wake.healthUrlConfigured ? session.origin : null;
      if (!result.sent || !health) {
        setWaking(false);
        return;
      }
      // Confirm the PC actually answers — a sent packet is not a started PC.
      const started = Date.now();
      const timeout = result.timeoutMs;
      const poll = async (): Promise<void> => {
        if (Date.now() - started > timeout) {
          setWake({ phase: 'timeout', detail: 'The packet was sent, but the PC did not answer within the timeout.' });
          setWaking(false);
          return;
        }
        try {
          await fetch(health, { mode: 'no-cors', cache: 'no-store' });
          setWake({ phase: 'online', detail: 'The PC answered — it is awake.' });
          setWaking(false);
          void onRefresh();
        } catch {
          window.setTimeout(() => void poll(), 3000);
        }
      };
      window.setTimeout(() => void poll(), 5000);
    } catch (error) {
      const message = (error as Error).message;
      setWake({ phase: 'failed', detail: message });
      setWaking(false);
    }
  };

  return (
    <div className="space-y-4">
      {status?.emergencyStopped && (
        <div className="flex items-center gap-2 rounded-xl border border-neg/35 bg-neg/10 px-3 py-2 text-[11.5px] text-neg">
          <ShieldAlert size={14} /> Emergency stop engaged. PC control is blocked until you clear it.
        </div>
      )}

      <section className="panel relative overflow-hidden p-4">
        <div className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-cyan/10 blur-2xl" />
        <p className="font-tech text-[10px] uppercase tracking-[0.26em] text-cyan/70">Assistant</p>
        <h2 className="mt-1 text-[17px] font-medium">Good to see you, Operator.</h2>
        <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
          {status
            ? status.pc.online
              ? `Connected to ${status.pc.platform} over ${connectionLabel(status.connection).toLowerCase()}.`
              : 'The desktop is not answering right now.'
            : 'Contacting the desktop…'}
        </p>
        <div className="mt-3 flex gap-2">
          <button type="button" className="btn-primary flex-1 justify-center py-2.5" onClick={() => onNavigate('chat')}>
            <Sparkles size={14} /> Ask E.D.I.T.H.
          </button>
          <button type="button" className="btn-ghost px-3" onClick={() => onNavigate('control')} aria-label="PC control">
            <LayoutGrid size={15} />
          </button>
        </div>
      </section>

      <div className="grid grid-cols-2 gap-2">
        <Stat label="CPU" value={status?.pc.cpuPercent != null ? `${Math.round(status.pc.cpuPercent)}%` : '—'} icon={Cpu} />
        <Stat
          label="Memory"
          value={status?.pc.memoryPercent != null ? `${Math.round(status.pc.memoryPercent)}%` : '—'}
          icon={Activity}
        />
        <Stat
          label="Battery"
          value={status?.pc.batteryPercent != null ? `${status.pc.batteryPercent}%` : 'AC'}
          hint={status?.pc.batteryPercent == null ? 'No battery reported' : undefined}
          icon={Power}
        />
        <Stat
          label="Uptime"
          value={status ? `${Math.floor(status.pc.uptimeSeconds / 3600)}h` : '—'}
          hint={status ? `${Math.floor((status.pc.uptimeSeconds % 3600) / 60)}m since boot` : undefined}
          icon={Monitor}
        />
      </div>

      <section className="panel p-4">
        <div className="flex items-center justify-between">
          <p className="font-tech text-[10px] uppercase tracking-[0.22em] text-cyan/70">Wake on LAN</p>
          <span className="font-mono text-[10px] text-muted">{status?.wake.broadcast ?? ''}</span>
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-muted">{status?.wake.detail ?? 'Checking configuration…'}</p>
        <button
          type="button"
          className="btn-primary mt-3 w-full justify-center py-3"
          onClick={() => void wakePc()}
          disabled={waking || !status?.wake.macConfigured}
        >
          <Power size={15} /> {waking ? 'Waiting for the PC…' : 'Wake Up My PC'}
        </button>
        {wake && (
          <p
            className={`mt-2 rounded-md border px-2 py-1.5 text-[10.5px] leading-snug ${
              wake.phase === 'online'
                ? 'border-pos/30 bg-pos/10 text-pos'
                : wake.phase === 'timeout' || wake.phase === 'failed'
                  ? 'border-warn/30 bg-warn/10 text-warn'
                  : 'border-cyan/20 bg-cyan/5 text-muted'
            }`}
          >
            {wake.detail}
          </p>
        )}
      </section>

      <section>
        <p className="mb-2 font-tech text-[10px] uppercase tracking-[0.22em] text-cyan/70">Quick actions</p>
        <div className="grid grid-cols-2 gap-2">
          {quick.map((action) => (
            <button
              key={action.id}
              type="button"
              onClick={() => void runAction(action as QuickAction)}
              disabled={busyAction === action.id}
              className="rounded-xl border border-cyan/10 bg-cyan/[0.03] p-3 text-left transition active:scale-[0.99] disabled:opacity-50"
            >
              <p className="text-[12px] text-ink">{action.label}</p>
              <p className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-muted/70">{action.description}</p>
            </button>
          ))}
        </div>
        {toast && <p className="mt-2 rounded-md border border-cyan/15 bg-cyan/5 px-2 py-1.5 text-[10.5px] text-muted">{toast}</p>}
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <p className="font-tech text-[10px] uppercase tracking-[0.22em] text-cyan/70">Notifications</p>
          <button
            type="button"
            className="text-[10px] text-muted"
            onClick={() => void mobileApi.markRead(session.token).then(() => onRefresh())}
          >
            Mark all read
          </button>
        </div>
        <div className="space-y-1.5">
          {notifications.filter((item) => !item.readAt).slice(0, 6).map((item) => (
            <div key={item.id} className="rounded-lg border border-cyan/10 bg-cyan/[0.03] px-3 py-2">
              <div className="flex items-center gap-1.5 text-[11.5px] text-ink">
                <Bell size={11} className="text-cyan/80" /> {item.title}
              </div>
              {item.body && <p className="mt-0.5 text-[10.5px] text-muted/75">{item.body}</p>}
            </div>
          ))}
          {notifications.filter((item) => !item.readAt).length === 0 && (
            <p className="rounded-lg border border-cyan/10 px-3 py-2 text-[10.5px] text-muted/60">Nothing new.</p>
          )}
        </div>
      </section>

      <section>
        <p className="mb-2 font-tech text-[10px] uppercase tracking-[0.22em] text-cyan/70">Recent activity</p>
        <div className="space-y-1">
          {(status?.activity ?? []).slice(0, 5).map((entry) => (
            <div key={entry.id} className="flex items-center gap-2 text-[10.5px] text-muted">
              <span className="font-mono text-[9px] text-cyan/60">{entry.kind}</span>
              <span className="truncate">{entry.message}</span>
            </div>
          ))}
          {(status?.activity ?? []).length === 0 && <p className="text-[10.5px] text-muted/60">No activity yet.</p>}
        </div>
      </section>

      {sheet && (
        <Sheet title="Confirm action" onClose={() => setSheet(null)}>
          <p className="text-[12.5px] leading-relaxed text-muted">{sheet.action.description}</p>
          <p className="mt-2 rounded-md border border-warn/25 bg-warn/10 px-2 py-1.5 text-[10.5px] text-warn">
            This changes something on your PC and still passes the server permission rules.
          </p>
          <div className="mt-4 flex gap-2">
            <button type="button" className="btn-ghost flex-1 justify-center" onClick={() => setSheet(null)}>
              Cancel
            </button>
            <button type="button" className="btn-primary flex-1 justify-center" onClick={sheet.approve}>
              Approve
            </button>
          </div>
        </Sheet>
      )}
    </div>
  );
}

// ── Chat ──────────────────────────────────────────────────────────────────

function ChatTab({ session }: { session: StoredSession }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [partial, setPartial] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [voiceReplies, setVoiceReplies] = useState(false);
  const [prefs, setPrefs] = useState<import('@shared/types').VoicePrefs | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const voice = useSpeechSynthesis();

  useEffect(() => {
    void mobileApi
      .appSettings(session.token)
      .then((payload) => {
        setPrefs(payload.prefs.voice);
        setVoiceReplies(payload.prefs.voice.autoSpeak);
      })
      .catch(() => undefined);
  }, [session.token]);

  useEffect(() => {
    void mobileApi.conversations(session.token).then((result) => {
      const latest = result.conversations[0];
      if (!latest) return;
      setConversationId(latest.id);
      void mobileApi.conversation(session.token, latest.id).then((data) => setMessages(data.messages));
    });
  }, [session.token]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, partial]);

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || streaming) return;
    setInput('');
    setStreaming(true);
    setError(null);
    setPartial('');
    const optimistic: Message = {
      id: `local-${Date.now()}`,
      conversationId: conversationId ?? 'pending',
      role: 'user',
      content: message,
      createdAt: new Date().toISOString(),
      model: null,
      toolCalls: [],
      interrupted: false,
      error: null,
    };
    setMessages((prev) => [...prev, optimistic]);
    const controller = new AbortController();
    abortRef.current = controller;
    let accumulated = '';
    await streamChat(
      { conversationId: conversationId ?? undefined, message },
      {
        onMeta: (meta) => setConversationId(meta.conversationId),
        onText: (delta) => {
          accumulated += delta;
          setPartial(accumulated);
        },
        onDone: (event) => {
          setStreaming(false);
          setPartial('');
          if (event.message) setMessages((prev) => [...prev.filter((item) => item.id !== optimistic.id), optimistic, event.message as Message]);
          if (voiceReplies && prefs && accumulated.trim()) {
            // Respect the operator's engine. Forcing 'local' here downloaded
            // the 92 MB model onto the phone even when 'auto' or a cloud voice
            // was selected.
            voice.speak(accumulated, prefs);
          }
        },
        onError: (event) => {
          setStreaming(false);
          setError(event.message);
        },
      },
      controller.signal,
      session.token,
    ).catch((caught: unknown) => {
      setStreaming(false);
      setError((caught as Error).message);
    });
  };

  const recognition = useSpeechRecognition({
    lang: 'en-GB',
    onFinal: (text) => {
      setInput(text);
      void send(text);
    },
    onError: (code) => setError(`Microphone: ${code}`),
  });

  return (
    <div className="flex min-h-[calc(100vh-9.5rem)] flex-col">
      <div className="mb-2 flex items-center gap-2">
        <button
          type="button"
          className="btn-ghost px-2 py-1 text-[10px]"
          onClick={() => {
            void mobileApi.createConversation(session.token).then((result) => {
              setConversationId(result.conversation.id);
              setMessages([]);
            });
          }}
        >
          + New chat
        </button>
        <button
          type="button"
          className={`ml-auto flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] ${
            voiceReplies ? 'border-cyan/40 bg-cyan/10 text-cyan' : 'border-cyan/10 text-muted'
          }`}
          onClick={() => setVoiceReplies((value) => !value)}
        >
          <Volume2 size={11} /> {voiceReplies ? 'Spoken replies on' : 'Spoken replies off'}
        </button>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto pb-2">
        {messages.length === 0 && !partial && (
          <div className="rounded-xl border border-cyan/10 bg-cyan/[0.03] p-4 text-[12px] leading-relaxed text-muted">
            Ask anything. This is the same conversation history, memory and tools as the desktop — a chat started here
            continues there.
          </div>
        )}
        {messages.map((message) => (
          <div
            key={message.id}
            className={`max-w-[85%] rounded-2xl px-3 py-2 text-[12.5px] leading-relaxed ${
              message.role === 'user'
                ? 'ml-auto bg-cyan/15 text-ink'
                : 'border border-cyan/10 bg-cyan/[0.03] text-muted'
            }`}
          >
            {message.content}
          </div>
        ))}
        {partial && (
          <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl border border-cyan/10 bg-cyan/[0.03] px-3 py-2 text-[12.5px] leading-relaxed text-muted">
            {partial}
          </div>
        )}
        {streaming && !partial && <p className="text-[10.5px] text-muted/60">Thinking…</p>}
        <div ref={bottomRef} />
      </div>

      {error && <p className="mb-1 text-[10.5px] text-neg">{error}</p>}
      {voice.engineLabel && voice.speaking && (
        <div className="mb-1 flex items-center gap-2 text-[10px] text-cyan/80">
          <Volume2 size={11} /> {voice.engineLabel}
          <button type="button" className="ml-auto flex items-center gap-1 text-muted" onClick={voice.stop}>
            <Square size={10} /> Stop speaking
          </button>
        </div>
      )}

      <div className="sticky bottom-20 rounded-2xl border border-cyan/15 bg-abyss/95 p-2">
        <div className="flex items-end gap-1.5">
          <textarea
            className="field max-h-28 min-h-[42px] flex-1 resize-none py-2 text-[12.5px]"
            placeholder={recognition.listening ? 'Listening…' : 'Message E.D.I.T.H.'}
            value={recognition.listening && recognition.interim ? recognition.interim : input}
            onChange={(event) => setInput(event.target.value)}
            rows={1}
          />
          <button
            type="button"
            className={`rounded-lg border p-2 ${recognition.listening ? 'border-neg/50 bg-neg/15 text-neg' : 'border-cyan/15 text-cyan'}`}
            onClick={() => (recognition.listening ? recognition.stop() : recognition.start())}
            aria-label={recognition.listening ? 'Stop listening' : 'Speak'}
          >
            {recognition.listening ? <MicOff size={16} /> : <Mic size={16} />}
          </button>
          {streaming ? (
            <button
              type="button"
              className="rounded-lg border border-warn/40 bg-warn/10 p-2 text-warn"
              onClick={() => abortRef.current?.abort()}
              aria-label="Stop response"
            >
              <Square size={16} />
            </button>
          ) : (
            <button
              type="button"
              className="rounded-lg bg-cyan p-2 text-abyss"
              onClick={() => void send(input)}
              disabled={!input.trim()}
              aria-label="Send"
            >
              <Send size={16} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Control ───────────────────────────────────────────────────────────────

function ControlTab({
  session,
  status,
  onRefresh,
}: {
  session: StoredSession;
  status: MobileStatus | null;
  onRefresh: () => Promise<void>;
}) {
  const [windows, setWindows] = useState<import('@shared/types').DesktopWindow[]>([]);
  const [apps, setApps] = useState<import('@shared/types').DesktopApp[]>([]);
  const [entries, setEntries] = useState<{ name: string; path: string; type: string }[]>([]);
  const [folder, setFolder] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [approval, setApproval] = useState<{ label: string; run: () => void } | null>(null);
  const [roots, setRoots] = useState<{ path: string; label: string }[]>([]);
  const [newName, setNewName] = useState('');

  const load = useCallback(async () => {
    try {
      const desktop = await mobileApi.statusDesktop(session.token);
      setRoots(desktop.roots);
      const [win, appList] = await Promise.all([
        mobileApi.windows(session.token).catch(() => ({ windows: [], hostConnected: false })),
        mobileApi.apps(session.token).catch(() => ({ apps: [], hostConnected: false })),
      ]);
      setWindows(win.windows);
      setApps(appList.apps);
    } catch (error) {
      setResult((error as Error).message);
    }
  }, [session.token]);

  useEffect(() => {
    void load();
  }, [load]);

  const browse = async (path: string) => {
    if (!path) return;
    setBusy(true);
    try {
      const response = await mobileApi.execute(session.token, 'file.list', { path });
      const data = response.data as { entries?: { name: string; path: string; type: string }[] };
      setEntries(data.entries ?? []);
      setFolder(path);
      setResult(response.summary);
    } catch (error) {
      setResult((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const run = async (op: string, args: Record<string, unknown>, confirm = false) => {
    setBusy(true);
    try {
      const response = await mobileApi.execute(session.token, op, args, confirm);
      setResult(response.summary);
      await load();
    } catch (error) {
      setResult((error as Error).message);
    } finally {
      setBusy(false);
      setApproval(null);
    }
  };

  return (
    <div className="space-y-4">
      <section className="panel p-3">
        <div className="flex items-center justify-between">
          <p className="font-tech text-[10px] uppercase tracking-[0.2em] text-cyan/70">Desktop</p>
          <span className="font-mono text-[10px] text-muted">
            {status?.pc.hostConnected ? 'native host connected' : 'host not connected'}
          </span>
        </div>
        <div className="mt-2 flex gap-2">
          <button type="button" className="btn-ghost flex-1 justify-center py-2 text-[11px]" onClick={() => void mobileApi.execute(session.token, 'system.volume', { action: 'mute' }).then(() => setResult('PC audio muted.')).catch((error: unknown) => setResult((error as Error).message))}>
            <VolumeX size={13} /> Mute
          </button>
          <button
            type="button"
            className="btn-ghost flex-1 justify-center py-2 text-[11px]"
            onClick={() => setApproval({ label: 'Engage the emergency stop? All PC control will be blocked.', run: () => void mobileApi.emergencyStop(session.token).then(() => onRefresh()) })}
          >
            <ShieldAlert size={13} /> Emergency stop
          </button>
        </div>
      </section>

      <section>
        <p className="mb-2 font-tech text-[10px] uppercase tracking-[0.2em] text-cyan/70">Applications</p>
        <div className="space-y-1">
          {apps.slice(0, 8).map((app) => (
            <div key={app.name} className="flex items-center gap-2 rounded-lg border border-cyan/10 bg-cyan/[0.03] px-3 py-2">
              <span className="flex-1 truncate text-[12px] text-ink">{app.name}</span>
              <button
                type="button"
                className="rounded border border-cyan/25 px-2 py-0.5 text-[10px] text-cyan"
                onClick={() => setApproval({ label: `Launch ${app.name} on the PC?`, run: () => void run('app.launch', { name: app.name }, true) })}
              >
                Launch
              </button>
            </div>
          ))}
          {apps.length === 0 && <p className="text-[10.5px] text-muted/60">No apps reported (the native host must be running).</p>}
        </div>
      </section>

      <section>
        <p className="mb-2 font-tech text-[10px] uppercase tracking-[0.2em] text-cyan/70">Windows</p>
        <div className="space-y-1">
          {windows.slice(0, 6).map((win) => (
            <div key={win.id} className="rounded-lg border border-cyan/10 bg-cyan/[0.03] px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="flex-1 truncate text-[12px] text-ink">{win.title}</span>
                <span className="font-mono text-[9px] text-muted/60">{win.process}</span>
              </div>
              <div className="mt-1 flex gap-1">
                {(['focus', 'maximize', 'minimize'] as const).map((action) => (
                  <button
                    key={action}
                    type="button"
                    className="rounded border border-cyan/15 px-1.5 py-0.5 text-[9.5px] text-muted"
                    onClick={() =>
                      void run('window.control', { title: win.title, action })
                    }
                  >
                    {action}
                  </button>
                ))}
              </div>
            </div>
          ))}
          {windows.length === 0 && <p className="text-[10.5px] text-muted/60">No windows reported.</p>}
        </div>
      </section>

      <section>
        <p className="mb-2 font-tech text-[10px] uppercase tracking-[0.2em] text-cyan/70">Approved folders</p>
        <div className="flex flex-wrap gap-1.5">
          {roots.map((entry) => (
            <button
              key={entry.path}
              type="button"
              onClick={() => void browse(entry.path)}
              className={`rounded-full border px-2.5 py-1 text-[10px] ${
                folder === entry.path ? 'border-cyan/40 bg-cyan/10 text-cyan' : 'border-cyan/10 text-muted'
              }`}
            >
              {entry.label}
            </button>
          ))}
        </div>
        {entries.length > 0 && (
          <div className="mt-2 space-y-1">
            {entries.slice(0, 12).map((entry) => (
              <div key={entry.path} className="flex items-center gap-2 rounded-lg border border-cyan/10 px-3 py-1.5">
                <FolderOpen size={12} className="text-cyan/70" />
                <span className="flex-1 truncate text-[11.5px] text-ink">{entry.name}</span>
                {entry.type === 'directory' ? (
                  <button type="button" className="text-[10px] text-cyan" onClick={() => void browse(entry.path)}>
                    open
                  </button>
                ) : (
                  <button
                    type="button"
                    className="text-[10px] text-muted"
                    onClick={() => void run('file.open', { path: entry.path })}
                  >
                    launch
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        <div className="mt-2 flex gap-1.5">
          <input
            className="field flex-1 text-[11.5px]"
            placeholder="New folder name"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
          />
          <button
            type="button"
            className="btn-ghost px-2 text-[10px]"
            disabled={!newName.trim() || !folder}
            onClick={() => void run('file.mkdir', { parent: folder, name: newName.trim() }, true).then(() => setNewName(''))}
          >
            Create
          </button>
        </div>
      </section>

      {result && <p className="rounded-md border border-cyan/15 bg-cyan/5 px-2 py-1.5 text-[10.5px] leading-snug text-muted">{result}</p>}
      {busy && <p className="text-[10px] text-cyan/70">Working…</p>}

      {approval && (
        <Sheet title="Confirm on your PC" onClose={() => setApproval(null)}>
          <p className="text-[12.5px] leading-relaxed text-muted">{approval.label}</p>
          <p className="mt-2 rounded-md border border-warn/25 bg-warn/10 px-2 py-1.5 text-[10.5px] text-warn">
            The desktop’s permission registry and native layer still validate this request.
          </p>
          <div className="mt-4 flex gap-2">
            <button type="button" className="btn-ghost flex-1 justify-center" onClick={() => setApproval(null)}>
              Cancel
            </button>
            <button type="button" className="btn-primary flex-1 justify-center" onClick={approval.run}>
              Approve
            </button>
          </div>
        </Sheet>
      )}
    </div>
  );
}

// ── Screen ────────────────────────────────────────────────────────────────

function ScreenTab({ session }: { session: StoredSession }) {
  const [capture, setCapture] = useState<{ image: string; capturedAt: string; bytes: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pc, setPc] = useState<MobileStatus | null>(null);

  const take = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await mobileApi.screenshot(session.token);
      setCapture(result);
      setPc(await mobileApi.status(session.token));
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setBusy(false);
    }
  }, [session.token]);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <div className="flex-1">
          <p className="font-tech text-[10px] uppercase tracking-[0.2em] text-cyan/70">Remote screen</p>
          <p className="text-[10.5px] text-muted">
            {pc ? `${pc.pc.platform} · ${connectionLabel(pc.connection)}` : 'Authenticated capture, on request only'}
          </p>
        </div>
        <button type="button" className="btn-primary px-3 py-2 text-[11px]" onClick={() => void take()} disabled={busy}>
          <Camera size={14} /> {busy ? 'Capturing…' : 'Capture'}
        </button>
      </div>

      {error && <p className="rounded-md border border-neg/25 bg-neg/10 px-2 py-1.5 text-[10.5px] text-neg/90">{error}</p>}

      {capture ? (
        <div className="overflow-hidden rounded-xl border border-cyan/15">
          <img src={capture.image} alt="Desktop screenshot" className="w-full" />
          <div className="flex items-center justify-between border-t border-cyan/10 px-3 py-2 text-[10px] text-muted">
            <span>
              Captured {new Date(capture.capturedAt).toLocaleTimeString()} · {(capture.bytes / 1024 / 1024).toFixed(1)} MB
            </span>
            <button type="button" className="text-cyan" onClick={() => void take()}>
              Refresh
            </button>
          </div>
        </div>
      ) : (
        <div className="flex aspect-video items-center justify-center rounded-xl border border-dashed border-cyan/15 text-[11px] text-muted/60">
          <Eye size={16} className="mr-2" /> No capture yet
        </div>
      )}

      <p className="text-[10px] leading-relaxed text-muted/60">
        Captures stay on the PC and on this screen; nothing is uploaded or shared. Full remote-desktop streaming and
        remote input are intentionally not part of this phase.
      </p>
    </div>
  );
}

// ── Connect ───────────────────────────────────────────────────────────────

function ConnectTab({
  session,
  status,
  onSignOut,
  onRefresh,
}: {
  session: StoredSession;
  status: MobileStatus | null;
  onSignOut: () => void;
  onRefresh: () => Promise<void>;
}) {
  const [settings, setSettings] = useState<Awaited<ReturnType<typeof mobileApi.settings>> | null>(null);
  const [mac, setMac] = useState('');
  const [relay, setRelay] = useState('');
  const [health, setHealth] = useState('');
  const [broadcast, setBroadcast] = useState('');
  const [relayToken, setRelayToken] = useState('');
  const [timeout, setTimeoutMs] = useState(90_000);
  const [saved, setSaved] = useState<string | null>(null);
  const [permission, setPermission] = useState(notificationSupport());
  const [busy, setBusy] = useState(false);
  const [audit, setAudit] = useState<{ id: string; event: string; detail: string; createdAt: string }[]>([]);
  const [installEvent, setInstallEvent] = useState<Event | null>(null);

  useEffect(() => {
    void mobileApi.settings(session.token).then((result) => {
      setSettings(result);
      setMac(result.wolMac ?? '');
      setRelay(result.wolRelayUrl ?? '');
      setHealth(result.pcHealthUrl ?? '');
      setBroadcast(result.wolBroadcast ?? '');
      setTimeoutMs(result.wolTimeoutMs);
    });
    void mobileApi.audit(session.token).then((result) => setAudit(result.entries)).catch(() => undefined);
  }, [session.token]);

  useEffect(() => {
    const handler = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const save = async () => {
    setBusy(true);
    try {
      const result = await mobileApi.saveSettings(session.token, {
        wolMac: mac.trim() || null,
        wolRelayUrl: relay.trim() || null,
        pcHealthUrl: health.trim() || null,
        wolBroadcast: broadcast.trim() || null,
        wolTimeoutMs: timeout,
        ...(relayToken ? { relayToken } : {}),
      });
      setSaved(`Saved. ${result.wake.detail}`);
      setRelayToken('');
      await onRefresh();
    } catch (error) {
      setSaved((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toggleQuick = async (id: string, enabled: boolean) => {
    if (!settings) return;
    const next = enabled ? [...new Set([...settings.quickActions, id])] : settings.quickActions.filter((entry) => entry !== id);
    setSettings({ ...settings, quickActions: next });
    await mobileApi.saveSettings(session.token, { quickActions: next }).catch(() => undefined);
  };

  return (
    <div className="space-y-4">
      <section className="panel p-4">
        <p className="font-tech text-[10px] uppercase tracking-[0.2em] text-cyan/70">This device</p>
        <p className="mt-1 text-[13px] text-ink">{session.device.name}</p>
        <p className="text-[10.5px] text-muted">
          {session.device.platform} · paired {new Date(session.pairedAt).toLocaleDateString()} · expires{' '}
          {new Date(session.device.expiresAt).toLocaleDateString()}
        </p>
        <div className="mt-2 flex items-center gap-2 text-[10.5px] text-muted">
          <Wifi size={12} className="text-cyan/80" /> {status ? connectionLabel(status.connection) : '—'} ·{' '}
          {status?.origin ?? window.location.origin}
        </div>
        <button type="button" className="btn-ghost mt-3 w-full justify-center py-2 text-[11px]" onClick={onSignOut}>
          <Power size={13} /> Revoke this device & sign out
        </button>
      </section>

      <section className="panel p-4">
        <p className="font-tech text-[10px] uppercase tracking-[0.2em] text-cyan/70">Remote access (Tailscale)</p>
        <ol className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-muted">
          <li>1. Install Tailscale on this PC and on your phone, signed into the same tailnet.</li>
          <li>2. On the PC, open Tailscale and copy its <span className="text-ink">100.x.y.z</span> address.</li>
          <li>3. Enter <span className="font-mono text-ink">http://100.x.y.z:3000/m</span> in Chrome on the phone.</li>
          <li>4. Pair once. Away from home the app reconnects through the VPN; no port forwarding, no public tunnel.</li>
        </ol>
        <p className="mt-2 rounded-md border border-cyan/15 bg-cyan/5 px-2 py-1.5 text-[10px] leading-snug text-muted/80">
          E.D.I.T.H. never exposes itself to the public internet. A VPN does not skip pairing or permissions — requests
          from off this machine must present this device’s token.
        </p>
      </section>

      <section className="panel p-4">
        <p className="font-tech text-[10px] uppercase tracking-[0.2em] text-cyan/70">Wake-on-LAN</p>
        <div className="mt-2 space-y-2">
          <input className="field text-[11.5px]" placeholder="MAC address · AA:BB:CC:DD:EE:FF" value={mac} onChange={(event) => setMac(event.target.value)} />
          <input className="field text-[11.5px]" placeholder="Broadcast · 192.168.1.255 (optional)" value={broadcast} onChange={(event) => setBroadcast(event.target.value)} />
          <input className="field text-[11.5px]" placeholder="Relay URL · http://pi.local:8787 (recommended)" value={relay} onChange={(event) => setRelay(event.target.value)} />
          <input className="field text-[11.5px]" placeholder="Relay token (optional)" value={relayToken} onChange={(event) => setRelayToken(event.target.value)} type="password" />
          <input className="field text-[11.5px]" placeholder="PC health URL · http://192.168.1.50:3000/healthz" value={health} onChange={(event) => setHealth(event.target.value)} />
          <label className="block text-[10px] text-muted">
            Wait up to {Math.round(timeout / 1000)}s for the PC to answer
            <input type="range" min={30_000} max={240_000} step={10_000} value={timeout} onChange={(event) => setTimeoutMs(Number(event.target.value))} className="mt-1 w-full accent-cyan" />
          </label>
          <button type="button" className="btn-primary w-full justify-center py-2 text-[11px]" onClick={() => void save()} disabled={busy}>
            <Keyboard size={13} /> Save connection settings
          </button>
          {saved && <p className="text-[10.5px] leading-snug text-cyan/80">{saved}</p>}
        </div>
        <details className="mt-3 text-[10.5px] leading-relaxed text-muted/80">
          <summary className="cursor-pointer text-cyan/80">BIOS, adapter and Windows prerequisites</summary>
          <ul className="mt-1.5 list-disc space-y-1 pl-4">
            <li>BIOS/UEFI: enable “Wake on LAN”, “Power On By PCI-E” or the equivalent.</li>
            <li>Adapter: Device Manager → network adapter → Power Management → allow this device to wake the computer.</li>
            <li>Disable Windows “Fast Startup”, which turns shutdown into a hibernate and blocks wake.</li>
            <li>A magic packet is a UDP broadcast: it must be sent from an awake device on the same network. The PC cannot wake itself, and a VPN does not carry broadcasts.</li>
            <li>Remote wake needs an always-on relay: run <span className="font-mono">node scripts/wol-relay.mjs</span> on a Raspberry Pi or another always-on machine and point the relay URL here.</li>
          </ul>
        </details>
      </section>

      <section className="panel p-4">
        <p className="font-tech text-[10px] uppercase tracking-[0.2em] text-cyan/70">Quick actions</p>
        <div className="mt-2 space-y-1">
          {(settings?.available ?? []).map((action) => {
            const enabled = settings?.quickActions.includes(action.id) ?? false;
            return (
              <label key={action.id} className="flex items-center gap-2 rounded-lg border border-cyan/10 px-2.5 py-1.5">
                <input type="checkbox" checked={enabled} onChange={(event) => void toggleQuick(action.id, event.target.checked)} className="accent-cyan" />
                <span className="flex-1 text-[11.5px] text-ink">{action.label}</span>
              </label>
            );
          })}
        </div>
      </section>

      <section className="panel p-4">
        <p className="font-tech text-[10px] uppercase tracking-[0.2em] text-cyan/70">Notifications</p>
        <p className="mt-1 text-[10.5px] leading-relaxed text-muted">
          {permission === 'unsupported'
            ? 'This browser has no notification support.'
            : permission === 'granted'
              ? 'Enabled. Alerts appear while the app is running; a closed app would need a push service, which this build does not use.'
              : 'Allow notifications to hear about pairing, approvals, PC startup and connection changes.'}
        </p>
        {permission !== 'granted' && permission !== 'unsupported' && (
          <button
            type="button"
            className="btn-ghost mt-2 w-full justify-center py-2 text-[11px]"
            onClick={() => void ensureNotificationPermission().then((ok) => setPermission(ok ? 'granted' : notificationSupport()))}
          >
            <Bell size={13} /> Enable notifications
          </button>
        )}
      </section>

      {installEvent && (
        <button
          type="button"
          className="btn-primary w-full justify-center py-2.5 text-[11px]"
          onClick={() => {
            void (installEvent as unknown as { prompt: () => Promise<void> }).prompt();
            setInstallEvent(null);
          }}
        >
          Install E.D.I.T.H. on this phone
        </button>
      )}

      <section>
        <p className="mb-1.5 font-tech text-[10px] uppercase tracking-[0.2em] text-cyan/70">Connection audit</p>
        <div className="space-y-1">
          {audit.slice(0, 8).map((entry) => (
            <div key={entry.id} className="flex items-start gap-2 text-[10px] text-muted">
              <span className="font-mono text-cyan/60">{entry.event}</span>
              <span className="flex-1 leading-snug">{entry.detail}</span>
            </div>
          ))}
          {audit.length === 0 && <p className="text-[10px] text-muted/60">No entries yet.</p>}
        </div>
      </section>

      <p className="pb-2 text-center text-[9.5px] text-muted/50">
        <Github size={10} className="mr-1 inline" /> E.D.I.T.H. · local-first · no API key on this device
      </p>
    </div>
  );
}
