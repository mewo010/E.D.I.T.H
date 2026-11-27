/**
 * Wake-on-LAN sender (server-side).
 *
 * This only works while the E.D.I.T.H. server is running — i.e. while the PC
 * is already awake. That is useful for a sleeping *display* or a PC that is
 * awake but idle, and for testing the MAC configuration, but it can never
 * wake a powered-down machine. Real remote wake-ups need the always-on relay
 * (`scripts/wol-relay.mjs`) or a router with a built-in wake feature; the UI
 * states which one was used and never reports success from a sent packet.
 */
import dgram from 'node:dgram';
import os from 'node:os';
import { buildMagicPacket, formatMac, parseMac, isValidBroadcast } from '../../shared/wol.js';

export interface WakeOptions {
  address?: string;
  port?: number;
  repeats?: number;
}

export interface WakeSendResult {
  sent: boolean;
  address: string;
  port: number;
  packets: number;
  mac: string;
}

function localBroadcastHints(): string[] {
  const hints = new Set<string>(['255.255.255.255']);
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      const parts = entry.address.split('.');
      if (parts.length === 4) hints.add(`${parts[0]}.${parts[1]}.${parts[2]}.255`);
    }
  }
  return [...hints];
}

export function broadcastCandidates(): string[] {
  return localBroadcastHints();
}

/** Send the magic packet to every candidate broadcast address. */
export async function sendMagicPacket(mac: string, options: WakeOptions = {}): Promise<WakeSendResult> {
  const hex = parseMac(mac);
  if (!hex) throw new Error('The configured MAC address is not valid.');
  const port = Math.min(65535, Math.max(1, options.port ?? 9));
  const repeats = Math.min(5, Math.max(1, options.repeats ?? 3));
  const packet = Buffer.from(buildMagicPacket(hex));
  const targets =
    options.address && isValidBroadcast(options.address) ? [options.address] : localBroadcastHints();

  const socket = dgram.createSocket('udp4');
  let packets = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(() => {
        try {
          socket.setBroadcast(true);
          resolve();
        } catch (error) {
          reject(error);
        }
      });
    });
    for (const address of targets) {
      for (let repeat = 0; repeat < repeats; repeat++) {
        await new Promise<void>((resolve) => {
          socket.send(packet, 0, packet.length, port, address, (error) => {
            if (!error) packets += 1;
            resolve();
          });
        });
      }
    }
  } finally {
    socket.close();
  }

  return { sent: packets > 0, address: targets.join(', '), port, packets, mac: formatMac(hex) };
}

/**
 * Ask the relay to broadcast on the home network. The relay is a small
 * no-dependency script the operator runs on an always-on device; it validates
 * the MAC and an optional shared token before sending anything.
 */
export async function askRelay(
  relayUrl: string,
  token: string | null,
  mac: string,
  timeoutMs = 6000,
): Promise<{ ok: boolean; message: string }> {
  let url: URL;
  try {
    url = new URL('/wake', relayUrl.endsWith('/') ? relayUrl : `${relayUrl}/`);
  } catch {
    return { ok: false, message: 'The relay URL is not a valid http(s) address.' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, message: 'Relay URL must be http or https.' };
  }
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ mac: formatMac(parseMac(mac) ?? '') }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      return { ok: false, message: `Relay refused the request (${response.status})${text ? `: ${text.slice(0, 120)}` : ''}.` };
    }
    return { ok: true, message: 'Relay accepted the wake packet.' };
  } catch (error) {
    return { ok: false, message: `Could not reach the relay: ${(error as Error).message}.` };
  }
}

/** Server-side reachability probe, used for status panels (not for waking). */
export async function probeHealth(url: string, timeoutMs = 2500): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return response.ok;
  } catch {
    return false;
  }
}

export function validHealthUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}
