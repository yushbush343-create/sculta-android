package dev.sculta.mobile;

import android.util.Log;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

public final class McpTunnel {
    public interface Listener {
        void onState(String state, String permanentUrl, String detail);
    }

    private static final String TAG = "ScultaTunnel";
    private static final int LOCAL_PORT = 44755;
    private static final String[] BROKERS = {"localtunnel.me", "loca.lt"};
    private static final long REREGISTER_MS = 30L * 60L * 1000L;
    private static final long HEALTH_PROBE_INTERVAL_MS = 45_000L;
    private static final int MAX_HEALTH_PROBE_FAILURES = 2;

    private final String relayBase;
    private final String connectCode;
    private final String bearerToken;
    private final String registrationToken;
    private final Listener listener;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private final Set<Socket> openSockets = ConcurrentHashMap.newKeySet();

    private volatile String permanentUrl;
    private volatile String registeredTunnelUrl;
    private volatile ExecutorService workers;

    public McpTunnel(String relayBase, String connectCode, String bearerToken, String registrationToken, Listener listener) {
        this.relayBase = relayBase.replaceAll("/+$", "");
        this.connectCode = connectCode;
        this.bearerToken = bearerToken;
        this.registrationToken = registrationToken;
        this.listener = listener;
    }

    public void start() {
        if (!running.compareAndSet(false, true)) return;
        Thread supervisor = new Thread(this::supervise, "sculta-mcp-tunnel");
        supervisor.setDaemon(true);
        supervisor.start();
    }

    public void stop() {
        if (!running.compareAndSet(true, false)) return;
        closeSockets();
        ExecutorService pool = workers;
        if (pool != null) pool.shutdownNow();
        unregister();
        notifyState("stopped", permanentUrl, "MCP tunnel stopped.");
    }

    public boolean isRunning() {
        return running.get();
    }

    public String getPermanentUrl() {
        return permanentUrl;
    }

