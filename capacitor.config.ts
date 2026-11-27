/**
 * Capacitor shell for the E.D.I.T.H. Android companion.
 *
 * The phone app is deliberately thin: it is a native container that loads the
 * `/m` companion served by *your* PC. There is no second backend and no bundled
 * copy of the app, so the phone always runs the exact build the desktop runs.
 *
 * `webDir` is the bundled "connect to your PC" screen shown on first launch
 * (android-shell/index.html). Once a PC address is confirmed, the WebView
 * navigates to `http://<pc>:3000/m`, which becomes the app's real UI.
 *
 * Package: dev.edith.companion — a separate package id from a future desktop
 * bundle so Android never confuses the two.
 */
import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'dev.edith.companion',
  appName: 'E.D.I.T.H.',
  webDir: 'android-shell',

  android: {
    // The companion talks to a plain-HTTP server on the local network (and to
    // Tailscale's 100.x range), so mixed content and cleartext must be allowed.
    // Pairing, per-device tokens and the PC permission registry are the actual
    // security boundary; TLS is only available if you put a proxy in front.
    allowMixedContent: true,
    captureInput: true,
    webContentsDebuggingEnabled: false,
    backgroundColor: '#030914',
  },

  server: {
    // The bundled connect screen runs on a secure local origin, so its
    // localStorage and web APIs behave like a normal HTTPS page.
    androidScheme: 'https',
    // Hosts the WebView may navigate to after the connect screen. Private
    // ranges (LAN), 100.64/10 (Tailscale) and MagicDNS/*.local names are the
    // supported paths; `*` is the final fallback so a custom hostname or a
    // self-hosted TLS proxy keeps working. Whatever host is used, the PC still
    // requires a paired device token — this list is not an authorisation.
    allowNavigation: [
      '192.168.*.*',
      '10.*.*.*',
      '172.*.*.*',
      '100.*.*.*',
      '*.ts.net',
      '*.local',
      '*.lan',
      '*',
    ],
  },
};

export default config;
