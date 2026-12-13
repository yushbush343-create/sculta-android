package dev.sculta.mobile;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

public final class LocalMcpServer {
    public interface ToolDispatcher {
        JSONObject call(String name, JSONObject arguments) throws Exception;
    }

    private static final int MAX_HEADER_BYTES = 32 * 1024;
    private static final int MAX_BODY_BYTES = 8 * 1024 * 1024;
    private static final String PROTOCOL_VERSION = "2025-03-26";

    private final int port;
    private final String bearerToken;
    private final ToolDispatcher dispatcher;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private final ExecutorService clients = Executors.newCachedThreadPool();
    private ServerSocket server;

    public LocalMcpServer(int port, String bearerToken, ToolDispatcher dispatcher) {
        this.port = port;
        this.bearerToken = bearerToken;
        this.dispatcher = dispatcher;
    }

    public synchronized void start() throws IOException {
        if (running.get()) return;
        ServerSocket socket = new ServerSocket();
        socket.setReuseAddress(true);
        socket.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), port), 32);
        server = socket;
        running.set(true);
        Thread acceptor = new Thread(() -> {
            while (running.get()) {
                try {
                    Socket client = server.accept();
                    client.setSoTimeout(65_000);
                    clients.execute(() -> handleClient(client));
                } catch (IOException error) {
                    if (running.get()) android.util.Log.e("ScultaMCP", "Accept failed", error);
                    break;
                }
            }
        }, "sculta-mcp-http");
        acceptor.setDaemon(true);
        acceptor.start();
    }

    public synchronized void stop() {
        running.set(false);
        if (server != null) {
            try { server.close(); } catch (IOException ignored) { }
            server = null;
        }
        clients.shutdownNow();
    }

    public boolean isRunning() {
        return running.get();
    }

    private void handleClient(Socket socket) {
        try (Socket client = socket) {
            BufferedInputStream input = new BufferedInputStream(client.getInputStream());
            OutputStream output = client.getOutputStream();
            HttpRequest request = readRequest(input);

            if ("OPTIONS".equals(request.method)) {
                writeResponse(output, 204, "No Content", "text/plain", new byte[0]);
                return;
            }
            if (!"POST".equals(request.method)) {
                writeJson(output, 405, rpcError(null, -32600, "MCP endpoint accepts POST and OPTIONS."));
                return;
            }
            if (!"/mcp".equals(request.path)) {
                writeJson(output, 404, rpcError(null, -32600, "Unknown MCP path."));
                return;
            }
            String auth = request.headers.get("authorization");
            if (bearerToken != null && !bearerToken.isEmpty() &&
                    !("Bearer " + bearerToken).equals(auth)) {
                writeResponse(output, 401, "Unauthorized", "application/json",
                        "{\"error\":\"Unauthorized\"}".getBytes(StandardCharsets.UTF_8));
                return;
            }

            JSONObject rpc;
            try {
                rpc = new JSONObject(new String(request.body, StandardCharsets.UTF_8));
            } catch (JSONException error) {
                writeJson(output, 400, rpcError(null, -32700, "Invalid JSON request."));
                return;
            }

            Object id = rpc.has("id") ? rpc.opt("id") : null;
            String method = rpc.optString("method", "");
            JSONObject params = rpc.optJSONObject("params");
            if (id == null && method.startsWith("notifications/")) {
                writeResponse(output, 202, "Accepted", "application/json", new byte[0]);
                return;
            }

            try {
                JSONObject response = dispatch(method, params, id);
                if (response == null) {
                    writeResponse(output, 202, "Accepted", "application/json", new byte[0]);
                } else {
                    writeJson(output, 200, response);
                }
            } catch (Exception error) {
                writeJson(output, 200, rpcError(id, -32000,
                        error.getMessage() == null ? "Sculta tool execution failed." : error.getMessage()));
            }
        } catch (Exception error) {
            android.util.Log.w("ScultaMCP", "MCP request failed", error);
            try {
                if (!socket.isClosed()) {
                    writeJson(socket.getOutputStream(), 400, rpcError(null, -32600, "Malformed HTTP request."));
                }
            } catch (Exception ignored) { }
        }
    }

    private JSONObject dispatch(String method, JSONObject params, Object id) throws Exception {
        if ("initialize".equals(method)) {
            JSONObject result = new JSONObject();
            result.put("protocolVersion", PROTOCOL_VERSION);
            result.put("capabilities", new JSONObject().put("tools", new JSONObject().put("listChanged", false)));
            result.put("serverInfo", new JSONObject().put("name", "sculta-mobile").put("version", "0.2.0"));
            return rpcResult(id, result);
        }
        if ("ping".equals(method)) return rpcResult(id, new JSONObject());
        if ("tools/list".equals(method)) {
            return rpcResult(id, new JSONObject().put("tools", toolCatalogue()));
        }
        if ("tools/call".equals(method)) {
            if (params == null) throw new JSONException("Missing tools/call parameters.");
            String name = params.optString("name", "");
            JSONObject arguments = params.optJSONObject("arguments");
            if (arguments == null) arguments = new JSONObject();
            JSONObject structured = dispatcher.call(name, arguments);
            JSONArray content = new JSONArray().put(
                    new JSONObject().put("type", "text").put("text", structured.toString())
            );
            JSONObject result = new JSONObject()
                    .put("content", content)
                    .put("structuredContent", structured)
                    .put("isError", false);
            return rpcResult(id, result);
        }
        if (method.startsWith("notifications/")) return null;
        throw new JSONException("Unsupported MCP method: " + method);
    }

    private static JSONArray toolCatalogue() throws JSONException {
        JSONArray tools = new JSONArray();
        tools.put(tool("sculta_status", "Check whether the local Sculta engine is ready and get the current build revision.", new JSONObject(), new JSONArray()));
        tools.put(tool("sculta_get_script", "Read the script currently open in the Sculta editor.", new JSONObject(), new JSONArray()));
        tools.put(tool("sculta_set_script", "Replace the script in the Sculta editor without building it.",
                new JSONObject().put("script", new JSONObject().put("type", "string").put("minLength", 1).put("maxLength", 1000000)),
                new JSONArray().put("script")));
        tools.put(tool("sculta_build", "Strictly evaluate a Sculta-Pipe script and refresh the four-view model preview.",
                new JSONObject().put("script", new JSONObject().put("type", "string").put("minLength", 1).put("maxLength", 1000000)),
                new JSONArray().put("script")));
        tools.put(tool("sculta_inspect", "Inspect the current scene and return its geometry observation and craftsmanship lint report.", new JSONObject(), new JSONArray()));
        tools.put(tool("sculta_render", "Render the current scene as a PNG image and return its base64 bytes.", new JSONObject(), new JSONArray()));
        tools.put(tool("sculta_export", "Export the current scene or editor script. Returns the file as base64 bytes.",
                new JSONObject().put("format", new JSONObject().put("type", "string").put("enum",
                        new JSONArray().put("glb").put("step").put("3mf").put("stl").put("obj").put("svg").put("png").put("sculta").put("txt"))),
                new JSONArray().put("format")));
        tools.put(tool("sculta_undo", "Undo the latest supported editor action.", new JSONObject(), new JSONArray()));
        tools.put(tool("sculta_redo", "Redo the next available viewport edit.", new JSONObject(), new JSONArray()));
        return tools;
    }

    private static JSONObject tool(String name, String description, JSONObject properties, JSONArray required) throws JSONException {
        JSONObject schema = new JSONObject().put("type", "object").put("properties", properties).put("additionalProperties", false);
        if (required.length() > 0) schema.put("required", required);
        return new JSONObject().put("name", name).put("description", description).put("inputSchema", schema);
    }

    private static JSONObject rpcResult(Object id, JSONObject result) throws JSONException {
        return new JSONObject().put("jsonrpc", "2.0").put("id", id).put("result", result);
    }

    private static JSONObject rpcError(Object id, int code, String message) {
        try {
            return new JSONObject().put("jsonrpc", "2.0").put("id", id)
                    .put("error", new JSONObject().put("code", code).put("message", message));
        } catch (JSONException ignored) {
            return new JSONObject();
        }
    }

    private static HttpRequest readRequest(BufferedInputStream input) throws IOException {
        ByteArrayOutputStream header = new ByteArrayOutputStream();
        int matched = 0;
        while (header.size() < MAX_HEADER_BYTES) {
            int value = input.read();
            if (value < 0) throw new IOException("Unexpected end of HTTP headers.");
            header.write(value);
            if ((matched == 0 || matched == 2) && value == '\r') matched++;
            else if ((matched == 1 || matched == 3) && value == '\n') {
                matched++;
                if (matched == 4) break;
            } else matched = value == '\r' ? 1 : 0;
        }
        if (matched != 4) throw new IOException("HTTP headers are too large or incomplete.");

        String[] lines = new String(header.toByteArray(), StandardCharsets.ISO_8859_1).split("\r\n");
        if (lines.length == 0) throw new IOException("Missing HTTP request line.");
        String[] first = lines[0].split(" ");
        if (first.length < 2) throw new IOException("Invalid HTTP request line.");
        Map<String, String> headers = new java.util.HashMap<>();
        for (int index = 1; index < lines.length; index++) {
            int colon = lines[index].indexOf(':');
            if (colon > 0) headers.put(lines[index].substring(0, colon).trim().toLowerCase(Locale.ROOT),
                    lines[index].substring(colon + 1).trim());
        }

        int contentLength = 0;
        try { contentLength = Integer.parseInt(headers.getOrDefault("content-length", "0")); }
        catch (NumberFormatException error) { throw new IOException("Invalid Content-Length."); }
        if (contentLength < 0 || contentLength > MAX_BODY_BYTES) throw new IOException("MCP request body is too large.");
        byte[] body = readFully(input, contentLength);
        return new HttpRequest(first[0].toUpperCase(Locale.ROOT), first[1].split("\\?", 2)[0], headers, body);
    }

    private static byte[] readFully(InputStream input, int length) throws IOException {
        byte[] body = new byte[length];
        int offset = 0;
        while (offset < length) {
            int count = input.read(body, offset, length - offset);
            if (count < 0) throw new IOException("Unexpected end of request body.");
            offset += count;
        }
        return body;
    }

    private static void writeJson(OutputStream output, int status, JSONObject json) throws IOException {
        writeResponse(output, status, status == 200 ? "OK" : status == 400 ? "Bad Request" : status == 401 ? "Unauthorized" : status == 404 ? "Not Found" : "Error",
                "application/json; charset=utf-8", json.toString().getBytes(StandardCharsets.UTF_8));
    }

    private static void writeResponse(OutputStream output, int status, String reason, String mime, byte[] body) throws IOException {
        String header = "HTTP/1.1 " + status + " " + reason + "\r\n" +
                "Content-Type: " + mime + "\r\n" +
                "Content-Length: " + body.length + "\r\n" +
                "Cache-Control: no-store\r\n" +
                "MCP-Protocol-Version: " + PROTOCOL_VERSION + "\r\n" +
                "Connection: close\r\n\r\n";
        output.write(header.getBytes(StandardCharsets.ISO_8859_1));
        output.write(body);
        output.flush();
    }

    private static final class HttpRequest {
        final String method;
        final String path;
        final Map<String, String> headers;
        final byte[] body;
        HttpRequest(String method, String path, Map<String, String> headers, byte[] body) {
            this.method = method;
            this.path = path;
            this.headers = headers;
            this.body = body;
        }
    }
}
