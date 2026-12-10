package dev.sculta.mobile;

import android.util.Log;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

public final class McpTunnel {
    public interface Listener { void onState(String state, String permanentUrl, String detail); }

    private static final String TAG = "ScultaTunnel";
    private static final int LOCAL_PORT = 44755;
    private static final long URL_START_TIMEOUT_MS = 60_000L;
    private static final long REREGISTER_MS = 30L * 60L * 1000L;
    private static final long HEALTH_PROBE_INTERVAL_MS = 45_000L;
    private static final int MAX_HEALTH_PROBE_FAILURES = 2;

    private final String relayBase;
    private final String connectCode;
    private final String bearerToken;
    private final String registrationToken;
    private final File cloudflaredBinary;
    private final File appFilesDir;
    private final Listener listener;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private final AtomicBoolean relayRegistered = new AtomicBoolean(false);

    private volatile Process cloudflaredProcess;
    private volatile String permanentUrl;
    private volatile String registeredTunnelUrl;
    private volatile String lastLogLine = "";

    public McpTunnel(String relayBase, String connectCode, String bearerToken, String registrationToken,
                     File cloudflaredBinary, File appFilesDir, Listener listener) {
        this.relayBase = relayBase.replaceAll("/+$", "");
        this.connectCode = connectCode;
        this.bearerToken = bearerToken;
        this.registrationToken = registrationToken;
        this.cloudflaredBinary = cloudflaredBinary;
        this.appFilesDir = appFilesDir;
        this.listener = listener;
    }

    public void start() {
        if (!running.compareAndSet(false, true)) return;
        Thread supervisor = new Thread(this::supervise, "sculta-cloudflare-tunnel");
        supervisor.setDaemon(true);
        supervisor.start();
    }

    public void stop() {
        running.set(false);
        terminateCloudflared();
        unregister();
        notifyState("stopped", permanentUrl, "MCP tunnel stopped.");
    }

    public boolean isRunning() { return running.get(); }
    public String getPermanentUrl() { return permanentUrl; }

