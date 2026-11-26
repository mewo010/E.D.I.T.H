/**
 * Desktop settings: the master switch, approved folders, clipboard history and
 * the emergency stop. The permission matrix and the live panels live on the PC
 * Control page; this panel is the configuration surface.
 */
import { useCallback, useEffect, useState } from 'react';
import { FolderCheck, FolderPlus, Monitor, ShieldAlert, Trash2 } from 'lucide-react';
import type { DesktopStatus } from '@shared/types';
import { Chip, Field, Panel, StatusDot, Toggle } from './ui';
import { useApp } from '../context/AppContext';
import { desktopApi } from '../lib/api';
import { relativeTime } from '../lib/format';

export function DesktopSettings() {
  const { toast, refreshStatus } = useApp();
  const [status, setStatus] = useState<DesktopStatus | null>(null);
  const [rootDraft, setRootDraft] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setStatus(await desktopApi.status());
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (patch: Partial<Parameters<typeof desktopApi.save>[0]>) => {
    setBusy(true);
    try {
      setStatus(await desktopApi.save(patch));
      void refreshStatus();
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const addRoot = async () => {
    const value = rootDraft.trim();
    if (!value) return;
    try {
      const result = await desktopApi.addRoot(value);
      setStatus(await desktopApi.status());
      setRootDraft('');
      toast(`Approved folder added (${result.roots.length} total)`, 'success');
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  const removeRoot = async (path: string) => {
    try {
      await desktopApi.removeRoot(path);
      setStatus(await desktopApi.status());
      toast('Folder removed from the approved list', 'success');
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  const emergencyStop = async () => {
    try {
      setStatus(await desktopApi.emergencyStop());
      void refreshStatus();
      toast('Emergency stop engaged', 'success');
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  const clearStop = async () => {
    try {
      setStatus(await desktopApi.clearEmergencyStop());
      void refreshStatus();
      toast('Emergency stop cleared', 'success');
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  if (!status) {
    return (
      <Panel title="Desktop">
        <p className="px-4 py-6 text-[11.5px] text-muted">Loading desktop status…</p>
      </Panel>
    );
  }

  return (
    <div className="space-y-4">
      <Panel title="PC control">
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-cyan/10 bg-cyan/[0.03] px-3 py-2.5">
            <StatusDot tone={status.emergencyStopped ? 'error' : status.enabled ? 'ok' : 'idle'} pulse={status.enabled && !status.emergencyStopped} />
            <p className="flex-1 text-[12px] text-ink">
              {status.emergencyStopped ? 'Emergency stop engaged' : status.enabled ? 'PC control enabled' : 'PC control disabled'}
            </p>
            <Chip tone={status.host.connected ? 'pos' : 'warn'}>{status.host.connected ? 'native host connected' : 'host offline'}</Chip>
            <Chip tone={status.nativePlatform ? 'pos' : 'muted'}>{status.nativePlatform ? 'windows server' : 'non-windows server'}</Chip>
          </div>
          <p className="text-[10.5px] leading-snug text-muted/70">
            {status.host.connected
              ? `Native layer v${status.host.version || '—'} · ${status.host.capabilities.length} capabilities · last seen ${status.host.lastSeenAt ? relativeTime(status.host.lastSeenAt) : 'now'}.`
              : 'Applications, windows, clipboard, screenshots and volume require the E.D.I.T.H. desktop app. File tools run in the local server and work without it.'}
          </p>
          <Toggle
            checked={status.enabled}
            onChange={(next) => void save({ enabled: next })}
            disabled={busy}
            label="Enable PC control"
            description="Off by default. Only the operations you permit on the PC Control page can run, and every action is logged."
          />
          <Toggle
            checked={status.clipboardHistoryEnabled}
            onChange={(next) => void save({ clipboardHistoryEnabled: next })}
            disabled={busy}
            label="Clipboard history"
            description="Stores text E.D.I.T.H. copies and items you explicitly capture. Nothing is polled or collected in the background."
          />
          <div className="flex flex-wrap gap-2">
            {status.emergencyStopped ? (
              <button type="button" className="btn-primary py-1.5 text-[11.5px]" onClick={() => void clearStop()}>
                Clear emergency stop
              </button>
            ) : (
              <button type="button" className="btn-danger py-1.5 text-[11.5px]" onClick={() => void emergencyStop()}>
                <ShieldAlert size={13} /> Emergency stop
              </button>
            )}
            <a href="/desktop" className="btn-ghost py-1.5 text-[11.5px]">
              <Monitor size={13} /> Open PC Control
            </a>
          </div>
        </div>
      </Panel>

      <Panel title="Approved folders">
        <div className="space-y-2 p-4">
          <ul className="divide-y divide-cyan/[0.07] rounded border border-cyan/10">
            {status.roots.map((root) => (
              <li key={root.id} className="flex items-center gap-2 px-2.5 py-1.5">
                <FolderCheck size={12} className={root.exists ? 'text-cyan' : 'text-muted/40'} />
                <div className="min-w-0 flex-1">
                  <p className="text-[11.5px] text-ink/85">{root.label}</p>
                  <p className="truncate font-mono text-[9.5px] text-muted/60">{root.path}</p>
                </div>
                {!root.exists && <Chip tone="warn">missing</Chip>}
                {root.id.startsWith('custom-') && (
                  <button
                    type="button"
                    className="btn-icon h-6 w-6 hover:text-neg"
                    aria-label={`Remove ${root.label}`}
                    onClick={() => void removeRoot(root.path)}
                  >
                    <Trash2 size={11} />
                  </button>
                )}
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <Field label="Add an approved folder" className="flex-1" hint="Absolute path. System folders and credential stores are always refused.">
              <input
                className="field font-mono text-[11.5px]"
                value={rootDraft}
                onChange={(event) => setRootDraft(event.target.value)}
                placeholder="C:\\Work\\Projects"
              />
            </Field>
            <button type="button" className="btn-primary h-[38px]" onClick={() => void addRoot()} disabled={!rootDraft.trim()}>
              <FolderPlus size={14} /> Add
            </button>
          </div>
          <p className="text-[10px] leading-snug text-muted/60">
            File operations are restricted to these trees. Paths containing “..”, device paths, network shares, system directories
            and private credential files are rejected before anything is touched.
          </p>
        </div>
      </Panel>

      <Panel title="Permission posture">
        <div className="space-y-2 p-4">
          <p className="text-[11.5px] leading-snug text-muted">
            {Object.entries(status.permissions).filter(([, level]) => level === 'allow').length} operations allowed ·{' '}
            {Object.entries(status.permissions).filter(([, level]) => level === 'ask').length} ask first ·{' '}
            {Object.entries(status.permissions).filter(([, level]) => level === 'deny').length} denied.
          </p>
          <a href="/desktop" className="text-[11.5px] text-cyan hover:underline">
            Adjust per-operation permissions →
          </a>
        </div>
      </Panel>
    </div>
  );
}
