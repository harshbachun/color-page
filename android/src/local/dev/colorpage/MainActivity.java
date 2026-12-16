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

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;

/**
 * Color Page: a full-screen WebView on the PC companion (same idea as CodeDeck's Android shell).
 * The companion serves the app. It is reached by whichever route answers, tried in this order:
 *   1. 127.0.0.1:47620 through `adb reverse tcp:47620 tcp:47620` (USB or wireless debugging,
 *      scripts/connect-tablet.ps1);
 *   2. an address typed on the waiting page;
 *   3. the PC's Wi-Fi addresses, which the companion reports on /api/health and this shell remembers.
 * While no route answers, a built-in page waits and retries. When the app loses the PC it calls
 * ColorPageShell.lost() and the waiting page looks for a route again. The pairing token is kept here,
 * not in the page's localStorage, so one pairing works on every route.
 */
public class MainActivity extends Activity {
    static final String DEFAULT_ADDRESS = "http://127.0.0.1:47620/";
    private WebView web;
    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean showingApp = false;
    private String current = DEFAULT_ADDRESS; // the route the app was opened on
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
                return !r.getUrl().toString().startsWith(current); // stay on the companion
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

    /** The typed address, if any (the waiting page's field). */
    private String address() {
        return prefs.getString("address", DEFAULT_ADDRESS);
    }

    /** Every route to try, adb first. */
    private List<String> candidates() {
        List<String> out = new ArrayList<>();
        out.add(DEFAULT_ADDRESS);
        String typed = address();
        if (!out.contains(typed)) out.add(typed);
        for (String a : prefs.getString("lan", "").split(",")) {
            if (!a.isEmpty() && !out.contains(a)) out.add(a);
        }
        return out;
    }

    /** Remembers the Wi-Fi addresses a companion reported, so it can be found without adb later. */
    private void learn(String body) {
        try {
            JSONObject j = new JSONObject(body);
            int port = j.optInt("port", 47620);
            JSONArray lan = j.optJSONArray("lan");
            if (lan == null || port <= 0 || port > 65535) return;
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < lan.length() && i < 8; i++) {
                String ip = lan.optString(i, "");
                if (!ip.matches("^\\d{1,3}(\\.\\d{1,3}){3}$")) continue;
                if (sb.length() > 0) sb.append(',');
                sb.append("http://").append(ip).append(':').append(port).append('/');
            }
            if (sb.length() > 0) prefs.edit().putString("lan", sb.toString()).apply();
        } catch (Exception ignored) {
        }
    }

    /** The companion's health answer at this address, or null. */
    private static String health(String a) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(a + "api/health").openConnection();
            c.setConnectTimeout(1200);
            c.setReadTimeout(1500);
            if (c.getResponseCode() != 200) { c.disconnect(); return null; }
            InputStream in = c.getInputStream();
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] b = new byte[4096];
            for (int n; (n = in.read(b)) > 0 && buf.size() < 16384; ) buf.write(b, 0, n);
            c.disconnect();
            String body = buf.toString("UTF-8");
            return body.contains("\"color-page\"") ? body : null;
        } catch (Exception e) {
            return null;
        }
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
            + "<p>On the PC, run <b style='color:#fff'>npm run companion</b>. Then plug this tablet in by USB "
            + "(or use wireless debugging) and run <b style='color:#fff'>npm run tablet</b>, or put it on the "
            + "same Wi-Fi as the PC. Whichever works is used.</p>"
            + "<input id=a value=\"" + a + "\" spellcheck=false autocapitalize=off>"
            + "<button onclick=\"ColorPageShell.setAddress(document.getElementById('a').value)\">Use this address</button>"
            + "</section></main>";
        web.loadDataWithBaseURL("about:blank", html, "text/html", "utf-8", null);
        poll();
    }

    private void poll() {
        if (showingApp || isFinishing()) return;
        final List<String> routes = candidates();
        new Thread(() -> {
            String found = null;
            for (String a : routes) {
                String body = health(a);
                if (body != null) { learn(body); found = a; break; }
            }
            final String up = found;
            main.post(() -> {
                if (showingApp) return;
                if (up != null) {
                    open(up);
                } else {
                    main.postDelayed(this::poll, 1500);
                }
            });
        }).start();
    }

    private void open(String route) {
        showingApp = true;
        current = route;
        web.loadUrl(route);
        main.removeCallbacks(usbCheck);
        if (!DEFAULT_ADDRESS.equals(route)) main.postDelayed(usbCheck, USB_CHECK_MS);
    }

    static final int USB_CHECK_MS = 4000;

    /** On Wi-Fi, move to USB (adb) once it answers: faster frames, and it keeps working if Wi-Fi drops.
     *  The app is reloaded on the new route only when it says no work would be lost. */
    private final Runnable usbCheck = new Runnable() {
        @Override
        public void run() {
            if (!showingApp || isFinishing() || DEFAULT_ADDRESS.equals(current)) return;
            new Thread(() -> {
                final String body = health(DEFAULT_ADDRESS);
                main.post(() -> {
                    if (!showingApp || DEFAULT_ADDRESS.equals(current)) return;
                    if (body == null) { main.postDelayed(usbCheck, USB_CHECK_MS); return; }
                    web.evaluateJavascript("typeof colorPageCanMove==='function'&&colorPageCanMove()", (v) -> {
                        if (showingApp && !DEFAULT_ADDRESS.equals(current) && "true".equals(v)) {
                            learn(body);
                            open(DEFAULT_ADDRESS);
                        } else {
                            main.postDelayed(usbCheck, USB_CHECK_MS);
                        }
                    });
                });
            }).start();
        }
    };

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

    /** The built-in waiting page and the app use this; the WebView only ever shows the companion's pages. */
    final class Shell {
        @JavascriptInterface
        public String getToken() {
            return prefs.getString("token", "");
        }

        @JavascriptInterface
        public void setToken(String value) {
            String v = value == null ? "" : value.trim();
            if (v.length() > 256) return;
            prefs.edit().putString("token", v).apply();
        }

        /** The app lost the PC on this route: look for a route that answers. */
        @JavascriptInterface
        public void lost() {
            main.post(() -> {
                if (showingApp) showWaiting();
            });
        }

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
