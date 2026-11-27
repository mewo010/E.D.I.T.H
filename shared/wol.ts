/**
 * Wake-on-LAN packet construction.
 *
 * A magic packet is six 0xFF bytes followed by the target MAC repeated
 * sixteen times, sent as a UDP broadcast on the local network. It can only
 * work when some device on that network is awake to send it — a sleeping PC
 * cannot wake itself, and a VPN tunnel does not deliver broadcasts.
 */

export function parseMac(input: string): string | null {
  const clean = input.trim().replace(/[^0-9a-fA-F]/g, '');
  if (clean.length !== 12) return null;
  return clean.toUpperCase();
}

export function formatMac(hex: string): string {
  return hex.match(/.{2}/g)?.join(':') ?? hex;
}

export function buildMagicPacket(mac: string): Uint8Array {
  const hex = parseMac(mac);
  if (!hex) throw new Error('That is not a valid MAC address.');
  const bytes = new Uint8Array(6 + 16 * 6);
  bytes.fill(0xff, 0, 6);
  for (let repeat = 0; repeat < 16; repeat++) {
    for (let index = 0; index < 6; index++) {
      bytes[6 + repeat * 6 + index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
    }
  }
  return bytes;
}

/** True when a broadcast address is a usable IPv4 target. */
export function isValidBroadcast(address: string): boolean {
  const parts = address.split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

/**
 * The directed broadcast for a /24 style network, e.g. 192.168.1.24 →
 * 192.168.1.255. Used only as a hint; the operator can override it.
 */
export function guessBroadcast(ip: string): string | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/.exec(ip.trim());
  if (!match) return null;
  if (!match.slice(1).every((part) => Number(part) <= 255)) return null;
  return `${match[1]}.${match[2]}.${match[3]}.255`;
}
