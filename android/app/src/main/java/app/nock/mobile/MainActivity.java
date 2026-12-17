package app.nock.mobile;

import android.Manifest;
import android.app.NotificationManager;
import java.io.File;
import java.io.FileInputStream;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.webkit.ValueCallback;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.CookieManager;
import android.webkit.WebViewClient;
import android.text.TextUtils;
import android.webkit.WebResourceError;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;

public class MainActivity extends Activity {
    private WebView webView;
    private boolean showedFailure = false;
    private String origin = "";
    private NockBridge bridge;
    private ValueCallback<Uri[]> fileCallback;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        ArrayList<String> need = new ArrayList<String>();
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            need.add(Manifest.permission.RECORD_AUDIO);
        }
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            need.add(Manifest.permission.CAMERA);
        }
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            need.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (!need.isEmpty()) requestPermissions(need.toArray(new String[need.size()]), 1);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#121412"));
        webView.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override
            public WindowInsets onApplyWindowInsets(View view, WindowInsets insets) {
                int left;
                int top;
                int right;
                int bottom;
                if (Build.VERSION.SDK_INT >= 30) {
                    android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars());
                    left = bars.left;
                    top = bars.top;
                    right = bars.right;
                    bottom = bars.bottom;
                } else {
                    left = insets.getSystemWindowInsetLeft();
                    top = insets.getSystemWindowInsetTop();
                    right = insets.getSystemWindowInsetRight();
                    bottom = insets.getSystemWindowInsetBottom();
                }
                view.setPadding(left, top, right, bottom);
                if (Build.VERSION.SDK_INT >= 30) return WindowInsets.CONSUMED;
                return insets.consumeSystemWindowInsets();
            }
        });
        setContentView(webView);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        String agent = WebSettings.getDefaultUserAgent(this).replace("; wv", "");
        settings.setUserAgentString(agent + " NockAndroid/2.1.4");
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, true);
        origin = bakedOrigin();
        bridge = new NockBridge(this, origin);
        bridge.preferBundledShell();
        webView.addJavascriptInterface(bridge, "NockBridge");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request == null ? null : request.getUrl();
                return uri != null && !"nock.local".equals(uri.getHost());
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                view.evaluateJavascript(
                    "(function(){return (document.body&&document.body.innerText||'').indexOf('Session terminated')>=0;})()",
                    new android.webkit.ValueCallback<String>() {
                        @Override
                        public void onReceiveValue(String value) {
                            if (value != null && value.contains("true")) view.loadUrl("https://nock.local/");
                        }
                    });
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request == null || !request.isForMainFrame() || showedFailure) return;
                Uri uri = request.getUrl();
                if (uri != null && "nock.local".equals(uri.getHost())) return;
                showedFailure = true;
                view.loadUrl("https://nock.local/");
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request == null ? null : request.getUrl();
                if (uri == null || !"nock.local".equals(uri.getHost())) return null;
                String path = uri.getPath() == null ? "/" : uri.getPath();
                if (path.startsWith("/api/")) {
                    String query = uri.getQuery();
                    String raw = bridge.mesh(path + (query == null ? "" : "?" + query), request.getMethod(), "");
                    int split = raw.indexOf('\n');
                    int status = 503;
                    String text = "{}";
                    try {
                        status = Integer.parseInt(split >= 0 ? raw.substring(0, split) : raw);
                        text = split >= 0 ? raw.substring(split + 1) : "";
                    } catch (NumberFormatException ignored) {
                        status = 503;
                    }
                    HashMap<String, String> headers = new HashMap<String, String>();
                    headers.put("Access-Control-Allow-Origin", "https://nock.local");
                    return new WebResourceResponse(
                        "application/json",
                        "utf-8",
                        status,
                        status == 200 ? "OK" : "error",
                        headers,
                        new java.io.ByteArrayInputStream(text.getBytes(StandardCharsets.UTF_8))
                    );
                }
                if (path.equals("/")) path = "/index.html";
                if (path.contains("..")) return null;
                String asset = "www" + path;
                try {
                    InputStream in = openWeb(asset);
                    HashMap<String, String> headers = new HashMap<String, String>();
                    headers.put("Access-Control-Allow-Origin", "https://nock.local");
                    return new WebResourceResponse(mime(path), "utf-8", 200, "OK", headers, in);
                } catch (IOException error) {
                    return null;
                }
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        request.grant(request.getResources());
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                try {
                    startActivityForResult(params.createIntent(), 41);
                } catch (Exception error) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });
        webView.loadUrl("https://nock.local/");
        new Thread(new Runnable() {
            @Override
            public void run() {
                bridge.refresh();
            }
        }).start();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == 41) {
            if (fileCallback != null) {
                fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
                fileCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    private boolean allowed(Uri uri) {
        if (uri == null) return false;
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase();
        if ("nock.local".equals(host) || host.endsWith("grok-sandbox.com")) return true;
        String path = uri.getPath() == null ? "" : uri.getPath().toLowerCase();
        if ((host.equals("grok.com") || host.endsWith(".grok.com")) && path.contains("preview-auth")) return true;
        if (origin.length() == 0) return false;
        String originHost = Uri.parse(origin).getHost();
        return originHost != null && originHost.equalsIgnoreCase(host);
    }

    void reloadHome() {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (webView != null) webView.loadUrl("https://nock.local/");
            }
        });
    }

    void showUpdateNotification(String version) {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (manager != null) manager.notify(7, NockBridge.buildNotice(this, version));
    }

    private InputStream openWeb(String asset) throws IOException {
        File local = new File(getFilesDir(), asset);
        if (local.isFile()) return new FileInputStream(local);
        return getAssets().open(asset);
    }

    private boolean isSignIn(Uri uri) {
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase();
        String url = uri.toString().toLowerCase();
        if (host.equals("grok.com") || host.endsWith(".grok.com")) return true;
        if (host.equals("x.com") || host.endsWith(".x.com") || host.endsWith("twitter.com")) return true;
        if (host.contains("google") && url.contains("accounts")) return true;
        return url.contains("preview-auth") || url.contains("signin") || url.contains("sign-in");
    }

    private String mime(String path) {
        if (path.endsWith(".js")) return "text/javascript";
        if (path.endsWith(".css")) return "text/css";
        if (path.endsWith(".svg")) return "image/svg+xml";
        if (path.endsWith(".json")) return "application/json";
        if (path.endsWith(".png")) return "image/png";
        if (path.endsWith(".woff2")) return "font/woff2";
        return "text/html";
    }

    private String bakedOrigin() {
        try {
            InputStream in = getAssets().open("www/index.html");
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
            in.close();
            String html = out.toString(StandardCharsets.UTF_8.name());
            String mark = "const BAKED = \"";
            int start = html.indexOf(mark);
            if (start < 0) return "";
            start += mark.length();
            int end = html.indexOf('"', start);
            if (end < 0) return "";
            String value = html.substring(start, end);
            if (value.startsWith("https://") || value.startsWith("http://")) return value;
        } catch (IOException error) {
            return "";
        }
        return "";
    }

    private void showGate(String message) {
        try {
            InputStream in = getAssets().open("www/index.html");
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
            in.close();
            String html = out.toString(StandardCharsets.UTF_8.name());
            if (message != null && message.length() > 0) {
                html = html.replace("location.replace(origin + \"/\");", "");
                html = html.replace(">Opening…</p>", ">" + TextUtils.htmlEncode(message) + "</p>");
            }
            webView.loadDataWithBaseURL("https://nock.local/", html, "text/html", "utf-8", "https://nock.local/");
        } catch (IOException error) {
            webView.loadData("<p>Nock could not open.</p>", "text/html", "utf-8");
        }
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        webView.evaluateJavascript(
                "(function(){return window.nockBack?window.nockBack():'exit';})()",
                new android.webkit.ValueCallback<String>() {
                    @Override
                    public void onReceiveValue(String value) {
                        if (value != null && value.contains("exit")) finish();
                    }
                });
    }
}