    private void supervise() {
        int retry = 0;
        while (running.get()) {
            try {
                notifyState("connecting", permanentUrl, "Requesting a public Localtunnel address…");
                TunnelInfo info = requestTunnel();
                registeredTunnelUrl = info.publicUrl + "/mcp";
                permanentUrl = registerWithRelay(registeredTunnelUrl);
                notifyState("connected", permanentUrl, "Tunnel connected and registered with the relay.");

                AtomicBoolean generationFailed = new AtomicBoolean(false);
                AtomicInteger failedConnections = new AtomicInteger(0);
                ExecutorService pool = Executors.newFixedThreadPool(Math.max(1, Math.min(info.maxConnections, 4)));
                workers = pool;
                int count = Math.max(1, Math.min(info.maxConnections, 4));
                for (int index = 0; index < count; index++) {
                    final int workerId = index;
                    pool.execute(() -> runWorker(info, generationFailed, failedConnections, workerId));
                }

                long lastRegistration = System.currentTimeMillis();
                long lastHealthProbe = lastRegistration;
                int healthProbeFailures = 0;
                while (running.get() && !generationFailed.get()) {
                    Thread.sleep(500);
                    long now = System.currentTimeMillis();

                    if (now - lastHealthProbe >= HEALTH_PROBE_INTERVAL_MS) {
                        lastHealthProbe = now;
                        if (probeTunnelHealth()) {
                            healthProbeFailures = 0;
                        } else if (++healthProbeFailures >= MAX_HEALTH_PROBE_FAILURES) {
                            generationFailed.set(true);
                            break;
                        }
                    }

                    if (now - lastRegistration >= REREGISTER_MS) {
                        registerWithRelay(registeredTunnelUrl);
                        lastRegistration = now;
                        notifyState("connected", permanentUrl, "Tunnel registration refreshed.");
                    }
                }

                generationFailed.set(true);
                closeSockets();
                pool.shutdownNow();
                pool.awaitTermination(3, TimeUnit.SECONDS);
                workers = null;
                if (running.get()) {
                    notifyState("reconnecting", permanentUrl, "Tunnel connection dropped; requesting a fresh address…");
                }
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                break;
            } catch (Exception error) {
                retry = Math.min(retry + 1, 4);
                String detail = error.getMessage() == null ? "Tunnel connection failed." : error.getMessage();
                notifyState("error", permanentUrl, detail);
                sleepQuietly(new long[]{5, 10, 30, 60}[retry - 1] * 1000L);
            }
        }
        closeSockets();
        ExecutorService pool = workers;
        if (pool != null) pool.shutdownNow();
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

    private void runWorker(TunnelInfo info, AtomicBoolean generationFailed, AtomicInteger failedConnections, int workerId) {
        while (running.get() && !generationFailed.get()) {
            Socket remote = new Socket();
            try {
                remote.connect(new InetSocketAddress(info.brokerHost, info.remotePort), 10_000);
                remote.setSoTimeout(750);
                remote.setTcpNoDelay(true);
                openSockets.add(remote);
                failedConnections.set(0);
                bridgeOne(remote, generationFailed);
            } catch (Exception error) {
                failedConnections.incrementAndGet();
                if (failedConnections.get() >= 8) generationFailed.set(true);
                sleepQuietly(400);
            } finally {
                openSockets.remove(remote);
                closeQuietly(remote);
            }
        }
    }

    private void bridgeOne(Socket remote, AtomicBoolean generationFailed) throws Exception {
        ByteArrayOutputStream firstBytes = new ByteArrayOutputStream();
        InputStream remoteInput = remote.getInputStream();
        byte[] buffer = new byte[8192];
        while (running.get() && !generationFailed.get()) {
            try {
                int count = remoteInput.read(buffer);
                if (count < 0) return;
                if (count > 0) {
                    firstBytes.write(buffer, 0, count);
                    break;
                }
            } catch (java.net.SocketTimeoutException timeout) {
                // Wait until the relay has a request for this tunnel connection.
            }
        }
        if (!running.get() || generationFailed.get() || firstBytes.size() == 0) return;

        Socket local = new Socket();
        try {
            local.connect(new InetSocketAddress("127.0.0.1", LOCAL_PORT), 5_000);
            local.setSoTimeout(1_000);
            local.setTcpNoDelay(true);
            openSockets.add(local);
            OutputStream localOutput = local.getOutputStream();
            localOutput.write(firstBytes.toByteArray());
            localOutput.flush();

            AtomicBoolean done = new AtomicBoolean(false);
            Thread upstream = new Thread(() -> copy(local, remote, done), "sculta-tunnel-up-" + Thread.currentThread().getId());
            upstream.setDaemon(true);
            upstream.start();
            copy(remote, local, done);
            done.set(true);
            closeQuietly(local);
            closeQuietly(remote);
            try { upstream.join(1_500); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
        } finally {
            openSockets.remove(local);
            closeQuietly(local);
        }
    }

    private void copy(Socket source, Socket destination, AtomicBoolean done) {
        byte[] buffer = new byte[16 * 1024];
        try {
            InputStream input = source.getInputStream();
            OutputStream output = destination.getOutputStream();
            while (running.get() && !done.get()) {
                try {
                    int count = input.read(buffer);
                    if (count < 0) break;
                    if (count > 0) {
                        output.write(buffer, 0, count);
                        output.flush();
                    }
                } catch (java.net.SocketTimeoutException timeout) {
                    // Poll stop state.
                }
            }
        } catch (Exception ignored) {
        } finally {
            done.set(true);
        }
    }

    private TunnelInfo requestTunnel() throws Exception {
        String lastError = "No Localtunnel broker responded.";
        for (String broker : BROKERS) {
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL("https://" + broker + "/?new").openConnection();
                connection.setRequestMethod("GET");
                connection.setConnectTimeout(12_000);
                connection.setReadTimeout(12_000);
                connection.setRequestProperty("Accept", "application/json");
                int status = connection.getResponseCode();
                if (status < 200 || status >= 300) {
                    lastError = "Localtunnel broker returned HTTP " + status + ".";
                    continue;
                }
                String body = readText(connection.getInputStream(), 32 * 1024);
                JSONObject json = new JSONObject(body);
                String publicUrl = json.getString("url");
                int remotePort = json.getInt("port");
                int maxConnections = json.optInt("max_conn_count", 4);
                URL parsed = new URL(publicUrl);
                if (!"https".equalsIgnoreCase(parsed.getProtocol())) throw new IllegalStateException("Tunnel broker returned a non-HTTPS URL.");
                String host = parsed.getHost().toLowerCase();
                if (!(host.endsWith(".loca.lt") || host.endsWith(".localtunnel.me"))) {
                    throw new IllegalStateException("Tunnel broker returned an unexpected hostname.");
                }
                if (remotePort < 1 || remotePort > 65535) throw new IllegalStateException("Tunnel broker returned an invalid TCP port.");
                return new TunnelInfo(broker, remotePort, publicUrl.replaceAll("/+$", ""), maxConnections);
            } catch (Exception error) {
                lastError = error.getMessage() == null ? error.toString() : error.getMessage();
            } finally {
                if (connection != null) connection.disconnect();
            }
        }
        throw new IllegalStateException("Could not open public Localtunnel: " + lastError);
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
            try (OutputStream output = connection.getOutputStream()) {
                output.write(bytes);
            }
            int status = connection.getResponseCode();
            String responseBody = readText(status >= 400 ? connection.getErrorStream() : connection.getInputStream(), 32 * 1024);
            if (status < 200 || status >= 300) {
                JSONObject error = new JSONObject(responseBody);
                throw new IllegalStateException(error.optString("error", "Relay registration failed with HTTP " + status + "."));
            }
            JSONObject response = new JSONObject(responseBody);
            if (!response.optBoolean("ok")) throw new IllegalStateException("Relay refused the tunnel registration.");
            String url = response.optString("permanentMcpUrl");
            if (url.isEmpty()) throw new IllegalStateException("Relay did not return a permanent MCP URL.");
            return relayBase + "/api/mcp";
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

    private void notifyState(String state, String url, String detail) {
        if (listener != null) listener.onState(state, url, detail);
    }

    private void closeSockets() {
        for (Socket socket : openSockets) closeQuietly(socket);
        openSockets.clear();
    }

    private static String readText(InputStream input, int maxBytes) throws Exception {
        if (input == null) return "";
        try (InputStream source = input; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int count;
            while ((count = source.read(buffer)) != -1) {
                if (output.size() + count > maxBytes) throw new IllegalStateException("Response exceeded the size limit.");
                output.write(buffer, 0, count);
            }
            return output.toString("UTF-8");
        }
    }

    private static void sleepQuietly(long millis) {
        try { Thread.sleep(millis); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
    }

    private static void closeQuietly(Socket socket) {
        try { socket.close(); } catch (Exception ignored) { }
    }

    private static final class TunnelInfo {
        final String brokerHost;
        final int remotePort;
        final String publicUrl;
        final int maxConnections;
        TunnelInfo(String brokerHost, int remotePort, String publicUrl, int maxConnections) {
            this.brokerHost = brokerHost;
            this.remotePort = remotePort;
            this.publicUrl = publicUrl;
            this.maxConnections = maxConnections;
        }
    }
}
