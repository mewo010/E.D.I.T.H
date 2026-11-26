/**
 * PC control panel.
 *
 * Everything shown here comes from the machine: installed shortcuts, live
 * windows, real CPU/RAM/uptime, actual file listings and captures. When the
 * native host is not connected (browser preview, or the Tauri window closed)
 * the affected panels say so and disable their actions instead of simulating.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  AppWindow,
  BatteryCharging,
  Camera,
  Clipboard,
  Copy,
  Cpu,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  MemoryStick,
  Monitor,
  Play,
  Power,
  RefreshCw,
  Search,
  ShieldAlert,
  Square,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  ActivityEntry,
  DesktopApp,
  DesktopClipboardEntry,
  DesktopPermissionLevel,
  DesktopStatus,
  DesktopSystemMetrics,
  DesktopWindow,
} from '@shared/types';
import { categoryLabel } from '@shared/desktop';
import { Chip, ConfirmButton, Field, Modal, Panel, Spinner, StatRow, StatusDot, Toggle } from '../components/ui';
import { useApp } from '../context/AppContext';
import { ApiError, desktopApi } from '../lib/api';
import { formatDateTime, relativeTime } from '../lib/format';

interface DirEntry {
  name: string;
  path: string;
  type: 'file' | 'directory';
  size: number;
  modifiedAt: string;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function Desktop() {
  const { status, toast, refreshStatus, prefs } = useApp();
  const [desktop, setDesktop] = useState<DesktopStatus | null>(null);
  const [metrics, setMetrics] = useState<DesktopSystemMetrics | null>(null);
  const [apps, setApps] = useState<DesktopApp[]>([]);
  const [windows, setWindows] = useState<DesktopWindow[]>([]);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [appQuery, setAppQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [rootPath, setRootPath] = useState('');
  const [entries, setEntries] = useState<DirEntry[]>([]);
  const [fileLoading, setFileLoading] = useState(false);
  const [newFolder, setNewFolder] = useState('');
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [newFile, setNewFile] = useState<{ name: string; content: string } | null>(null);

  const [screenshot, setScreenshot] = useState<{ id: string; width: number; height: number; createdAt: string } | null>(null);
  const [clipboardText, setClipboardText] = useState('');
  const [clipboardHistory, setClipboardHistory] = useState<DesktopClipboardEntry[]>([]);
  const [workspaceDraft, setWorkspaceDraft] = useState({ apps: '', folders: '', urls: '' });
  const [pendingOp, setPendingOp] = useState<{ op: string; args: Record<string, unknown>; label: string } | null>(null);

  const hostConnected = desktop?.host.connected ?? false;
  const enabled = desktop?.enabled ?? false;
  const stopped = desktop?.emergencyStopped ?? false;

  const loadStatus = useCallback(async () => {
    try {
      const next = await desktopApi.status();
      setDesktop(next);
      setWorkspaceDraft({
        apps: next.workspace.apps.join('\n'),
        folders: next.workspace.folders.join('\n'),
        urls: next.workspace.urls.join('\n'),
      });
      if (!rootPath) {
        const preferred = next.roots.find((root) => root.id === 'projects' && root.exists) ?? next.roots.find((root) => root.exists);
        if (preferred) setRootPath(preferred.path);
      }
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [rootPath, toast]);

  const loadMetrics = useCallback(async () => {
    try {
      setMetrics(await desktopApi.system());
    } catch {
      /* the panel keeps its last sample */
    }
  }, []);

  const loadLists = useCallback(async () => {
    if (!hostConnected) {
      setApps([]);
      setWindows([]);
      return;
    }
    try {
      const [appsResult, windowsResult] = await Promise.all([desktopApi.apps(), desktopApi.windows()]);
      setApps(appsResult.apps);
      setWindows(windowsResult.windows);
    } catch {
      /* the banner already explains a missing host */
    }
  }, [hostConnected]);

  const loadActivity = useCallback(async () => {
    try {
      const result = await desktopApi.activity();
      setActivity(result.activity);
    } catch {
      /* non-fatal */
    }
  }, []);

  const loadDirectory = useCallback(
    async (target: string) => {
      if (!target) return;
      setFileLoading(true);
      try {
        const result = await desktopApi.execute('file.list', { path: target });
        if (!result.ok) throw new Error(result.summary);
        const data = result.data as { path: string; entries: DirEntry[] };
        setRootPath(data.path);
        setEntries(data.entries);
      } catch (error) {
        toast((error as Error).message, 'error');
      } finally {
        setFileLoading(false);
      }
    },
    [toast],
  );

  useEffect(() => {
    void loadStatus();
    void loadMetrics();
    void loadActivity();
  }, [loadActivity, loadMetrics, loadStatus]);

  useEffect(() => {
    if (!hostConnected) {
      setApps([]);
      setWindows([]);
      return;
    }
    void loadLists();
  }, [hostConnected, loadLists]);

  useEffect(() => {
    if (rootPath) void loadDirectory(rootPath);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootPath]);

  useEffect(() => {
    const timer = setInterval(() => void loadMetrics(), 5000);
    return () => clearInterval(timer);
  }, [loadMetrics]);

  const execute = useCallback(
    async (op: string, args: Record<string, unknown> = {}, confirm = false) => {
      setBusy(op);
      try {
        const result = await desktopApi.execute(op, args, confirm);
        if (result.ok) toast(result.summary, 'success');
        else toast(result.summary, 'error');
        void loadActivity();
        void loadStatus();
        if (op.startsWith('app.') || op === 'workspace.open') void loadLists();
        return result;
      } catch (error) {
        if (error instanceof ApiError && error.status === 428) {
          setPendingOp({ op, args, label: error.message });
          return null;
        }
        toast((error as Error).message, 'error');
        return null;
      } finally {
        setBusy(null);
      }
    },
    [loadActivity, loadLists, loadStatus, toast],
  );

  const toggleEnabled = async (next: boolean) => {
    try {
      setDesktop(await desktopApi.save({ enabled: next }));
      toast(next ? 'PC control enabled' : 'PC control disabled', 'success');
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  const emergencyStop = async () => {
    try {
      setDesktop(await desktopApi.emergencyStop());
      toast('Emergency stop engaged — every PC action is blocked', 'success');
      void refreshStatus();
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  const clearEmergencyStop = async () => {
    try {
      setDesktop(await desktopApi.clearEmergencyStop());
      toast('Emergency stop cleared', 'success');
      void refreshStatus();
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  const setPermission = async (op: string, level: DesktopPermissionLevel) => {
    if (!desktop) return;
    const permissions = { ...desktop.permissions, [op]: level };
    try {
      setDesktop(await desktopApi.setPermission(permissions));
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  const capture = async () => {
    setBusy('screenshot');
    try {
      const result = await desktopApi.execute('screenshot.capture', {}, false);
      if (!result.ok) {
        toast(result.summary, 'error');
        return;
      }
      const shot = result.data as { id: string; width: number; height: number; createdAt: string };
      setScreenshot(shot);
      toast(`Captured ${shot.width}×${shot.height}`, 'success');
      void loadActivity();
    } catch (error) {
      if (error instanceof ApiError && error.status === 428) {
        setPendingOp({ op: 'screenshot.capture', args: {}, label: 'Screen capture needs approval.' });
      } else {
        toast((error as Error).message, 'error');
      }
    } finally {
      setBusy(null);
    }
  };

  const createFolder = async () => {
    const name = newFolder.trim();
    if (!name) return;
    const result = await execute('file.mkdir', { parent: rootPath, name });
    if (result?.ok) {
      setNewFolder('');
      setShowNewFolder(false);
      void loadDirectory(rootPath);
    }
  };

  const createFile = async () => {
    if (!newFile) return;
    const result = await execute('file.write', { parent: rootPath, name: newFile.name, content: newFile.content });
    if (result?.ok) {
      setNewFile(null);
      void loadDirectory(rootPath);
    }
  };

  const filteredApps = useMemo(() => {
    const query = appQuery.trim().toLowerCase();
    if (!query) return apps.slice(0, 80);
    return apps.filter((app) => app.name.toLowerCase().includes(query)).slice(0, 80);
  }, [appQuery, apps]);

  const groupedOps = useMemo(() => {
    if (!desktop) return [];
    const groups = new Map<string, typeof desktop.ops>();
    for (const op of desktop.ops) {
      const list = groups.get(op.category) ?? [];
      list.push(op);
      groups.set(op.category, list);
    }
    return [...groups.entries()];
  }, [desktop]);

  const saveWorkspace = async () => {
    const split = (value: string) =>
      value
        .split('\n')
        .map((entry) => entry.trim())
        .filter(Boolean);
    try {
      setDesktop(
        await desktopApi.save({
          workspace: { apps: split(workspaceDraft.apps), folders: split(workspaceDraft.folders), urls: split(workspaceDraft.urls) },
        }),
      );
      toast('Workspace saved', 'success');
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  const platformLabel = hostConnected ? desktop?.host.platform ?? 'windows' : status?.desktop.nativePlatform ? 'host offline' : 'browser';

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-5">
      {/* Status banner */}
      <div
        className={`panel flex flex-wrap items-center gap-3 px-4 py-3 ${
          stopped ? 'border-neg/40' : enabled ? 'border-cyan/25' : ''
        }`}
      >
        <div className="flex items-center gap-2">
          <Monitor size={18} className={enabled && !stopped ? 'text-cyan' : 'text-muted'} />
          <div>
            <p className="flex items-center gap-2 text-[13px] text-ink">
              PC control
              <Chip tone={stopped ? 'neg' : enabled ? 'pos' : 'muted'}>{stopped ? 'stopped' : enabled ? 'enabled' : 'disabled'}</Chip>
              <Chip tone={hostConnected ? 'pos' : 'warn'}>{platformLabel}</Chip>
            </p>
            <p className="mt-0.5 text-[10.5px] text-muted/70">
              {hostConnected
                ? `Native layer ${desktop?.host.version || 'ready'} · ${desktop?.host.capabilities.length ?? 0} capabilities · last seen ${desktop?.host.lastSeenAt ? relativeTime(desktop.host.lastSeenAt) : 'now'}`
                : 'Native operations (apps, windows, clipboard, screenshots, volume) need the E.D.I.T.H. desktop app. File tools still run on the server.'}
            </p>
          </div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn-ghost py-1.5 text-[11.5px]"
            onClick={() => {
              void loadStatus();
              void loadLists();
              void loadActivity();
              void loadMetrics();
            }}
          >
            <RefreshCw size={13} /> Refresh
          </button>
          {stopped ? (
            <button type="button" className="btn-primary py-1.5 text-[11.5px]" onClick={() => void clearEmergencyStop()}>
              <Power size={13} /> Clear emergency stop
            </button>
          ) : (
            <button type="button" className="btn-danger py-1.5 text-[11.5px]" onClick={() => void emergencyStop()}>
              <ShieldAlert size={13} /> Emergency stop
            </button>
          )}
        </div>
      </div>

      {!enabled && (
        <Panel title="Enable PC control">
          <div className="space-y-2 p-4">
            <Toggle
              checked={enabled}
              onChange={(next) => void toggleEnabled(next)}
              label="Allow E.D.I.T.H. to operate this computer"
              description="Off by default. When enabled, only the operations you permit below can run; every action is logged and consequential ones ask first."
            />
            <p className="text-[10.5px] leading-snug text-muted/70">
              The assistant never receives a shell. It calls a fixed list of validated operations through the desktop app, and the
              native layer refuses anything outside it.
            </p>
          </div>
        </Panel>
      )}

      {loading ? (
        <div className="flex justify-center py-10">
          <Spinner className="h-5 w-5 text-cyan/60" />
        </div>
      ) : (
        <>
          {/* System */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel
              title="System monitor"
              action={
                <button type="button" className="btn-icon h-6 w-6" aria-label="Refresh system status" onClick={() => void loadMetrics()}>
                  <RefreshCw size={12} />
                </button>
              }
            >
              <div className="space-y-3 p-4">
                {metrics ? (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="rounded-lg border border-cyan/10 bg-cyan/[0.03] p-2.5">
                        <p className="flex items-center gap-1.5 text-[10.5px] uppercase tracking-wider text-muted">
                          <Cpu size={11} /> CPU
                        </p>
                        <p className="mt-1 font-mono text-lg text-ink">{metrics.cpu.usagePercent}%</p>
                        <p className="truncate text-[9.5px] text-muted/60">{metrics.cpu.cores} cores</p>
                      </div>
                      <div className="rounded-lg border border-cyan/10 bg-cyan/[0.03] p-2.5">
                        <p className="flex items-center gap-1.5 text-[10.5px] uppercase tracking-wider text-muted">
                          <MemoryStick size={11} /> RAM
                        </p>
                        <p className="mt-1 font-mono text-lg text-ink">{metrics.memory.usagePercent}%</p>
                        <p className="text-[9.5px] text-muted/60">
                          {metrics.memory.usedMb} / {metrics.memory.totalMb} MB
                        </p>
                      </div>
                    </div>
                    <div className="divide-y divide-cyan/[0.07]">
                      <StatRow label="Uptime" value={`${Math.floor(metrics.uptimeSeconds / 3600)}h`} />
                      <StatRow
                        label={<span className="flex items-center gap-1"><BatteryCharging size={11} /> Battery</span>}
                        value={
                          metrics.battery
                            ? metrics.battery.present
                              ? `${metrics.battery.percent}%${metrics.battery.charging ? ' · charging' : ''}`
                              : 'mains power'
                            : hostConnected
                              ? 'unavailable'
                              : 'needs desktop app'
                        }
                      />
                      <StatRow
                        label={<span className="flex items-center gap-1">{metrics.network.connected ? <Wifi size={11} /> : <WifiOff size={11} />} Network</span>}
                        value={metrics.network.connected ? `${metrics.network.addresses.length} address(es)` : 'disconnected'}
                      />
                      <StatRow label="Processes" value={metrics.processes.count ? `${metrics.processes.count} running` : 'not reported'} />
                      <StatRow label="Host" value={metrics.os.hostname} />
                      <StatRow label="OS" value={`${metrics.os.platform} ${metrics.os.release}`} />
                    </div>
                    {metrics.processes.top.length > 0 && (
                      <div className="rounded-lg border border-cyan/10 bg-abyss/50 p-2">
                        <p className="mb-1 text-[10px] uppercase tracking-wider text-muted">Top processes by memory</p>
                        <ul className="space-y-0.5">
                          {metrics.processes.top.slice(0, 5).map((process) => (
                            <li key={`${process.pid}-${process.name}`} className="flex justify-between font-mono text-[10px] text-ink/70">
                              <span className="truncate">{process.name}</span>
                              <span className="text-muted/70">{process.memoryMb} MB</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <p className="text-[9.5px] text-muted/50">Sampled {formatDateTime(metrics.capturedAt)}</p>
                  </>
                ) : (
                  <p className="text-[11.5px] text-muted">System metrics are unavailable.</p>
                )}
              </div>
            </Panel>

            <Panel
              title="Applications"
              action={
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    className="btn-ghost py-1 text-[10.5px]"
                    disabled={!hostConnected || !enabled}
                    onClick={() => void execute('app.list')}
                  >
                    <RefreshCw size={11} /> Scan
                  </button>
                </div>
              }
            >
              <div className="space-y-2.5 p-3">
                <div className="relative">
                  <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted/60" />
                  <input
                    className="field-sm pl-7"
                    placeholder={hostConnected ? `Search ${apps.length} installed applications` : 'Desktop app required'}
                    value={appQuery}
                    disabled={!hostConnected}
                    onChange={(event) => setAppQuery(event.target.value)}
                    aria-label="Search installed applications"
                  />
                </div>
                <div className="max-h-52 space-y-0.5 overflow-y-auto pr-1">
                  {filteredApps.map((app) => (
                    <div key={`${app.name}-${app.target}`} className="group flex items-center gap-2 rounded px-1.5 py-1 hover:bg-white/[0.03]">
                      <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink/80">{app.name}</span>
                      <button
                        type="button"
                        className="btn-icon h-6 w-6 opacity-0 transition group-hover:opacity-100"
                        title={`Open ${app.name}`}
                        aria-label={`Open ${app.name}`}
                        disabled={busy === 'app.launch'}
                        onClick={() => void execute('app.launch', { name: app.name, target: app.target })}
                      >
                        <Play size={11} />
                      </button>
                    </div>
                  ))}
                  {filteredApps.length === 0 && (
                    <p className="px-1 py-3 text-[11px] text-muted/60">
                      {hostConnected ? 'No applications indexed yet. Press Scan.' : 'Open the desktop app to enumerate Start-menu applications.'}
                    </p>
                  )}
                </div>
              </div>
            </Panel>
          </div>

          {/* Windows */}
          <Panel
            title={`Open windows ${windows.length ? `(${windows.length})` : ''}`}
            action={
              <button type="button" className="btn-icon h-6 w-6" aria-label="Refresh windows" onClick={() => void loadLists()}>
                <RefreshCw size={12} />
              </button>
            }
          >
            {windows.length === 0 ? (
              <p className="px-4 py-3 text-[11.5px] text-muted">
                {hostConnected ? 'No visible windows reported.' : 'Window control needs the E.D.I.T.H. desktop app.'}
              </p>
            ) : (
              <ul className="divide-y divide-cyan/[0.07]">
                {windows.slice(0, 14).map((window) => (
                  <li key={window.id} className="flex items-center gap-2 px-3 py-2">
                    <AppWindow size={13} className="shrink-0 text-cyan/70" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11.5px] text-ink/85">{window.title}</p>
                      <p className="font-mono text-[9.5px] text-muted/55">
                        {window.process || 'unknown'} · pid {window.pid}
                        {window.minimized ? ' · minimized' : window.maximized ? ' · maximized' : ''}
                      </p>
                    </div>
                    <button type="button" className="btn-icon h-6 w-6" title="Focus" aria-label="Focus window" onClick={() => void execute('window.control', { title: window.title, action: 'focus' })}>
                      <Play size={11} />
                    </button>
                    <button type="button" className="btn-icon h-6 w-6" title="Minimize" aria-label="Minimize window" onClick={() => void execute('window.control', { title: window.title, action: 'minimize' })}>
                      <Square size={11} />
                    </button>
                    <button type="button" className="btn-icon h-6 w-6" title="Close application" aria-label="Close application" onClick={() => void execute('app.close', { name: window.title })}>
                      <X size={11} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          {/* Files */}
          <Panel
            title="Files"
            action={
              <div className="flex items-center gap-1.5">
                <button type="button" className="btn-ghost py-1 text-[10.5px]" onClick={() => setShowNewFolder((value) => !value)} disabled={!rootPath}>
                  <FolderPlus size={11} /> Folder
                </button>
                <button type="button" className="btn-ghost py-1 text-[10.5px]" onClick={() => setNewFile({ name: 'notes.txt', content: '' })} disabled={!rootPath}>
                  <FilePlus2 size={11} /> Text file
                </button>
              </div>
            }
          >
            <div className="space-y-2 p-3">
              <div className="flex flex-wrap gap-1.5">
                {(desktop?.roots ?? []).map((root) => (
                  <button
                    key={root.id}
                    type="button"
                    disabled={!root.exists}
                    onClick={() => {
                      setRootPath(root.path);
                      void loadDirectory(root.path);
                    }}
                    className={`rounded border px-2 py-1 text-[10.5px] transition ${
                      rootPath === root.path ? 'border-cyan/40 bg-cyan/10 text-cyan' : 'border-cyan/10 text-muted hover:text-ink'
                    } disabled:opacity-40`}
                  >
                    {root.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 rounded border border-cyan/10 bg-abyss/50 px-2 py-1">
                <FolderOpen size={12} className="shrink-0 text-cyan/70" />
                <p className="min-w-0 flex-1 truncate font-mono text-[10px] text-muted">{rootPath || 'No approved folder'}</p>
                {fileLoading && <Spinner className="h-3 w-3" />}
              </div>
              {showNewFolder && (
                <div className="flex gap-1.5">
                  <input className="field-sm flex-1" placeholder="New folder name" value={newFolder} onChange={(event) => setNewFolder(event.target.value)} />
                  <button type="button" className="btn-primary h-[30px] px-2 text-[11px]" onClick={() => void createFolder()}>
                    Create
                  </button>
                </div>
              )}
              <div className="max-h-64 divide-y divide-cyan/[0.05] overflow-y-auto rounded border border-cyan/10">
                {entries.map((entry) => (
                  <div key={entry.path} className="group flex items-center gap-2 px-2 py-1.5 hover:bg-white/[0.03]">
                    {entry.type === 'directory' ? <Folder size={12} className="shrink-0 text-cyan/70" /> : <HardDrive size={12} className="shrink-0 text-muted/60" />}
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left text-[11.5px] text-ink/80 hover:text-cyan"
                      onClick={() => (entry.type === 'directory' ? void loadDirectory(entry.path) : void execute('file.open', { path: entry.path }))}
                    >
                      {entry.name}
                    </button>
                    <span className="shrink-0 font-mono text-[9.5px] text-muted/50">
                      {entry.type === 'file' ? formatSize(entry.size) : 'folder'}
                    </span>
                    <ConfirmButton
                      onConfirm={() => void execute('file.delete', { path: entry.path, confirm: true }, true)}
                      label={`Delete ${entry.name}`}
                      className="btn-icon h-6 w-6 opacity-0 transition group-hover:opacity-100 hover:text-neg"
                    />
                  </div>
                ))}
                {entries.length === 0 && !fileLoading && (
                  <p className="px-2 py-3 text-[11px] text-muted/60">This folder is empty or could not be read.</p>
                )}
              </div>
              <p className="text-[9.5px] leading-snug text-muted/50">
                Only approved folders are reachable. System directories and credential stores are blocked, and deletions always
                require a second confirmation.
              </p>
            </div>
          </Panel>

          {/* Screenshot + clipboard */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel
              title="Screen capture"
              action={
                <button type="button" className="btn-ghost py-1 text-[10.5px]" disabled={!hostConnected || busy === 'screenshot'} onClick={() => void capture()}>
                  <Camera size={11} /> Capture
                </button>
              }
            >
              <div className="space-y-2 p-3">
                {screenshot ? (
                  <>
                    <img
                      src={desktopApi.screenshotUrl(screenshot.id)}
                      alt="Latest screen capture"
                      className="max-h-56 w-full rounded border border-cyan/15 object-contain"
                    />
                    <p className="font-mono text-[9.5px] text-muted/60">
                      {screenshot.width}×{screenshot.height} · {formatDateTime(screenshot.createdAt)}
                    </p>
                  </>
                ) : (
                  <p className="rounded border border-cyan/10 bg-abyss/40 px-2 py-3 text-[11px] leading-snug text-muted/70">
                    {hostConnected
                      ? 'No capture yet. Capturing covers every monitor and requires your approval. Nothing is captured in the background.'
                      : 'Screen capture needs the E.D.I.T.H. desktop app.'}
                  </p>
                )}
                <p className="text-[9.5px] leading-snug text-muted/50">
                  Captures are stored locally under the app data folder and served only to this authenticated session.
                </p>
              </div>
            </Panel>

            <Panel
              title="Clipboard"
              action={
                <button
                  type="button"
                  className="btn-ghost py-1 text-[10.5px]"
                  disabled={!hostConnected}
                  onClick={() =>
                    void desktopApi
                      .execute('clipboard.read')
                      .then((result) => {
                        if (!result.ok) throw new Error(result.summary);
                        setClipboardText((result.data as { text: string }).text);
                      })
                      .catch((error: Error) => {
                        if (error instanceof ApiError && error.status === 428) {
                          setPendingOp({ op: 'clipboard.read', args: {}, label: 'Reading the clipboard needs approval.' });
                          return;
                        }
                        toast(error.message, 'error');
                      })
                  }
                >
                  <Copy size={11} /> Read
                </button>
              }
            >
              <div className="space-y-2 p-3">
                <textarea
                  className="field min-h-[70px] font-mono text-[11px]"
                  placeholder={hostConnected ? 'Clipboard text' : 'Desktop app required'}
                  value={clipboardText}
                  onChange={(event) => setClipboardText(event.target.value)}
                  disabled={!hostConnected}
                />
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    className="btn-primary h-[30px] px-2 text-[11px]"
                    disabled={!hostConnected || !clipboardText.trim()}
                    onClick={() => void execute('clipboard.write', { text: clipboardText })}
                  >
                    <Clipboard size={11} /> Copy to clipboard
                  </button>
                  <button
                    type="button"
                    className="btn-ghost h-[30px] px-2 text-[11px]"
                    disabled={!hostConnected}
                    onClick={() =>
                      void desktopApi
                        .clipboardHistory()
                        .then((result) => {
                          setClipboardHistory(result.entries);
                          toast(result.enabled ? 'History loaded' : 'Clipboard history is disabled in settings', 'info');
                        })
                        .catch((error: Error) => toast(error.message, 'error'))
                    }
                  >
                    History
                  </button>
                  {clipboardHistory.length > 0 && (
                    <ConfirmButton
                      onConfirm={() =>
                        void desktopApi.clearClipboardHistory().then(() => {
                          setClipboardHistory([]);
                          toast('Clipboard history cleared', 'success');
                        })
                      }
                      label="Clear clipboard history"
                      className="btn-icon h-6 w-6 hover:text-neg"
                    />
                  )}
                </div>
                {clipboardHistory.length > 0 && (
                  <ul className="max-h-32 space-y-1 overflow-y-auto">
                    {clipboardHistory.map((entry) => (
                      <li key={entry.id} className="rounded border border-cyan/10 px-2 py-1 font-mono text-[9.5px] text-muted">
                        <span className="text-ink/70">{entry.text.slice(0, 120)}</span>
                        <span className="ml-1 text-muted/50">· {relativeTime(entry.createdAt)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Panel>
          </div>

          {/* Workspace */}
          <Panel title="Development workspace">
            <div className="grid gap-3 p-4 sm:grid-cols-3">
              <Field label="Applications" hint="One per line, e.g. Visual Studio Code.">
                <textarea
                  className="field min-h-[84px] font-mono text-[11px]"
                  value={workspaceDraft.apps}
                  onChange={(event) => setWorkspaceDraft({ ...workspaceDraft, apps: event.target.value })}
                />
              </Field>
              <Field label="Folders" hint="Absolute approved folders.">
                <textarea
                  className="field min-h-[84px] font-mono text-[11px]"
                  value={workspaceDraft.folders}
                  onChange={(event) => setWorkspaceDraft({ ...workspaceDraft, folders: event.target.value })}
                />
              </Field>
              <Field label="Links" hint="Documentation, one URL per line.">
                <textarea
                  className="field min-h-[84px] font-mono text-[11px]"
                  value={workspaceDraft.urls}
                  onChange={(event) => setWorkspaceDraft({ ...workspaceDraft, urls: event.target.value })}
                />
              </Field>
            </div>
            <div className="flex items-center justify-between border-t border-cyan/10 px-4 py-2.5">
              <p className="text-[10px] text-muted/60">
                {prefs?.voice.wakeEnabled ? 'Say “prepare my development environment” to run these in order.' : 'Every step is reported individually.'}
              </p>
              <div className="flex gap-1.5">
                <button type="button" className="btn-ghost py-1.5 text-[11.5px]" onClick={() => void saveWorkspace()}>
                  Save
                </button>
                <button type="button" className="btn-primary py-1.5 text-[11.5px]" onClick={() => void execute('workspace.open')}>
                  <FolderOpen size={12} /> Open now
                </button>
              </div>
            </div>
          </Panel>

          {/* Permissions */}
          <Panel title="Permissions">
            <div className="space-y-3 p-4">
              {groupedOps.map(([category, ops]) => (
                <div key={category}>
                  <p className="mb-1 font-tech text-[10px] uppercase tracking-[0.16em] text-muted">{categoryLabel(category as never)}</p>
                  <div className="space-y-0.5">
                    {ops.map((op) => (
                      <div key={op.op} className="flex items-center gap-2 rounded px-1 py-1 hover:bg-white/[0.02]">
                        <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink/80">{op.label}</span>
                        <Chip tone={op.risk === 'destructive' ? 'neg' : op.risk === 'write' ? 'warn' : 'muted'}>{op.risk}</Chip>
                        <select
                          className="field-sm w-[86px] text-[10.5px]"
                          value={desktop?.permissions[op.op] ?? op.defaultPermission}
                          onChange={(event) => void setPermission(op.op, event.target.value as DesktopPermissionLevel)}
                          aria-label={`Permission for ${op.label}`}
                        >
                          <option value="allow">Allow</option>
                          <option value="ask">Ask</option>
                          <option value="deny">Deny</option>
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              <p className="text-[9.5px] leading-snug text-muted/50">
                “Ask” shows a confirmation dialog before the operation runs. Nothing here grants shell access; the operation list is
                fixed and validated server-side and again in the native layer.
              </p>
            </div>
          </Panel>

          {/* Activity */}
          <Panel
            title="Automation activity"
            action={
              <button type="button" className="btn-icon h-6 w-6" aria-label="Refresh activity" onClick={() => void loadActivity()}>
                <RefreshCw size={12} />
              </button>
            }
          >
            <ul className="divide-y divide-cyan/[0.06]">
              {activity.slice(0, 20).map((entry) => (
                <li key={entry.id} className="flex items-start gap-2 px-3 py-1.5">
                  <StatusDot tone="idle" />
                  <p className="min-w-0 flex-1 text-[11px] leading-snug text-ink/75">{entry.message}</p>
                  <span className="shrink-0 font-mono text-[9px] text-muted/45">{relativeTime(entry.createdAt)}</span>
                </li>
              ))}
              {activity.length === 0 && <li className="px-3 py-3 text-[11px] text-muted">No desktop activity yet.</li>}
            </ul>
          </Panel>
        </>
      )}

      {/* New text file */}
      <Modal
        open={!!newFile}
        title="New text file"
        onClose={() => setNewFile(null)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setNewFile(null)}>
              Cancel
            </button>
            <button type="button" className="btn-primary" onClick={() => void createFile()}>
              Create
            </button>
          </>
        }
      >
        {newFile && (
          <div className="space-y-3">
            <Field label="File name">
              <input className="field font-mono" value={newFile.name} onChange={(event) => setNewFile({ ...newFile, name: event.target.value })} />
            </Field>
            <Field label="Content" hint="Text formats only. Existing files are never overwritten silently.">
              <textarea
                className="field min-h-[140px] font-mono text-[11.5px]"
                value={newFile.content}
                onChange={(event) => setNewFile({ ...newFile, content: event.target.value })}
              />
            </Field>
          </div>
        )}
      </Modal>

      {/* Confirmation for permission-gated operations */}
      <Modal
        open={!!pendingOp}
        title="Approve PC operation"
        onClose={() => setPendingOp(null)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setPendingOp(null)}>
              Deny
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                if (!pendingOp) return;
                const { op, args } = pendingOp;
                setPendingOp(null);
                void execute(op, args, true);
              }}
            >
              <AlertTriangle size={13} /> Approve
            </button>
          </>
        }
      >
        <div className="space-y-2">
          <p className="text-[12.5px] leading-relaxed text-muted">{pendingOp?.label ?? 'This operation needs approval.'}</p>
          <pre className="max-h-40 overflow-auto rounded border border-cyan/15 bg-abyss/70 p-2 font-mono text-[10.5px] text-ink/75">
            {JSON.stringify({ op: pendingOp?.op, ...pendingOp?.args }, null, 2)}
          </pre>
          <p className="text-[10.5px] text-muted/70">
            Nothing happens until you approve. Denying leaves everything unchanged.
          </p>
        </div>
      </Modal>
    </div>
  );
}
