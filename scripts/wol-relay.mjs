#!/usr/bin/env node
/**
 * E.D.I.T.H. Wake-on-LAN relay.
 *
 * Run this on a device that is always on and on the same home network as the
 * sleeping PC — a Raspberry Pi, a NAS, a router with Node, or another desktop.
 * A sleeping PC cannot send its own magic packet, and a VPN does not carry
 * UDP broadcasts, so this is what makes remote wake-up work.
 *
 *   WOL_RELAY_TOKEN='choose-a-long-token' node scripts/wol-relay.mjs
 *   # → E.D.I.T.H. relay listening on http://0.0.0.0:8787
 *
 * Then set the relay URL (and token) in E.D.I.T.H. → Settings → Mobile devices.
 * Security: one POST endpoint, a shared bearer token, a strict MAC check, a
 * small request-rate limit and no file/system access of any kind.
 */
import http from 'node:http';
import dgram from 'node:dgram';

const PORT = Number(process.env.WOL_RELAY_PORT || 8787);
const HOST = process.env.WOL_RELAY_HOST || '0.0.0.0';
const TOKEN = process.env.WOL_RELAY_TOKEN || '';
const BROADCAST = process.env.WOL_RELAY_BROADCAST || '255.255.255.255';
const UDP_PORT = Number(process.env.WOL_RELAY_UDP_PORT || 9);

if (!TOKEN) {
  console.warn('[relay] WOL_RELAY_TOKEN is not set. Anyone who can reach this port could wake your PC.');
}

function parseMac(value) {
  const clean = String(value || '').replace(/[^0-9a-fA-F]/g, '');
  return clean.length === 12 ? clean.toUpperCase() : null;
}

function packet(hex) {
  const bytes = Buffer.alloc(102, 0xff);
  for (let repeat = 0; repeat < 16; repeat++) {
    for (let index = 0; index < 6; index++) {
      bytes[6 + repeat * 6 + index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
    }
  }
  return bytes;
}

function wake(mac) {
  return new Promise((resolve, reject) => {
    const hex = parseMac(mac);
    if (!hex) {
      reject(new Error('Invalid MAC address.'));
      return;
    }
    const socket = dgram.createSocket('udp4');
    socket.once('error', (error) => {
      socket.close();
      reject(error);
    });
    socket.bind(() => {
      try {
        socket.setBroadcast(true);
      } catch (error) {
        socket.close();
        reject(error);
        return;
      }
      const bytes = packet(hex);
      let sent = 0;
      const targets = [BROADCAST, '255.255.255.255'];
      for (const target of targets) {
        for (let repeat = 0; repeat < 3; repeat++) {
          socket.send(bytes, 0, bytes.length, UDP_PORT, target, (error) => {
            if (!error) sent += 1;
          });
        }
      }
      setTimeout(() => {
        socket.close();
        resolve(sent);
      }, 300);
    });
  });
}

const hits = new Map();
function allowed(ip) {
  const now = Date.now();
  const entry = hits.get(ip) || { count: 0, reset: now + 60_000 };
  if (now > entry.reset) {
    entry.count = 0;
    entry.reset = now + 60_000;
  }
  entry.count += 1;
  hits.set(ip, entry);
  return entry.count <= 12;
}

const server = http.createServer((req, res) => {
  const origin = req.headers.origin;
  res.setHeader('Access-Control-Allow-Origin', origin || '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Vary', 'Origin');

  if (req.method === 'OPTIONS') {
    res.writeHead(204).end();
    return;
  }
  if (req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(
      JSON.stringify({ ok: true, service: 'edith-wol-relay', broadcast: BROADCAST, port: UDP_PORT }),
    );
    return;
  }
  if (req.method !== 'POST' || !req.url?.startsWith('/wake')) {
    res.writeHead(404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'Not found.' }));
    return;
  }
  if (TOKEN && req.headers.authorization !== `Bearer ${TOKEN}`) {
    res.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'Bad relay token.' }));
    return;
  }
  if (!allowed(req.socket.remoteAddress || 'unknown')) {
    res.writeHead(429, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'Too many attempts.' }));
    return;
  }

  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 2000) req.destroy();
  });
  req.on('end', async () => {
    let mac = '';
    try {
      mac = JSON.parse(body || '{}').mac;
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'Invalid JSON.' }));
      return;
    }
    try {
      const sent = await wake(mac);
      console.log(`[relay] woke ${parseMac(mac)} from ${req.socket.remoteAddress} (${sent} packets)`);
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, sent }));
    } catch (error) {
      res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: error.message }));
    }
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[relay] E.D.I.T.H. relay listening on http://${HOST}:${PORT}`);
  console.log(`[relay] broadcasting to ${BROADCAST}:${UDP_PORT}${TOKEN ? ' (token required)' : ' (no token)'}`);
});
