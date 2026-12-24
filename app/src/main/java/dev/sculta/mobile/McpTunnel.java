package dev.sculta.mobile;

import android.util.Log;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

public final class McpTunnel {
    public interface Listener { void onState(String state, String permanentUrl, String detail); }
    public interface ToolDispatcher { JSONObject call(String name, JSONObject arguments) throws Exception; }

    private static final String TAG = "ScultaTunnel";
    private static final long IDLE_POLL_INTERVAL_MS = 10_000L;
    private static final long REGISTRATION_REFRESH_MS = 12L * 60L * 60L * 1000L;
    private static final int MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

    private final String relayBase;
    private final String connectCode;
    private final String bearerToken;
    private final String registrationToken;
    private final ToolDispatcher dispatcher;
    private final Listener listener;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private volatile String permanentUrl;

    public McpTunnel(String relayBase, String connectCode, String bearerToken, String registrationToken,
                     ToolDispatcher dispatcher, Listener listener) {
        this.relayBase = relayBase.replaceAll("/+$", "");
        this.connectCode = connectCode;
        this.bearerToken = bearerToken;
        this.registrationToken = registrationToken;
        this.dispatcher = dispatcher;
        this.listener = listener;
    }

    public void start() {
        if (!running.compareAndSet(false, true)) return;
        Thread worker = new Thread(this::supervise, "sculta-mcp-relay-poll");
        worker.setDaemon(true);
        worker.start();
    }

    public void stop() {
        running.set(false);
        unregister();
        notifyState("stopped", permanentUrl, "Sculta MCP relay connection stopped.");
    }

    public boolean isRunning() { return running.get(); }
    public String getPermanentUrl() { return permanentUrl; }