    private void supervise() {
        try {
            if (!cloudflaredBinary.isFile()) {
                throw new IllegalStateException(
                        "Cloudflare Tunnel binary is missing for this device. Install the ARM64 Sculta APK build."
                );
            }
            cloudflaredBinary.setExecutable(true, false);

            File resolverFile = new File(appFilesDir, "sculta-resolv.conf");
            try (FileOutputStream output = new FileOutputStream(resolverFile)) {
                output.write("nameserver 1.1.1.1\nnameserver 8.8.8.8\n".getBytes(StandardCharsets.US_ASCII));
            }

            notifyState("connecting", "", "Starting Cloudflare Quick Tunnel…");
            ProcessBuilder builder = new ProcessBuilder(
                    cloudflaredBinary.getAbsolutePath(),
                    "tunnel", "--no-autoupdate", "--edge-ip-version", "4",
                    "--protocol", "http2", "--loglevel", "info",
                    "--url", "http://127.0.0.1:" + LOCAL_PORT
            );
            builder.redirectInput(resolverFile);
            builder.redirectErrorStream(true);
            builder.environment().put("GODEBUG", "netdns=go");

            Process process = builder.start();
            cloudflaredProcess = process;
            CountDownLatch urlReady = new CountDownLatch(1);
            AtomicReference<String> publicUrl = new AtomicReference<>();
            Thread outputReader = new Thread(
                    () -> readCloudflaredOutput(process, publicUrl, urlReady),
                    "sculta-cloudflare-output"
            );
            outputReader.setDaemon(true);
            outputReader.start();

            long deadline = System.currentTimeMillis() + URL_START_TIMEOUT_MS;
            while (running.get() && process.isAlive()
                    && System.currentTimeMillis() < deadline
                    && !urlReady.await(400, TimeUnit.MILLISECONDS)) {
                // Wait for cloudflared to print the assigned trycloudflare.com hostname.
            }
            if (!running.get()) return;

            String tunnelHost = publicUrl.get();
            if (tunnelHost == null) {
                String exit = process.isAlive() ? "still running" : "exit code " + process.exitValue();
                throw new IllegalStateException(
                        "Cloudflare did not provide a Quick Tunnel URL (" + exit + "). " + usefulLastLog()
                );
            }

            registeredTunnelUrl = tunnelHost + "/mcp";
            notifyState("connecting", "", "Cloudflare tunnel created. Registering this phone with Vercel…");
            permanentUrl = registerWithRelay(registeredTunnelUrl);
            relayRegistered.set(true);
            notifyState("connected", permanentUrl,
                    "Cloudflare tunnel connected and registered with your Vercel relay.");

            long lastRegistration = System.currentTimeMillis();
            long lastHealthProbe = lastRegistration;
            int healthProbeFailures = 0;
            while (running.get()) {
                if (process.waitFor(1, TimeUnit.SECONDS)) break;
                long now = System.currentTimeMillis();

                if (now - lastHealthProbe >= HEALTH_PROBE_INTERVAL_MS) {
                    lastHealthProbe = now;
                    if (probeTunnelHealth()) {
                        healthProbeFailures = 0;
                    } else if (++healthProbeFailures >= MAX_HEALTH_PROBE_FAILURES) {
                        throw new IllegalStateException(
                                "Cloudflare tunnel health checks failed twice. " + usefulLastLog()
                        );
                    }
                }

                if (now - lastRegistration >= REREGISTER_MS) {
                    permanentUrl = registerWithRelay(registeredTunnelUrl);
                    lastRegistration = now;
                    notifyState("connected", permanentUrl, "Cloudflare tunnel registration refreshed.");
                }
            }

            if (running.get()) {
                throw new IllegalStateException(
                        "Cloudflare Tunnel stopped unexpectedly (exit code " + process.exitValue() + "). "
                                + usefulLastLog()
                );
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            if (running.get()) notifyState("error", permanentUrl, "Cloudflare tunnel startup was interrupted.");
        } catch (Exception error) {
            if (running.get()) {
                String detail = error.getMessage() == null ? "Cloudflare tunnel failed." : error.getMessage();
                notifyState("error", permanentUrl, detail);
            }
        } finally {
            running.set(false);
            terminateCloudflared();
            unregister();
        }
    }

    private void readCloudflaredOutput(Process process, AtomicReference<String> publicUrl, CountDownLatch urlReady) {
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                lastLogLine = line.trim();
                Log.d(TAG, line);
                String found = CloudflareTunnelUrlParser.extract(lastLogLine);
                if (found != null && publicUrl.compareAndSet(null, found)) urlReady.countDown();
            }
        } catch (Exception error) {
            Log.w(TAG, "Could not read cloudflared output.", error);
        }
    }

    private String usefulLastLog() {
        String line = lastLogLine;
        return line == null || line.isEmpty()
                ? "No diagnostic output was returned by cloudflared."
                : "Last cloudflared message: " + line;
    }

    private boolean probeTunnelHealth() {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(registeredTunnelUrl).openConnection();
            connection.setRequestMethod("GET");
            connection.setConnectTimeout(8_000);
            connection.setReadTimeout(8_000);
            connection.setRequestProperty("bypass-tunnel-reminder", "true");
            int status = connection.getResponseCode();
            return status != 502 && status != 503 && status != 504;
        } catch (Exception error) {
            return false;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private String registerWithRelay(String tunnelUrl) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(relayBase + "/api/register").openConnection();
        try {
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(10_000);
            connection.setReadTimeout(10_000);
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            JSONObject body = new JSONObject()
                    .put("key", connectCode)
                    .put("tunnelUrl", tunnelUrl)
                    .put("token", bearerToken)
                    .put("registrationToken", registrationToken);
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream output = connection.getOutputStream()) { output.write(bytes); }

            int status = connection.getResponseCode();
            String responseBody = readText(
                    status >= 400 ? connection.getErrorStream() : connection.getInputStream(), 32 * 1024
            );
            if (status < 200 || status >= 300) {
                JSONObject error = new JSONObject(responseBody);
                throw new IllegalStateException(
                        error.optString("error", "Relay registration failed with HTTP " + status + ".")
                );
            }
            JSONObject response = new JSONObject(responseBody);
            if (!response.optBoolean("ok")) {
                throw new IllegalStateException("Relay refused the tunnel registration.");
            }
            String returnedUrl = response.optString("permanentMcpUrl");
            if (returnedUrl.isEmpty()) {
                throw new IllegalStateException("Relay did not return a permanent MCP URL.");
            }
            return relayBase + "/api/mcp";
        } finally {
            connection.disconnect();
        }
    }

    private void unregister() {
        if (!relayRegistered.getAndSet(false)) return;
        new Thread(() -> {
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(relayBase + "/api/register").openConnection();
                connection.setRequestMethod("DELETE");
                connection.setConnectTimeout(4_000);
                connection.setReadTimeout(4_000);
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                byte[] body = new JSONObject()
                        .put("key", connectCode)
                        .put("registrationToken", registrationToken)
                        .toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream output = connection.getOutputStream()) { output.write(body); }
                connection.getResponseCode();
            } catch (Exception error) {
                Log.w(TAG, "Could not unregister relay mapping during shutdown.", error);
            } finally {
                if (connection != null) connection.disconnect();
            }
        }, "sculta-mcp-unregister").start();
    }

    private void terminateCloudflared() {
        Process process = cloudflaredProcess;
        cloudflaredProcess = null;
        if (process == null) return;
        try {
            process.destroy();
            if (!process.waitFor(2, TimeUnit.SECONDS)) process.destroyForcibly();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            process.destroyForcibly();
        } catch (Exception error) {
            Log.w(TAG, "Could not stop cloudflared cleanly.", error);
            process.destroyForcibly();
        }
    }

    private void notifyState(String state, String url, String detail) {
        if (listener != null) listener.onState(state, url, detail);
    }

    private static String readText(InputStream input, int maxBytes) throws Exception {
        if (input == null) return "";
        try (InputStream source = input; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int count;
            while ((count = source.read(buffer)) != -1) {
                if (output.size() + count > maxBytes) {
                    throw new IllegalStateException("Response exceeded the size limit.");
                }
                output.write(buffer, 0, count);
            }
            return output.toString("UTF-8");
        }
    }
}
