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
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Color Page: a full-screen WebView on the PC companion (same idea as CodeDeck's Android shell).
 * The companion serves the app. It is reached by whichever route answers, tried in this order:
 *   1. 127.0.0.1:47620 through `adb reverse tcp:47620 tcp:47620` (USB or wireless debugging,
 *      scripts/connect-tablet.ps1);
 *   2. an address typed on the waiting page;
 *   3. a companion that answers a UDP broadcast on the Wi-Fi (Wi-Fi discovery: nothing to type, and a PC
 *      whose address changed is found again);
 *   4. the PC's Wi-Fi addresses, which the companion reports on /api/health and this shell remembers.
 * All routes are tried at once. While none answers, a built-in page waits and retries. When the app
 * loses the PC it calls ColorPageShell.lost(): the app stays on screen (and keeps retrying) while this
 * looks for a route in the background; the same route answering again just nudges the app, another
 * route answering moves the app there. The pairing token and the app's unpushed work are kept here,
 * not in the page's localStorage (which is per address), so they survive moving between routes.
 */
public class MainActivity extends Activity {
    static final String DEFAULT_ADDRESS = "http://127.0.0.1:47620/";
    private WebView web;
    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean showingApp = false;
    private boolean searching = false; // the app lost the PC; looking for a route behind it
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

    /** Every route to try, in order of preference: adb, typed, found on the Wi-Fi now, remembered. */
    private List<String> candidates(List<String> discovered) {
        List<String> out = new ArrayList<>();
        out.add(DEFAULT_ADDRESS);
        String typed = address();
        if (!out.contains(typed)) out.add(typed);
        for (String a : discovered) if (!out.contains(a)) out.add(a);
        for (String a : prefs.getString("lan", "").split(",")) {
            if (!a.isEmpty() && !out.contains(a)) out.add(a);
        }
        return out;
    }

    static final int DISCOVERY_PORT = 47620;
    static final String DISCOVERY_PROBE = "color-page?";

    /** Asks the Wi-Fi who runs a companion: a UDP broadcast, answered by each companion with its health
     *  JSON. Returns the addresses the answers came from. Runs on a worker thread; ~0.7 s. */
    private List<String> discover() {
        List<String> found = new ArrayList<>();
        try (DatagramSocket sock = new DatagramSocket()) {
            sock.setBroadcast(true);
            sock.setSoTimeout(250);
            byte[] probe = DISCOVERY_PROBE.getBytes(StandardCharsets.UTF_8);
            List<InetAddress> targets = new ArrayList<>();
            targets.add(InetAddress.getByName("255.255.255.255"));
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    if (ia.getBroadcast() != null && !targets.contains(ia.getBroadcast())) targets.add(ia.getBroadcast());
                }
            }
            for (InetAddress t : targets) {
                try { sock.send(new DatagramPacket(probe, probe.length, t, DISCOVERY_PORT)); } catch (Exception ignored) { }
            }
            long until = System.currentTimeMillis() + 700;
            byte[] buf = new byte[8192];
            while (System.currentTimeMillis() < until) {
                DatagramPacket p = new DatagramPacket(buf, buf.length);
                try { sock.receive(p); } catch (SocketTimeoutException e) { continue; }
                String body = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8);
                if (!body.contains("\"color-page\"")) continue;
                int port = new JSONObject(body).optInt("port", DISCOVERY_PORT);
                String a = "http://" + p.getAddress().getHostAddress() + ":" + port + "/";
                if (port > 0 && port <= 65535 && !found.contains(a)) found.add(a);
            }
        } catch (Exception ignored) {
        }
        return found;
    }

    /** Probes every route at once; returns the first (in preference order) that answered, with its
     *  health JSON, or null. Runs on a worker thread; at most ~2 s. */
    private String[] firstAnswering(List<String> routes) {
        final String[] bodies = new String[routes.size()];
        List<Thread> threads = new ArrayList<>();
        for (int i = 0; i < routes.size(); i++) {
            final int k = i;
            Thread t = new Thread(() -> bodies[k] = health(routes.get(k)));
            t.start();
            threads.add(t);
        }
        long until = System.currentTimeMillis() + 2000;
        for (Thread t : threads) {
            try { t.join(Math.max(1, until - System.currentTimeMillis())); } catch (InterruptedException ignored) { }
        }
        for (int i = 0; i < routes.size(); i++) {
            if (bodies[i] != null) return new String[] { routes.get(i), bodies[i] };
        }
        return null;
    }

    /** One round of looking: the routes we know, plus what answers on the Wi-Fi. */
    private String[] look() {
        String[] hit = firstAnswering(candidates(Collections.emptyList()));
        if (hit != null && DEFAULT_ADDRESS.equals(hit[0])) return hit; // adb: no need to ask the Wi-Fi
        List<String> found = discover();
        if (found.isEmpty()) return hit;
        String[] wifi = firstAnswering(candidates(found));
        return wifi != null ? wifi : hit;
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
    protected void onResume() {
        super.onResume();
        // Back from sleep or another app: the socket may have died meanwhile; let the app check now.
        if (showingApp) web.evaluateJavascript("typeof colorPageReconnect==='function'&&colorPageReconnect()", null);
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
            + "(or use wireless debugging), or put it on the same Wi-Fi as the PC: it is found by itself. "
            + "Whichever works is used. If the Wi-Fi blocks devices from seeing each other, type the "
            + "address the companion prints.</p>"
            + "<input id=a value=\"" + a + "\" spellcheck=false autocapitalize=off>"
            + "<button onclick=\"ColorPageShell.setAddress(document.getElementById('a').value)\">Use this address</button>"
            + "</section></main>";
        web.loadDataWithBaseURL("about:blank", html, "text/html", "utf-8", null);
        poll();
    }

    private void poll() {
        if (showingApp || isFinishing()) return;
        new Thread(() -> {
            final String[] hit = look();
            if (hit != null) learn(hit[1]);
            main.post(() -> {
                if (showingApp) return;
                if (hit != null) {
                    open(hit[0]);
                } else {
                    main.postDelayed(this::poll, 1500);
                }
            });
        }).start();
    }

    /** The app lost the PC and keeps retrying its route; meanwhile look for any route that answers. */
    private void search() {
        if (!showingApp || !searching || isFinishing()) return;
        new Thread(() -> {
            final String[] hit = look();
            main.post(() -> {
                if (!showingApp || !searching) return;
                if (hit == null) { main.postDelayed(this::search, 1500); return; }
                learn(hit[1]);
                if (hit[0].equals(current)) {
                    // Same route is back: the app reconnects on its own; make it try now.
                    web.evaluateJavascript("typeof colorPageReconnect==='function'&&colorPageReconnect()", null);
                    main.postDelayed(this::search, 3000);
                    return;
                }
                // Another route answers (USB plugged in, or the PC's Wi-Fi address changed): move there
                // once the app says nothing is under way. Unpushed grades are saved by the app first.
                web.evaluateJavascript("typeof colorPageCanMove==='function'&&colorPageCanMove()", (v) -> {
                    if (!showingApp || !searching) return;
                    if ("true".equals(v)) { searching = false; open(hit[0]); }
                    else main.postDelayed(this::search, 1500);
                });
            });
        }).start();
    }

    private void open(String route) {
        showingApp = true;
        searching = false;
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

        /** The app lost the PC on this route: look for a route that answers, behind the app. */
        @JavascriptInterface
        public void lost() {
            main.post(() -> {
                if (!showingApp || searching) return;
                searching = true;
                search();
            });
        }

        /** The app is connected again: stop looking. */
        @JavascriptInterface
        public void found() {
            main.post(() -> searching = false);
        }

        /** The app's unpushed grades (JSON), kept here so they survive a reload on another route. */
        @JavascriptInterface
        public String getWork() {
            return prefs.getString("work", "");
        }

        @JavascriptInterface
        public void setWork(String value) {
            if (value == null || value.length() > 512 * 1024) return;
            prefs.edit().putString("work", value).apply();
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
