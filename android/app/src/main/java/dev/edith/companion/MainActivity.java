package dev.edith.companion;

import android.os.Bundle;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

/**
 * Native host for the E.D.I.T.H. companion.
 *
 * <p>Almost everything lives in the web app the PC serves, so this activity only
 * adds what a WebView cannot do on its own:
 *
 * <ul>
 *   <li>Android's back gesture walks the WebView history first (skipping to the
 *       PC picker, or leaving the app at the picker) instead of closing the app
 *       from a chat screen.</li>
 *   <li>Camera and microphone requests are granted by Capacitor's
 *       BridgeWebChromeClient, which asks for the CAMERA / RECORD_AUDIO runtime
 *       permissions declared in AndroidManifest.xml.</li>
 * </ul>
 *
 * <p>No API keys, device tokens or server credentials exist in this file: the
 * phone shows the PC's pairing gate and keeps the resulting token on the PC's
 * origin inside the WebView.
 */
public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onBackPressed() {
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }
}