    private void supervise() {
        try {
            permanentUrl = relayBase + "/api/mcp";
            long lastRegistration = 0L;
            int consecutiveFailures = 0;
            boolean registered = false;
            while (running.get()) {
                try {
                    long now = System.currentTimeMillis();
                    if (!registered || now - lastRegistration >= REGISTRATION_REFRESH_MS) {
                        registerWithRelay();
                        registered = true;
                        lastRegistration = now;
                        notifyState("connected", permanentUrl,
                                "Connected to the permanent Vercel relay over outbound HTTPS. No public tunnel is needed.");
                    }
                    JSONObject job = pollNextJob();
                    if (!running.get()) break;
                    if (job != null) executeJob(job);
                    else sleep(IDLE_POLL_INTERVAL_MS);
                    consecutiveFailures = 0;
                } catch (Exception networkError) {
                    if (!running.get()) break;
                    registered = false;
                    consecutiveFailures++;
                    String reason = networkError.getMessage() == null ? "Network connection interrupted." : networkError.getMessage();
                    notifyState("reconnecting", permanentUrl,
                            "Relay connection interrupted. Reconnecting (" + consecutiveFailures + "/12): " + reason);
                    if (consecutiveFailures >= 12) throw networkError;
                    long backoff = Math.min(30_000L, 1_000L << Math.min(consecutiveFailures, 5));
                    sleep(backoff);
                }
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            if (running.get()) notifyState("error", permanentUrl, "Sculta relay polling was interrupted.");
        } catch (Exception error) {
            if (running.get()) {
                String message = error.getMessage() == null ? "Could not connect to the Sculta relay." : error.getMessage();
                notifyState("error", permanentUrl, message);
                Log.e(TAG, message, error);
            }
        } finally {
            running.set(false);
            unregister();
        }
    }

    private JSONObject pollNextJob() throws Exception {
        String query = "?key=" + URLEncoder.encode(connectCode, "UTF-8");
        HttpURLConnection connection = (HttpURLConnection) new URL(relayBase + "/api/device" + query).openConnection();
        try {
            connection.setRequestMethod("GET");
            connection.setConnectTimeout(15_000);
            connection.setReadTimeout(20_000);
            connection.setRequestProperty("Authorization", "Bearer " + bearerToken);
            int status = connection.getResponseCode();
            String response = readText(status >= 400 ? connection.getErrorStream() : connection.getInputStream());
            if (status < 200 || status >= 300) {
                JSONObject error = new JSONObject(response);
                throw new IllegalStateException(error.optString("error", "Relay polling failed with HTTP " + status + "."));
            }
            return new JSONObject(response).optJSONObject("job");
        } finally {
            connection.disconnect();
        }
    }

    private void executeJob(JSONObject job) {
        String id = job.optString("id", "");
        if (id.isEmpty()) return;
        try {
            String name = job.optString("name", "");
            JSONObject arguments = job.optJSONObject("arguments");
            if (arguments == null) arguments = new JSONObject();
            postResult(id, true, dispatcher.call(name, arguments), "", "");
        } catch (Exception error) {
            String message = error.getMessage() == null ? "Sculta tool execution failed." : error.getMessage();
            try { postResult(id, false, new JSONObject(), message, EditorMcpException.codeOf(error)); }
            catch (Exception postError) { Log.e(TAG, "Could not send MCP job failure to relay.", postError); }
        }
    }

    private void postResult(String id, boolean ok, JSONObject result, String error, String code) throws Exception {
        String query = "?key=" + URLEncoder.encode(connectCode, "UTF-8");
        HttpURLConnection connection = (HttpURLConnection) new URL(relayBase + "/api/device" + query).openConnection();
        try {
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(15_000);
            connection.setReadTimeout(20_000);
            connection.setDoOutput(true);
            connection.setRequestProperty("Authorization", "Bearer " + bearerToken);
            connection.setRequestProperty("Content-Type", "application/json");
            JSONObject body = new JSONObject().put("id", id).put("ok", ok)
                    .put("result", result == null ? new JSONObject() : result)
                    .put("error", error == null ? "" : error).put("code", code);
            try (OutputStream output = connection.getOutputStream()) {
                output.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            int status = connection.getResponseCode();
            String response = readText(status >= 400 ? connection.getErrorStream() : connection.getInputStream());
            if (status < 200 || status >= 300) {
                JSONObject payload = new JSONObject(response);
                throw new IllegalStateException(payload.optString("error", "Relay rejected the MCP result."));
            }
        } finally {
            connection.disconnect();
        }
    }

    private void registerWithRelay() throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(relayBase + "/api/register").openConnection();
        try {
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(10_000);
            connection.setReadTimeout(10_000);
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            JSONObject body = new JSONObject().put("key", connectCode).put("mode", "poll")
                    .put("token", bearerToken).put("registrationToken", registrationToken);
            try (OutputStream output = connection.getOutputStream()) {
                output.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            int status = connection.getResponseCode();
            String response = readText(status >= 400 ? connection.getErrorStream() : connection.getInputStream());
            if (status < 200 || status >= 300) {
                JSONObject error = new JSONObject(response);
                throw new IllegalStateException(error.optString("error", "Relay registration failed with HTTP " + status + "."));
            }
            if (!new JSONObject(response).optBoolean("ok")) throw new IllegalStateException("Relay refused this device registration.");
        } finally {
            connection.disconnect();
        }
    }

    private void unregister() {
        new Thread(() -> {
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(relayBase + "/api/register").openConnection();
                connection.setRequestMethod("DELETE");
                connection.setConnectTimeout(4_000);
                connection.setReadTimeout(4_000);
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                JSONObject body = new JSONObject().put("key", connectCode).put("registrationToken", registrationToken);
                try (OutputStream output = connection.getOutputStream()) {
                    output.write(body.toString().getBytes(StandardCharsets.UTF_8));
                }
                connection.getResponseCode();
            } catch (Exception error) {
                Log.w(TAG, "Could not unregister the Sculta device.", error);
            } finally {
                if (connection != null) connection.disconnect();
            }
        }, "sculta-mcp-unregister").start();
    }

    private static void sleep(long millis) throws InterruptedException { TimeUnit.MILLISECONDS.sleep(millis); }

    private static String readText(InputStream input) throws Exception {
        if (input == null) return "";
        try (InputStream source = input; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = source.read(buffer)) != -1) {
                if (output.size() + count > MAX_RESPONSE_BYTES) throw new IllegalStateException("Relay response exceeded the 8 MB limit.");
                output.write(buffer, 0, count);
            }
            return output.toString("UTF-8");
        }
    }

    private void notifyState(String state, String url, String detail) {
        if (listener != null) listener.onState(state, url, detail);
    }
}
