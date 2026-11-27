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

  plugins: {
    // The connect screen calls `Capacitor.Plugins.CapacitorHttp.request()`
    // directly for its reachability probe, because the shell page lives on the
    // app's own https://localhost origin and a WebView `fetch` to the PC's
    // plain-HTTP LAN address would be blocked as mixed content (and would need
    // CORS headers the PC does not send). Calling the plugin explicitly keeps
    // the request native without patching window.fetch globally — the global
    // patch buffers every response and would break the streamed chat replies
    // the /m page relies on.
    CapacitorHttp: { enabled: false },
  },

  server: {
    // The bundled connect screen runs on a secure local origin, so its
    // localStorage and web APIs behave like a normal HTTPS page. The probe to
    // the PC does not happen from that origin (see the CapacitorHttp note
    // above); only the final navigation to <pc>/m leaves the shell.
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
