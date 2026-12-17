package app.nock.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.os.Build;
import android.webkit.JavascriptInterface;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

public class NockBridge {
    private final MainActivity activity;
    private final String origin;
    volatile String pendingVersion = "";

    NockBridge(MainActivity activity, String origin) {
        this.activity = activity;
        this.origin = origin == null ? "" : origin;
    }

    @JavascriptInterface
    public String mesh(String path, String method, String body) {
        if (origin.length() == 0 || path == null || !path.startsWith("/api/") || path.contains("..")) return "503\n{}";
        String verb = method == null ? "GET" : method.toUpperCase();
        if (!"GET".equals(verb) && !"POST".equals(verb)) return "405\n{}";
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(origin + path).openConnection();
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(12000);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestMethod(verb);
            if ("POST".equals(verb)) {
                byte[] bytes = (body == null ? "" : body).getBytes(StandardCharsets.UTF_8);
                conn.setDoOutput(true);
                conn.setRequestProperty("content-type", "application/json");
                conn.getOutputStream().write(bytes);
            }
            int status = conn.getResponseCode();
            InputStream in = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            return status + "\n" + read(in);
        } catch (Exception error) {
            return "503\n{}";
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    @JavascriptInterface
    public String updateStatus() {
        return pendingVersion == null ? "" : pendingVersion;
    }

    @JavascriptInterface
    public void updateNow() {
        new Thread(new Runnable() {
            @Override
            public void run() {
                if (installShell()) activity.reloadHome();
            }
        }).start();
    }

    void refresh() {
        JSONObject remote = fetchJson("/nock-shell/version.json");
        if (remote == null) return;
        int build = remote.optInt("build", 0);
        String version = remote.optString("version", "");
        if (build <= 0 || version.length() == 0) return;
        if (build <= localBuild()) {
            pendingVersion = "";
            return;
        }
        pendingVersion = version;
        int notified = activity.getSharedPreferences("nock", 0).getInt("notified-build", 0);
        if (notified == build) return;
        activity.getSharedPreferences("nock", 0).edit().putInt("notified-build", build).apply();
        activity.showUpdateNotification(version);
    }

    private boolean installShell() {
        JSONObject remote = fetchJson("/nock-shell/version.json");
        if (remote == null) return false;
        int build = remote.optInt("build", 0);
        String version = remote.optString("version", "");
        JSONArray files = remote.optJSONArray("files");
        if (build <= localBuild() || files == null) return false;
        File next = new File(activity.getFilesDir(), "www-next");
        deleteTree(next);
        if (!next.mkdirs()) return false;
        try {
            for (int i = 0; i < files.length(); i += 1) {
                String name = files.getString(i);
                if (!safeName(name)) return false;
                byte[] bytes = fetchBytes("/nock-shell/" + name);
                if (bytes == null) return false;
                File dest = new File(next, name);
                File parent = dest.getParentFile();
                if (parent != null && !parent.mkdirs() && !parent.isDirectory()) return false;
                FileOutputStream out = new FileOutputStream(dest);
                out.write(bytes);
                out.close();
            }
        } catch (Exception error) {
            deleteTree(next);
            return false;
        }
        File current = new File(activity.getFilesDir(), "www");
        File old = new File(activity.getFilesDir(), "www-old");
        deleteTree(old);
        if (current.exists() && !current.renameTo(old)) return false;
        if (!next.renameTo(current)) return false;
        deleteTree(old);
        activity.getSharedPreferences("nock", 0).edit().putInt("shell-build", build).putString("shell-version", version).apply();
        pendingVersion = "";
        return true;
    }

    void preferBundledShell() {
        int bundled = bundledBuild();
        int saved = activity.getSharedPreferences("nock", 0).getInt("shell-build", 0);
        if (bundled > saved) {
            deleteTree(new File(activity.getFilesDir(), "www"));
            activity.getSharedPreferences("nock", 0).edit().putInt("shell-build", bundled).putString("shell-version", "2.1.3").apply();
        }
    }

    private int bundledBuild() {
        try {
            InputStream in = activity.getAssets().open("www/shell-build.txt");
            String text = read(in).trim();
            return Integer.parseInt(text);
        } catch (Exception error) {
            return 0;
        }
    }

    private int localBuild() {
        return Math.max(activity.getSharedPreferences("nock", 0).getInt("shell-build", 0), bundledBuild());
    }

    private JSONObject fetchJson(String path) {
        try {
            return new JSONObject(fetchText(path));
        } catch (Exception error) {
            return null;
        }
    }

    private String fetchText(String path) {
        byte[] bytes = fetchBytes(path);
        return bytes == null ? "" : new String(bytes, StandardCharsets.UTF_8);
    }

    private byte[] fetchBytes(String path) {
        if (origin.length() == 0 || path.contains("..")) return null;
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(origin + path).openConnection();
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(20000);
            conn.setInstanceFollowRedirects(false);
            if (conn.getResponseCode() != 200) return null;
            byte[] bytes = readBytes(conn.getInputStream());
            if (bytes.length > 2_000_000) return null;
            return bytes;
        } catch (Exception error) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static boolean safeName(String name) {
        return name != null && name.matches("[A-Za-z0-9._/-]+") && !name.startsWith("/") && !name.contains("..");
    }

    private static String read(InputStream in) throws Exception {
        if (in == null) return "";
        return new String(readBytes(in), StandardCharsets.UTF_8);
    }

    private static byte[] readBytes(InputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
        in.close();
        return out.toByteArray();
    }

    private static void deleteTree(File file) {
        if (file == null || !file.exists()) return;
        File[] kids = file.listFiles();
        if (kids != null) {
            for (File kid : kids) deleteTree(kid);
        }
        file.delete();
    }

    static Notification buildNotice(MainActivity activity, String version) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel("nock-updates", "Nock updates", NotificationManager.IMPORTANCE_DEFAULT);
            NotificationManager manager = activity.getSystemService(NotificationManager.class);
            if (manager != null) manager.createNotificationChannel(channel);
        }
        Intent intent = new Intent(activity, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pending = PendingIntent.getActivity(activity, 1, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(activity, "nock-updates")
            : new Notification.Builder(activity);
        return builder
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle("Nock update")
            .setContentText("Version " + version + " is ready")
            .setAutoCancel(true)
            .setContentIntent(pending)
            .build();
    }
}
