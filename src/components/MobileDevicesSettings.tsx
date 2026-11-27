/**
 * Desktop side of the phone companion: pairing offers with a QR code and a
 * countdown, explicit approval, paired-device list with revocation, Wake-on-LAN
 * configuration and the optional Windows startup entry.
 *
 * The QR carries a one-time secret; it is useless until the operator presses
 * Approve here, and useless again once redeemed.
 */
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Copy, KeyRound, Laptop, Power, QrCode, RefreshCw, ShieldOff, Smartphone, Trash2, XCircle } from 'lucide-react';
import type { MobileDevice } from '@shared/mobile';
import { Chip, Field, Panel, Spinner, StatusDot, Toggle } from './ui';
import { useApp } from '../context/AppContext';
import { mobilePanelApi, type PairingPanelState } from '../lib/api';
import { isTauriHost, nativeStartupSet, nativeStartupStatus, type NativeStartupState } from '../lib/tauri';

function remaining(expiresAt: string): number {
  return Math.max(0, Math.round((new Date(expiresAt).getTime() - Date.now()) / 1000));
}

export function MobileDevicesSettings() {
  const { toast } = useApp();
  const [offer, setOffer] = useState<{ qrImage: string | null; code: string; expiresAt: string } | null>(null);
  const [pairing, setPairing] = useState<PairingPanelState | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [devices, setDevices] = useState<MobileDevice[]>([]);
  const [starting, setStarting] = useState(false);
  const [busy, setBusy] = useState(false);

  const [settings, setSettings] = useState<Awaited<ReturnType<typeof mobilePanelApi.settings>> | null>(null);
  const [addresses, setAddresses] = useState<{ name: string; address: string }[]>([]);
  const [mac, setMac] = useState('');
  const [broadcast, setBroadcast] = useState('');
  const [relay, setRelay] = useState('');
  const [relayToken, setRelayToken] = useState('');
  const [health, setHealth] = useState('');
  const [timeoutMs, setTimeoutMs] = useState(90_000);
  const [saving, setSaving] = useState(false);
  const [startup, setStartup] = useState<NativeStartupState>({ supported: false, enabled: false, command: '' });
  const [startupBusy, setStartupBusy] = useState(false);

  const loadDevices = useCallback(async () => {
    try {
      const result = await mobilePanelApi.devices();
      setDevices(result.devices);
    } catch {
      /* handled by the panel's error text */
    }
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const result = await mobilePanelApi.settings();
      setSettings(result);
      setMac(result.wolMac ?? '');
      setBroadcast(result.wolBroadcast ?? '');
      setRelay(result.wolRelayUrl ?? '');
      setHealth(result.pcHealthUrl ?? '');
      setTimeoutMs(result.wolTimeoutMs);
    } catch (error) {
      toast((error as Error).message, 'error');
    }
    try {
      const info = await mobilePanelApi.relayInfo();
      setAddresses(info.addresses);
    } catch {
      /* optional */
    }
    setStartup(await nativeStartupStatus());
  }, [toast]);

  useEffect(() => {
    void loadDevices();
    void loadSettings();
  }, [loadDevices, loadSettings]);

  // Keep the offer live while it is on screen (expiry and approval are server-side).
  useEffect(() => {
    if (!offer) return;
    let cancelled = false;
    const tick = async () => {
      setSeconds(remaining(offer.expiresAt));
      try {
        const current = await mobilePanelApi.currentPairing();
        if (cancelled) return;
        setPairing(current.pairing);
        if (current.pairing?.status === 'consumed') {
          setOffer(null);
          setPairing(null);
          await loadDevices();
          toast('Phone paired successfully.', 'success');
        }
        if (current.pairing && ['expired', 'denied'].includes(current.pairing.status)) {
          setOffer(null);
          setPairing(null);
        }
      } catch {
        /* transient */
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [offer, loadDevices, toast]);

  const startPairing = async () => {
    setStarting(true);
    try {
      const result = await mobilePanelApi.createPairing();
      setOffer({ qrImage: result.offer.qrImage, code: result.offer.code, expiresAt: result.offer.expiresAt });
      setPairing(result.state);
      setSeconds(remaining(result.offer.expiresAt));
      toast('Pairing code created — it expires in 3 minutes.', 'success');
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setStarting(false);
    }
  };

  const decide = async (approve: boolean) => {
    if (!pairing) return;
    setBusy(true);
    try {
      const result = approve ? await mobilePanelApi.approve(pairing.id) : await mobilePanelApi.deny(pairing.id);
      setPairing(result.pairing);
      toast(approve ? 'Approved. The phone can finish pairing now.' : 'Pairing refused.', approve ? 'success' : 'error');
      if (!approve) setOffer(null);
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (device: MobileDevice) => {
    try {
      await mobilePanelApi.revoke(device.id);
      await loadDevices();
      toast(`${device.name} revoked.`, 'success');
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  const saveConnection = async () => {
    setSaving(true);
    try {
      const result = await mobilePanelApi.saveSettings({
        wolMac: mac.trim() || null,
        wolBroadcast: broadcast.trim() || null,
        wolRelayUrl: relay.trim() || null,
        pcHealthUrl: health.trim() || null,
        wolTimeoutMs: timeoutMs,
        ...(relayToken.trim() ? { relayToken: relayToken.trim() } : {}),
      });
      setRelayToken('');
      toast(result.wake.detail, 'success');
      await loadSettings();
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const toggleStartup = async (enabled: boolean) => {
    setStartupBusy(true);
    try {
      const next = await nativeStartupSet(enabled);
      setStartup(next);
      await mobilePanelApi.saveSettings({ startupEnabled: next.enabled }).catch(() => undefined);
      toast(next.enabled ? 'E.D.I.T.H. will start with Windows.' : 'Startup entry removed.', 'success');
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setStartupBusy(false);
    }
  };

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast('Copied.', 'success');
    } catch {
      toast('Copy failed — select the text manually.', 'error');
    }
  };

  return (
    <div className="space-y-4">
      <Panel
        title="Mobile devices"
        action={
          <button type="button" className="btn-primary h-8 px-2.5 text-[11px]" onClick={() => void startPairing()} disabled={starting}>
            {starting ? <Spinner className="h-3.5 w-3.5" /> : <QrCode size={13} />} Pair a phone
          </button>
        }
      >
        <div className="space-y-3 p-4">
          {!offer && (
            <p className="text-[11.5px] leading-relaxed text-muted">
              Open <span className="text-ink">/m</span> in Chrome on Android, then scan the code. The phone gets a
              revocable device token — never an API key. Pairing needs your approval here first.
            </p>
          )}

          {offer && (
            <div className="flex flex-col gap-3 rounded-lg border border-cyan/15 bg-cyan/[0.03] p-3 sm:flex-row">
              {offer.qrImage ? (
                <img src={offer.qrImage} alt="Pairing QR code" className="h-40 w-40 self-center rounded-lg border border-cyan/20" />
              ) : (
                <div className="flex h-40 w-40 items-center justify-center self-center rounded-lg border border-cyan/20 text-[10px] text-muted">
                  QR unavailable — use the code
                </div>
              )}
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-center gap-2">
                  <StatusDot tone={pairing?.status === 'scanned' ? 'warn' : pairing?.status === 'approved' ? 'ok' : 'idle'} />
                  <p className="text-[11.5px] text-ink">
                    {pairing?.status === 'scanned'
                      ? `${pairing.deviceName ?? 'A phone'} is requesting access`
                      : pairing?.status === 'approved'
                        ? 'Approved — waiting for the phone to finish'
                        : 'Waiting for the phone to scan'}
                  </p>
                  <Chip tone={seconds > 0 ? 'cyan' : 'neg'}>{seconds > 0 ? `${seconds}s left` : 'expired'}</Chip>
                </div>
                <div className="flex items-center gap-2">
                  <code className="rounded bg-abyss px-2 py-1 font-mono text-[15px] tracking-[0.28em] text-cyan">{offer.code}</code>
                  <button type="button" className="text-muted hover:text-cyan" onClick={() => void copy(offer.code)} aria-label="Copy code">
                    <Copy size={13} />
                  </button>
                </div>
                <p className="text-[10px] leading-snug text-muted/70">
                  Type this 8-character code on the phone if the camera is unavailable. Single use, three-minute expiry.
                </p>
                <div className="flex gap-2">
                  <button type="button" className="btn-primary h-8 px-3 text-[11px]" disabled={busy || pairing?.status !== 'scanned'} onClick={() => void decide(true)}>
                    <CheckCircle2 size={13} /> Approve
                  </button>
                  <button type="button" className="btn-ghost h-8 px-3 text-[11px]" disabled={busy || !pairing} onClick={() => void decide(false)}>
                    <XCircle size={13} /> Refuse
                  </button>
                  <button type="button" className="btn-ghost h-8 px-2 text-[11px]" onClick={() => void startPairing()}>
                    <RefreshCw size={13} />
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            {devices.map((device) => (
              <div key={device.id} className="flex items-center gap-2 rounded-lg border border-cyan/10 bg-abyss/60 px-3 py-2">
                <Smartphone size={14} className={device.revokedAt ? 'text-muted/50' : 'text-cyan'} />
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-[11.5px] ${device.revokedAt ? 'text-muted/60 line-through' : 'text-ink'}`}>{device.name}</p>
                  <p className="text-[10px] text-muted/70">
                    {device.platform} · paired {new Date(device.createdAt).toLocaleDateString()} ·{' '}
                    {device.revokedAt ? 'revoked' : device.lastSeenAt ? `seen ${new Date(device.lastSeenAt).toLocaleString()}` : 'never used'}
                  </p>
                </div>
                {!device.revokedAt && (
                  <button type="button" className="btn-ghost h-7 px-2 text-[10px]" onClick={() => void revoke(device)}>
                    <Trash2 size={11} /> Revoke
                  </button>
                )}
              </div>
            ))}
            {devices.length === 0 && <p className="text-[10.5px] text-muted/60">No phones paired yet.</p>}
          </div>
        </div>
      </Panel>

      <Panel title="Connection & wake">
        <div className="space-y-3 p-4">
          <div className="rounded-lg border border-cyan/10 bg-cyan/[0.03] px-3 py-2">
            <p className="text-[11.5px] text-ink">Reachable addresses on this PC</p>
            <div className="mt-1 space-y-0.5">
              {addresses.map((entry) => (
                <p key={entry.address} className="font-mono text-[10.5px] text-muted">
                  http://{entry.address}:3000/m <span className="text-muted/50">({entry.name})</span>
                </p>
              ))}
              {addresses.length === 0 && <p className="text-[10.5px] text-muted/60">No network interfaces reported.</p>}
            </div>
            <p className="mt-1 text-[10px] leading-snug text-muted/60">
              Use one of these on the home Wi-Fi. Over Tailscale, use this PC’s 100.x.y.z address with the same path.
              Avoid a static assumption — DHCP addresses change, so pair again if the URL changes.
            </p>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="PC MAC address" hint="Wake-on-LAN target, e.g. your Ethernet adapter.">
              <input className="field font-mono" value={mac} onChange={(event) => setMac(event.target.value)} placeholder="AA:BB:CC:DD:EE:FF" />
            </Field>
            <Field label="Broadcast address" hint="Optional; 255.255.255.255 is used when empty.">
              <input className="field font-mono" value={broadcast} onChange={(event) => setBroadcast(event.target.value)} placeholder="192.168.1.255" />
            </Field>
            <Field label="Wake relay URL" hint="An always-on device on this LAN. See scripts/wol-relay.mjs.">
              <input className="field font-mono" value={relay} onChange={(event) => setRelay(event.target.value)} placeholder="http://raspberrypi.local:8787" />
            </Field>
            <Field label="Relay token" hint={settings?.relayTokenConfigured ? 'A token is stored. Leave empty to keep it.' : 'Optional shared secret.'}>
              <input type="password" className="field font-mono" value={relayToken} onChange={(event) => setRelayToken(event.target.value)} placeholder={settings?.relayTokenConfigured ? '•••• stored' : 'token'} />
            </Field>
            <Field label="PC health URL" hint="Polled by the phone to confirm the PC actually woke.">
              <input className="field font-mono" value={health} onChange={(event) => setHealth(event.target.value)} placeholder="http://192.168.1.50:3000/healthz" />
            </Field>
            <Field label={`Wake timeout — ${Math.round(timeoutMs / 1000)}s`}>
              <input type="range" min={30_000} max={240_000} step={10_000} value={timeoutMs} onChange={(event) => setTimeoutMs(Number(event.target.value))} className="w-full accent-cyan" />
            </Field>
          </div>
          <div className="flex items-center justify-between">
            <p className="text-[10px] leading-snug text-muted/70">{settings?.wake.detail ?? ''}</p>
            <button type="button" className="btn-primary h-8 px-3 text-[11px]" onClick={() => void saveConnection()} disabled={saving}>
              {saving ? <Spinner className="h-3.5 w-3.5" /> : <KeyRound size={12} />} Save
            </button>
          </div>
          <details className="rounded border border-cyan/10 bg-abyss/60 px-3 py-2 text-[10.5px] leading-relaxed text-muted/80">
            <summary className="cursor-pointer text-cyan/80">Wake-on-LAN prerequisites (BIOS, adapter, Windows)</summary>
            <ul className="mt-1.5 list-disc space-y-1 pl-4">
              <li>BIOS/UEFI: enable “Wake on LAN”, “Power On By PCI-E” or “Resume by LAN”.</li>
              <li>Device Manager → your adapter → Power Management: allow it to wake the computer; disable “only allow a magic packet…” if waking fails.</li>
              <li>Disable Windows Fast Startup: shutdown otherwise behaves like hibernate and cannot be woken.</li>
              <li>A sleeping PC cannot send its own wake packet. Use the relay (or your router’s wake feature) for remote wake.</li>
              <li>A VPN carries no broadcast, so Tailscale alone cannot wake the machine — the relay must be on the LAN.</li>
            </ul>
          </details>
        </div>
      </Panel>

      <Panel title="Windows startup">
        <div className="space-y-3 p-4">
          <div className="flex items-start gap-2">
            <Laptop size={15} className="mt-0.5 text-cyan" />
            <p className="text-[11px] leading-relaxed text-muted">
              When enabled, E.D.I.T.H. launches at your sign-in, starts its local server and native PC integration, and
              tells a paired phone it is ready. This is a single visible <span className="text-ink">HKCU Run</span> entry — no
              service, no hidden persistence, and the toggle removes it.
            </p>
          </div>
          {startup.supported ? (
            <Toggle
              checked={startup.enabled}
              onChange={(next) => void toggleStartup(next)}
              label={startup.enabled ? 'Starts with Windows' : 'Does not start with Windows'}
              description={startupBusy ? 'Updating the registry entry…' : startup.command ? `Entry: ${startup.command}` : ''}
            />
          ) : (
            <p className="rounded border border-cyan/10 bg-abyss/60 px-2.5 py-2 text-[10.5px] text-muted/70">
              {isTauriHost()
                ? 'Automatic startup is only available on Windows.'
                : 'Run the installed desktop app to change Windows startup. The browser cannot write this entry.'}
            </p>
          )}
          {settings?.notifyOnStartup && (
            <p className="flex items-center gap-1.5 text-[10.5px] text-muted/70">
              <Power size={11} className="text-cyan/80" /> Paired phones are notified when the server starts.
            </p>
          )}
        </div>
      </Panel>

      <Panel title="Remote access with Tailscale">
        <div className="space-y-2 p-4 text-[11px] leading-relaxed text-muted">
          <ol className="list-decimal space-y-1 pl-4">
            <li>Install Tailscale on this PC and on the Android phone, signed into the same tailnet.</li>
            <li>Copy this PC’s Tailscale IPv4 address (starts with 100.).</li>
            <li>On the phone, open <span className="font-mono text-ink">http://100.x.y.z:3000/m</span> in Chrome and pair.</li>
            <li>Keep the Express server off the public internet: no port forwarding, no public tunnel.</li>
          </ol>
          <p className="rounded border border-cyan/10 bg-abyss/60 px-2.5 py-2 text-[10px] leading-snug text-muted/70">
            Requests from any address other than this machine must present a paired device token. A VPN changes the
            address, never the permission rules.
          </p>
          <div className="flex items-center gap-1.5 text-[10px] text-muted/60">
            <ShieldOff size={11} /> {settings?.enabled ? 'Remote device access enabled' : 'Remote device access disabled in settings'}
          </div>
        </div>
      </Panel>
    </div>
  );
}
