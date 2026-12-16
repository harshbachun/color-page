package local.dev.colorpage;

import android.app.Activity;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Color Page: a full-screen WebView on the PC companion (same idea as CodeDeck's Android shell).
 * The companion serves the app; by default it is reached at 127.0.0.1:47620 through
 * `adb reverse tcp:47620 tcp:47620` (scripts/connect-tablet.ps1), or at the PC's Wi-Fi address.
 * While the companion is unreachable, a built-in page waits and retries.
 */
public class MainActivity extends Activity {
    static final String DEFAULT_ADDRESS = "http://127.0.0.1:47620/";
    private WebView web;
    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean showingApp = false;
    private SharedPreferences prefs;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("colorpage", MODE_PRIVATE);
        Window w = getWindow();
        w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        w.getDecorView().setBackgroundColor(Color.BLACK);

        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true); // the pairing token lives in localStorage
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.addJavascriptInterface(new Shell(), "ColorPageShell");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !r.getUrl().toString().startsWith(address()); // stay on the companion
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) showWaiting();
            }
        });
        setContentView(web);
        immersive();
        showWaiting();
    }

    private String address() {
        return prefs.getString("address", DEFAULT_ADDRESS);
    }

    private void immersive() {
        WindowInsetsController c = getWindow().getInsetsController();
        if (c == null) return;
        c.hide(WindowInsets.Type.systemBars());
        c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) immersive();
    }

    /** The built-in waiting page; polls the companion's health route and opens the app when it answers. */
    private void showWaiting() {
        showingApp = false;
        String a = address().replace("&", "&amp;").replace("<", "&lt;").replace("\"", "&quot;");
        String html = "<!doctype html><meta name=viewport content='width=device-width,user-scalable=no'>"
            + "<style>html,body{margin:0;height:100%;background:#000;color:#fff;font:16px system-ui,sans-serif}"
            + "main{height:100%;display:grid;place-items:center}"
            + "section{width:460px;background:#171717;border-radius:16px;padding:36px 32px 32px;text-align:center}"
            + "h1{margin:0 0 10px;font-size:26px}p{color:#98989f;margin:0 0 18px;line-height:1.45}"
            + ".spin{width:28px;height:28px;margin:0 auto 18px;border-radius:50%;border:3px solid #2c2c2e;border-top-color:#0a84ff;animation:r 1s linear infinite}"
            + "@keyframes r{to{transform:rotate(1turn)}}"
            + "input{width:100%;box-sizing:border-box;height:44px;border-radius:10px;border:1px solid #38383a;background:#1c1c1e;color:#fff;padding:0 12px;font:inherit}"
            + "button{margin-top:10px;height:40px;padding:0 18px;border-radius:20px;border:0;background:#2c2c2e;color:#0a84ff;font:inherit;font-weight:500}</style>"
            + "<main><section><div class=spin></div><h1>Waiting for the PC</h1>"
            + "<p>On the PC, run <b style='color:#fff'>npm run companion</b>. Over USB or wireless debugging, "
            + "<b style='color:#fff'>npm run tablet</b> links this tablet to it.</p>"
            + "<input id=a value=\"" + a + "\" spellcheck=false autocapitalize=off>"
            + "<button onclick=\"ColorPageShell.setAddress(document.getElementById('a').value)\">Use this address</button>"
            + "</section></main>";
        web.loadDataWithBaseURL("about:blank", html, "text/html", "utf-8", null);
        poll();
    }

    private void poll() {
        if (showingApp || isFinishing()) return;
        final String a = address();
        new Thread(() -> {
            boolean ok = false;
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(a + "api/health").openConnection();
                c.setConnectTimeout(1500);
                c.setReadTimeout(1500);
                ok = c.getResponseCode() == 200;
                c.disconnect();
            } catch (Exception ignored) {
            }
            final boolean up = ok;
            main.post(() -> {
                if (showingApp) return;
                if (up) {
                    showingApp = true;
                    web.loadUrl(a);
                } else {
                    main.postDelayed(this::poll, 2000);
                }
            });
        }).start();
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            moveTaskToBack(true); // never leave the app by accident mid-grade
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onDestroy() {
        main.removeCallbacksAndMessages(null);
        web.destroy();
        super.onDestroy();
    }

    /** Only the built-in waiting page uses this. */
    final class Shell {
        @JavascriptInterface
        public void setAddress(String value) {
            main.post(() -> {
                if (showingApp) return; // the companion's page may not change where the app points
                String v = value == null ? "" : value.trim();
                if (!v.matches("^https?://[A-Za-z0-9.\\-\\[\\]:]+/?$")) return;
                if (!v.endsWith("/")) v += "/";
                prefs.edit().putString("address", v).apply();
                showWaiting();
            });
        }
    }
}
