package dev.sculta.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.util.Log;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.provider.OpenableColumns;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Collections;
import java.net.URL;
import java.net.HttpURLConnection;
import java.util.Locale;
import java.util.Iterator;
import java.util.UUID;
import java.security.SecureRandom;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

public final class MainActivity extends Activity {
    private static final String TAG = "ScultaMobile";
    private static final int REQUEST_IMPORT = 4101;
    private static final int REQUEST_PRODUCTION_MEDIA = 4121;
    private static final int REQUEST_ASSET_RESOURCE = 4120;
    private static final int REQUEST_EXTERNAL_PROJECT = 4122;
    private static final int REQUEST_EXPORT = 4102;
    private static final int REQUEST_TEXTURE = 4103;
    private static final int REQUEST_REFERENCE = 4105;
    private static final int REQUEST_AUDIO = 4118;
    private static final int REQUEST_VOICE = 4104;
    private static final int REQUEST_WEB_FILE = 4106;
    private static final int MAX_IMPORT_BYTES = 25 * 1024 * 1024;
    private static final int MAX_EXPORT_BYTES = 25 * 1024 * 1024;
    private static final int MAX_TEXTURE_BYTES = 12 * 1024 * 1024;
    private static final String APP_HOST = "appassets.androidplatform.net";

    private final ExecutorService aiExecutor = Executors.newFixedThreadPool(2);
    private final java.util.concurrent.Semaphore aiSlots = new java.util.concurrent.Semaphore(4);
    private final AiWorkerConnection aiConnection = new AiWorkerConnection();
    private volatile boolean aiClosed;
    private final ExecutorService surfaceEncoder = Executors.newSingleThreadExecutor();
    private final ExecutorService productionEncoder = Executors.newSingleThreadExecutor();
    private ProductionMediaCodec.Session productionSession;
    private volatile boolean productionClosing;
    private final AtomicBoolean productionPending = new AtomicBoolean();
    private final ExecutorService importExecutor = Executors.newSingleThreadExecutor();
    private final NativeFileJob importJob = new NativeFileJob(importExecutor, this::runOnUiThread);
    private final AtomicBoolean surfacePending = new AtomicBoolean();
    private WebView webView;
    private ValueCallback<Uri[]> webFileCallback;
    private boolean pendingProject;
    private volatile byte[] pendingExport;
    private LocalMcpServer mcpServer;
    private volatile McpTunnel mcpTunnel;
    private volatile long connectionGeneration;
    private final ConcurrentHashMap<String, CompletableFuture<String>> pendingMcpRequests = new ConcurrentHashMap<>();
    private static final int MCP_PORT = 44755;
    private static final String MCP_PREFS = "sculta_mcp";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Window window = getWindow();
        window.setStatusBarColor(0xFF282633);
        window.setNavigationBarColor(0xFF282633);
        window.getDecorView().setSystemUiVisibility(0);

        webView = new WebView(this);
        webView.setBackgroundColor(0xFF1B1A22);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSafeBrowsingEnabled(true);
        webView.addJavascriptInterface(new AndroidBridge(), "NativeBridge");
        webView.setWebViewClient(new LocalAssetsClient());
        webView.setWebChromeClient(new WebChromeClient() {
            // Without this a page's <input type=file> does nothing. Any type is offered
            // because Android has no MIME type for .bvh; the page validates what it reads.
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (webFileCallback != null) webFileCallback.onReceiveValue(null);
                webFileCallback = callback;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                try {
                    startActivityForResult(intent, REQUEST_WEB_FILE);
                } catch (android.content.ActivityNotFoundException error) {
                    webFileCallback = null;
                    return false;
                }
                return true;
            }

            @Override
            public boolean onConsoleMessage(android.webkit.ConsoleMessage message) {
                Log.d(TAG, message.message() + " (" + message.sourceId() + ":" + message.lineNumber() + ")");
                return true;
            }
        });
        setContentView(webView);
        webView.loadUrl("https://" + APP_HOST + "/assets/index.html");
    }

    private final class LocalAssetsClient extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (!APP_HOST.equals(uri.getHost()) || !"https".equals(uri.getScheme())) {
                return errorResponse(403, "Blocked");
            }
            String path = uri.getPath();
            if (path == null || !path.startsWith("/assets/")) return errorResponse(404, "Not found");
            String assetPath = path.substring("/assets/".length());
            if (assetPath.isEmpty() || assetPath.contains("..") || assetPath.startsWith("/")) {
                return errorResponse(404, "Not found");
            }
            try {
                InputStream stream = getAssets().open(assetPath);
                String mime = mimeForAsset(assetPath);
                String encoding = assetPath.endsWith(".wasm") ? null : "UTF-8";
                return new WebResourceResponse(mime, encoding, stream);
            } catch (IOException exception) {
                return errorResponse(404, "Not found");
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            return !APP_HOST.equals(uri.getHost()) || !"https".equals(uri.getScheme());
        }
    }

    private static String mimeForAsset(String path) {
        String lower = path.toLowerCase();
        if (lower.endsWith(".html")) return "text/html";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".mjs") || lower.endsWith(".js")) return "text/javascript";
        if (lower.endsWith(".wasm")) return "application/wasm";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".json")) return "application/json";
        return "application/octet-stream";
    }

    private static WebResourceResponse errorResponse(int code, String message) {
        return new WebResourceResponse(
                "text/plain", "UTF-8", code, message,
                Collections.emptyMap(), new ByteArrayInputStream(message.getBytes())
        );
    }


    private SharedPreferences mcpPreferences() {
        return getSharedPreferences(MCP_PREFS, MODE_PRIVATE);
    }

    private static String generateSecret(String prefix, int bytes) {
        byte[] random = new byte[bytes];
        new SecureRandom().nextBytes(random);
        return prefix + Base64.encodeToString(random, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
    }

    private String getOrCreateMcpCode() {
        SharedPreferences preferences = mcpPreferences();
        String code = preferences.getString("connect_code", "");
        if (code.length() < 32) {
            code = generateSecret("sc_", 72);
            preferences.edit().putString("connect_code", code).apply();
        }
        return code;
    }

    private String getOrCreateMcpToken() {
        SharedPreferences preferences = mcpPreferences();
        String token = preferences.getString("bearer_token", "");
        if (token.length() < 32) {
            token = generateSecret("", 48);
            preferences.edit().putString("bearer_token", token).apply();
        }
        return token;
    }

    private String getOrCreateMcpRegistrationToken() {
        SharedPreferences preferences = mcpPreferences();
        String token = preferences.getString("registration_token", "");
        if (token.length() < 32) {
            token = generateSecret("reg_", 48);
            preferences.edit().putString("registration_token", token).apply();
        }
        return token;
    }

    private JSONObject mcpSettingsJson() {
        try {
            SharedPreferences preferences = mcpPreferences();
            String relay = preferences.getString("relay_url", "");
            String endpoint = "";
            if (!relay.isEmpty()) endpoint = relay.replaceAll("/+$", "") + "/api/mcp";
            return new JSONObject()
                    .put("relayUrl", relay)
                    .put("endpoint", endpoint)
                    .put("connectCode", getOrCreateMcpCode())
                    .put("running", mcpTunnel != null && mcpTunnel.isRunning())
                    .put("serverRunning", mcpServer != null && mcpServer.isRunning());
        } catch (Exception error) {
            return new JSONObject();
        }
    }

    private void startMcpTunnelInternal(String requestedRelayUrl) {
        String relay = requestedRelayUrl == null ? "" : requestedRelayUrl.trim().replaceAll("/+$", "");
        try {
            URL parsed = new URL(relay);
            if (!"https".equalsIgnoreCase(parsed.getProtocol()) ||
                    parsed.getHost().isEmpty() ||
                    (!parsed.getPath().isEmpty() && !"/".equals(parsed.getPath())) ||
                    parsed.getUserInfo() != null || parsed.getQuery() != null || parsed.getRef() != null) {
                throw new IllegalArgumentException("Enter a Vercel relay base URL using HTTPS, without a path.");
            }
            long generation = ++connectionGeneration;
            if (mcpTunnel != null) mcpTunnel.stop();
            if (mcpServer != null) mcpServer.stop();

            String connectCode = getOrCreateMcpCode();
            String token = getOrCreateMcpToken();
            mcpPreferences().edit().putString("relay_url", relay).apply();

            String registrationToken = getOrCreateMcpRegistrationToken();
            mcpTunnel = new McpTunnel(
                    relay,
                    connectCode,
                    token,
                    registrationToken,
                    (name, arguments) -> dispatchMcpTool(name, arguments, generation),
                    (state, url, detail) -> {
                        if (generation == connectionGeneration) notifyMcpState(state, url, detail);
                    }
            );
            notifyMcpState("starting", relay + "/api/mcp", "Connecting this phone to the permanent Vercel MCP relay…");
            mcpTunnel.start();
        } catch (Exception error) {
            connectionGeneration++;
            if (mcpTunnel != null) mcpTunnel.stop();
            if (mcpServer != null) mcpServer.stop();
            mcpServer = null;
            mcpTunnel = null;
            notifyMcpState("error", "", error.getMessage() == null ? "Could not start MCP." : error.getMessage());
        }
    }

    private void stopMcpTunnelInternal() {
        connectionGeneration++;
        if (mcpTunnel != null) {
            mcpTunnel.stop();
            mcpTunnel = null;
        }
        if (mcpServer != null) {
            mcpServer.stop();
            mcpServer = null;
        }
        notifyMcpState("stopped", "", "Sculta MCP tunnel stopped.");
    }

    private void notifyMcpState(String state, String url, String detail) {
        if (webView == null) return;
        try {
            JSONObject value = new JSONObject()
                    .put("state", state)
                    .put("url", url == null ? "" : url)
                    .put("detail", detail == null ? "" : detail);
            String javascript = "window.onMcpStatus && window.onMcpStatus(" + value.toString() + ");";
            webView.post(() -> {
                if (webView != null) webView.evaluateJavascript(javascript, null);
            });
        } catch (Exception ignored) { }
    }

    private JSONObject dispatchMcpTool(String name, JSONObject arguments, long generation) throws Exception {
        if (webView == null) throw new IllegalStateException("Sculta WebView is not available.");
        String requestId = UUID.randomUUID().toString();
        CompletableFuture<String> future = new CompletableFuture<>();
        pendingMcpRequests.put(requestId, future);
        String javascript = "window.__scultaMcpDispatch && window.__scultaMcpDispatch(" +
                JSONObject.quote(name) + "," + arguments.toString() + "," + JSONObject.quote(requestId) + ");";
        webView.post(() -> {
            if (webView != null && generation == connectionGeneration) webView.evaluateJavascript(javascript, null);
            else {
                CompletableFuture<String> pending = pendingMcpRequests.remove(requestId);
                if (pending != null) pending.completeExceptionally(new IllegalStateException("Sculta connection closed."));
            }
        });
        try {
            String raw = future.get(55, TimeUnit.SECONDS);
            JSONObject envelope = new JSONObject(raw);
            if (!envelope.optBoolean("ok")) throw new EditorMcpException(envelope.optString("code","EDITOR_ERROR"),envelope.optString("error", "Sculta tool failed."));
            JSONObject result = envelope.optJSONObject("result");
            return result == null ? new JSONObject().put("result", envelope.opt("result")) : result;
        } finally {
            pendingMcpRequests.remove(requestId);
        }
    }

    private void copyMcpUrl(String value) {
        ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
        if (clipboard != null) clipboard.setPrimaryClip(ClipData.newPlainText("Sculta MCP URL", value));
    }

    private void aiResponse(String id, int status, byte[] data, JSONObject headers) {
        String script = "window.onAiResponse?.(" + JSONObject.quote(id) + "," + status + ","
                + JSONObject.quote(Base64.encodeToString(data, Base64.NO_WRAP)) + ","
                + JSONObject.quote(headers.toString()) + ")";
        runOnUiThread(() -> {
            if (!aiClosed && webView != null) webView.evaluateJavascript(script, null);
        });
    }

    private void aiFailure(String id, String message) {
        try {
            JSONObject error = new JSONObject().put("error", new JSONObject()
                    .put("code", "TRANSPORT").put("message", message));
            aiResponse(id, 503, error.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8), new JSONObject());
        } catch (org.json.JSONException ignored) { /* values are constant strings */ }
    }

    private void aiExchange(String id, AiWorkerConnection.Lease lease, String method, String path, String encoded, String headersJson) {
        HttpURLConnection connection = null;
        try {
            if (aiClosed || !aiConnection.current(lease)) throw new IOException("Worker configuration changed.");
            JSONObject headers = new JSONObject(headersJson == null ? "{}" : headersJson);
            byte[] body = encoded == null || encoded.isEmpty() ? new byte[0] : Base64.decode(encoded, Base64.NO_WRAP);
            if (body.length > 1024*1024 || (("GET".equals(method)||"HEAD".equals(method)) && body.length != 0))
                throw new IOException("Invalid worker transfer size.");
            connection = (HttpURLConnection)new URL(lease.origin+path).openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(45000);
            connection.setRequestMethod(method);
            connection.setUseCaches(false);
            for (Iterator<String> i=headers.keys();i.hasNext();) {
                String k=i.next(), v=headers.optString(k,"");
                String lower=k.toLowerCase(Locale.ROOT);
                if (!("authorization".equals(lower)||"content-type".equals(lower)||"content-range".equals(lower)||"range".equals(lower)))
                    throw new IOException("Unsupported request header.");
                if(v.length()>2048||v.contains("\r")||v.contains("\n"))throw new IOException("Invalid request header.");
                connection.setRequestProperty(k,v);
            }
            if (aiClosed || !aiConnection.current(lease)) throw new IOException("Worker configuration changed.");
            if ("POST".equals(method)||"PUT".equals(method)) {
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(body.length);
                try(OutputStream stream=connection.getOutputStream()){if(aiClosed||!aiConnection.current(lease))throw new IOException("Worker configuration changed.");stream.write(body);}
            }
            int status=connection.getResponseCode();
            if(status>=300&&status<400)throw new IOException("Worker redirects are not allowed.");
            JSONObject responseHeaders=new JSONObject();
            for(String header:new String[]{"Content-Type","Content-Range","Content-Length","ETag","X-Received-Bytes","X-Upload-Complete"}){
                String val=connection.getHeaderField(header);
                if(val!=null)responseHeaders.put(header.toLowerCase(Locale.ROOT),val);
            }
            ByteArrayOutputStream data=new ByteArrayOutputStream();
            InputStream input=status>=400?connection.getErrorStream():connection.getInputStream();
            if(input!=null)try(InputStream stream=input){
                byte[] chunk=new byte[8192]; int count;
                while((count=stream.read(chunk))!=-1){
                    if(data.size()+count>2*1024*1024)throw new IOException("Worker response exceeds transfer limit.");
                    data.write(chunk,0,count);
                }
            }
            if(!aiConnection.current(lease))throw new IOException("Worker configuration changed.");
            aiResponse(id,status,data.toByteArray(),responseHeaders);
        } catch(Exception ignored) {
            // Do not disclose bearer tokens, URLs, or response internals to logs or UI.
            aiFailure(id,"Worker request failed, expired, or exceeded the transfer limit.");
        } finally {
            if(connection!=null)connection.disconnect();
            aiSlots.release();
        }
    }

    private final ProjectImport incomingProject = new ProjectImport();

    private final class AndroidBridge {
        @JavascriptInterface
        public String readProjectChunk(String token, int offset) {
            byte[] chunk = incomingProject.read(token, offset);
            return chunk == null ? null : Base64.encodeToString(chunk, Base64.NO_WRAP);
        }

        @JavascriptInterface
        public void releaseProject(String token) {
            incomingProject.release(token);
        }

        @JavascriptInterface
        public boolean aiConfigure(String value) {
            if(aiClosed)return false;
            try { aiConnection.configure(value); return true; }
            catch(IllegalArgumentException e){return false;}
        }

        @JavascriptInterface
        public void aiDisconnect() { aiConnection.disconnect(); }

        @JavascriptInterface
        public boolean aiRequest(String id, String method, String path, String encoded, String headersJson) {
            AiWorkerConnection.Lease lease=aiConnection.lease();
            if(aiClosed||lease==null||id==null||!id.matches("[A-Za-z0-9._-]{1,100}")
                ||!AiWorkerPolicy.allowed(method,path)|| (encoded!=null&&encoded.length()>1400000)
                ||(headersJson!=null&&headersJson.length()>8192)||!aiSlots.tryAcquire())return false;
            try { aiExecutor.execute(()->aiExchange(id,lease,method,path,encoded,headersJson));return true; }
            catch(java.util.concurrent.RejectedExecutionException e){aiSlots.release();return false;}
        }

        // One bounded request. Never queue a series of full mip chains behind a slow device.
        @JavascriptInterface
        public boolean compressSurface(int token, int size, String encoded) {
            if ((size != 128 && size != 256) || encoded == null
                    || encoded.length() != ((SurfaceMip.inputBytes(size) + 2) / 3) * 4
                    || !surfacePending.compareAndSet(false, true)) return false;
            try {
                surfaceEncoder.execute(() -> {
                    String payload = "";
                    try {
                        byte[] bytes = SurfaceMip.encode(size, Base64.decode(encoded, Base64.NO_WRAP),
                                (src, n, dst) -> android.opengl.ETC1.encodeImage(src, n, n, 3, n * 3, dst));
                        payload = Base64.encodeToString(bytes, Base64.NO_WRAP);
                    } catch (RuntimeException | LinkageError ignored) {
                        // The editor falls back to the uncompressed color preview.
                    } finally {
                        surfacePending.set(false);
                    }
                    String script = "window.onScultaSurfaceETC?.(" + token + ","
                            + org.json.JSONObject.quote(payload) + ")";
                    runOnUiThread(() -> {
                        if (webView != null) webView.evaluateJavascript(script, null);
                    });
                });
                return true;
            } catch (java.util.concurrent.RejectedExecutionException stopped) {
                surfacePending.set(false);
                return false;
            }
        }


        @JavascriptInterface
        public String sampleDeviceLoad() {
            int thermal = -1;
            if (android.os.Build.VERSION.SDK_INT >= 29) {
                android.os.PowerManager power = getSystemService(android.os.PowerManager.class);
                if (power != null) thermal = power.getCurrentThermalStatus();
            }
            return android.os.Debug.getPss() + "," + thermal;
        }

        @JavascriptInterface
        public String getMcpSettings() {
            return mcpSettingsJson().toString();
        }

        @JavascriptInterface
        public void rotateMcpCredentials() {
            runOnUiThread(() -> {
                stopMcpTunnelInternal();
                boolean saved = mcpPreferences().edit()
                        .putString("connect_code", generateSecret("sc_", 72))
                        .putString("bearer_token", generateSecret("", 48))
                        .putString("registration_token", generateSecret("reg_", 48))
                        .commit();
                notifyMcpState(saved ? "rotated" : "error", "", saved
                        ? "New private code saved. Start the tunnel and pair again."
                        : "Could not persist credentials. Keep the tunnel offline and retry.");
            });
        }

        @JavascriptInterface
        public void startMcpTunnel(String relayUrl) {
            runOnUiThread(() -> startMcpTunnelInternal(relayUrl));
        }

        @JavascriptInterface
        public void stopMcpTunnel() {
            runOnUiThread(() -> stopMcpTunnelInternal());
        }

        @JavascriptInterface
        public void completeMcpRequest(String requestId, String payload) {
            CompletableFuture<String> future = pendingMcpRequests.remove(requestId);
            if (future != null) future.complete(payload);
        }

        @JavascriptInterface
        public void copyMcpUrl(String url) {
            runOnUiThread(() -> MainActivity.this.copyMcpUrl(url));
        }

        /** Deliberate standalone external-browser handoff. The WebView's local
         * CSP and URL interception never change. No network response goes to JS. */
        @JavascriptInterface
        public void openAddonDocumentation(String input) {
            final String url;
            try { url = AddonExternalLinkPolicy.validate(input); }
            catch (IllegalArgumentException invalid) { return; }
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed() || webView == null) return;
                new AlertDialog.Builder(MainActivity.this)
                    .setTitle("Open external documentation?")
                    .setMessage(url + "\n\nThis opens outside Sculta. The browser may follow redirects. No scene data is attached.")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton("Open browser", (dialog, which) -> {
                        try {
                            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                            intent.addCategory(Intent.CATEGORY_BROWSABLE);
                            startActivity(intent);
                        } catch (android.content.ActivityNotFoundException unavailable) {
                            Log.w(TAG, "No browser available for documentation link");
                        }
                    }).show();
            });
        }

        @JavascriptInterface
        public void chooseImport() {
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                        "model/gltf-binary", "model/stl", "application/octet-stream", "application/json", "application/vnd.sculta.project+json", "text/plain"
                });
                startActivityForResult(intent, REQUEST_IMPORT);
            });
        }

        @JavascriptInterface
        public void productionCodec(String requestId, String operation, String json, String encoded) {
            if (requestId == null || !requestId.matches("[A-Za-z0-9_-]{1,80}")) return;
            if (productionClosing || json == null || json.length() > 8192 || (encoded != null && encoded.length() > 47000000)) {
                productionReply(requestId,false,"Invalid native media request.");return;
            }
            if ("cancel".equals(operation)) {
                try { productionEncoder.submit(()->{if(productionSession!=null){productionSession.cancel();productionSession=null;}productionReply(requestId,true,"{}");}); }
                catch(RuntimeException e){productionReply(requestId,false,"Native media executor unavailable.");}
                return;
            }
            if (!productionPending.compareAndSet(false,true)) {productionReply(requestId,false,"Wait for the pending native media step.");return;}
            try { productionEncoder.submit(()->{
              try {
                JSONObject a=new JSONObject(json), result=new JSONObject();
                switch(operation) {
                  case "probe":
                    result=ProductionMediaCodec.probe(a.getInt("width"),a.getInt("height"),a.getInt("fpsNum"),a.getInt("fpsDen"),a.getInt("bitrate"),a.getBoolean("includeAudio"),a.getInt("rate"),a.getInt("channels"),a.getInt("audioBitrate"));break;
                  case "start":
                    if(productionSession!=null)throw new IOException("Native encoder already active.");
                    productionSession=ProductionMediaCodec.start(getCacheDir(),a.getInt("width"),a.getInt("height"),a.getInt("fpsNum"),a.getInt("fpsDen"),a.getInt("bitrate"),a.getBoolean("includeAudio"),a.getInt("rate"),a.getInt("channels"),a.getInt("audioBitrate"),Math.min(MAX_EXPORT_BYTES,a.getLong("maxBytes")));break;
                  case "video":
                    if(productionSession==null)throw new IOException("No active native encoder.");
                    productionSession.submitFrame(Base64.decode(encoded,Base64.DEFAULT),a.getInt("index"));break;
                  case "audio":
                    if(productionSession==null)throw new IOException("No active native encoder.");
                    productionSession.submitAudio(Base64.decode(encoded,Base64.DEFAULT),a.getInt("offset"));break;
                  case "finish":
                    if(productionSession==null)throw new IOException("No active native encoder.");
                    java.io.File movie=productionSession.finish();productionSession=null;
                    try(InputStream input=new java.io.FileInputStream(movie)){
                      byte[] bytes=readLimited(input,MAX_EXPORT_BYTES);
                      result.put("name","Sculta-sequence.mp4");result.put("mime","video/mp4");result.put("data",Base64.encodeToString(bytes,Base64.NO_WRAP));
                    }finally{movie.delete();}break;
                  default:throw new IOException("Unknown native media operation.");
                }
                productionPending.set(false);productionReply(requestId,true,result.toString());
              } catch(Exception error) {
                if(productionSession!=null){productionSession.cancel();productionSession=null;}
                productionPending.set(false);productionReply(requestId,false,String.valueOf(error.getMessage()));
              }
            }); }catch(RuntimeException e){productionPending.set(false);productionReply(requestId,false,"Native media executor unavailable.");}
        }

        @JavascriptInterface
        public void chooseProductionMedia() {
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/*","video/*","audio/*","application/octet-stream"});
                startActivityForResult(intent, REQUEST_PRODUCTION_MEDIA);
            });
        }

        @JavascriptInterface
        public void chooseAssetResource() {
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                startActivityForResult(intent, REQUEST_ASSET_RESOURCE);
            });
        }

        @JavascriptInterface
        public void chooseExternalProject() {
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                        "application/octet-stream", "application/json", "application/vnd.sculta.project+json"
                });
                startActivityForResult(intent, REQUEST_EXTERNAL_PROJECT);
            });
        }

        @JavascriptInterface
        public void chooseVoice() { chooseAudioFile(REQUEST_VOICE); }

        @JavascriptInterface
        public void chooseEffectsAudio() { chooseAudioFile(REQUEST_AUDIO); }

        private void chooseAudioFile(int request) {
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("audio/*");
                startActivityForResult(intent, request);
            });
        }

        @JavascriptInterface
        public void chooseTexture() { chooseImage(REQUEST_TEXTURE); }

        @JavascriptInterface
        public void chooseReference() { chooseImage(REQUEST_REFERENCE); }

        private void chooseImage(int request) {
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("image/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/png", "image/jpeg", "image/webp"});
                startActivityForResult(intent, request);
            });
        }

        private final ProjectTransfer project = new ProjectTransfer(MAX_EXPORT_BYTES,
                new java.io.File(getNoBackupFilesDir(), "project-transfer.part"));

        @JavascriptInterface
        public int startProject(String hash, int length) {
            return pendingExport == null ? project.begin(hash, length) : -1;
        }

        @JavascriptInterface
        public boolean addProject(String hash, int offset, String encoded) {
            if (encoded == null || encoded.length() > 349528) return false;
            try {
                return project.append(hash, offset, Base64.decode(encoded, Base64.NO_WRAP));
            } catch (IllegalArgumentException invalid) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean finishProject(String hash, String filename, String mimeType) {
            byte[] bytes = project.finish(hash);
            return bytes != null && chooseDestination(filename, mimeType, bytes);
        }

        private synchronized boolean chooseDestination(String filename, String mimeType, byte[] bytes) {
            if (pendingExport != null) return false;
            String pendingExportName = safeName(filename);
            String lower = pendingExportName.toLowerCase(java.util.Locale.ROOT);
            pendingProject = lower.endsWith(".scultaproject") || lower.endsWith(".scultabundle");
            pendingExport = bytes;
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType(mimeType == null || mimeType.isEmpty() ? "application/octet-stream" : mimeType);
                intent.putExtra(Intent.EXTRA_TITLE, pendingExportName);
                startActivityForResult(intent, REQUEST_EXPORT);
            });
            return true;
        }

        @JavascriptInterface
        public void saveExport(String filename, String mimeType, String base64) {
            try {
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                if (bytes.length > MAX_EXPORT_BYTES) {
                    notifyPage("onNativeSaveComplete", false, "Export exceeds the 25 MB mobile safety limit.");
                    return;
                }
                if (!chooseDestination(filename, mimeType, bytes))
                    notifyPage("onNativeSaveComplete", false, "Another save is pending.");
            } catch (IllegalArgumentException exception) {
                notifyPage("onNativeSaveComplete", false, "Could not decode the export data.");
            }
        }
    }

    private static String safeName(String name) {
        if (name == null || name.trim().isEmpty()) return "sculta-model";
        String base = name.replace('\\', '/');
        int slash = base.lastIndexOf('/');
        if (slash >= 0) base = base.substring(slash + 1);
        base = base.replaceAll("[^A-Za-z0-9._-]", "_");
        if (base.startsWith(".")) base = "sculta" + base;
        return base.length() > 100 ? base.substring(0, 100) : base;
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQUEST_WEB_FILE) {
            // The page waits for an answer even on cancel.
            if (webFileCallback != null) webFileCallback.onReceiveValue(
                    WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            webFileCallback = null;
            return;
        }
        if (resultCode != RESULT_OK || data == null || data.getData() == null) {
            if (requestCode == REQUEST_EXPORT) {
                pendingExport = null;
                notifyPage("onNativeSaveComplete", false, "Save cancelled.");
            }
            if (requestCode == REQUEST_PRODUCTION_MEDIA) notifyPage("onNativeProductionMediaError", false, "Media selection cancelled.");
            if (requestCode == REQUEST_ASSET_RESOURCE) notifyPage("onNativeAssetResourceError", false, "Resource selection cancelled.");
            return;
        }
        Uri uri = data.getData();
        if (requestCode == REQUEST_EXPORT) saveToUri(uri);
        else if (requestCode == REQUEST_IMPORT) importFromUri(uri);
        else if (requestCode == REQUEST_PRODUCTION_MEDIA) new Thread(() -> {
          try (InputStream input=getContentResolver().openInputStream(uri)) {
            if(input==null)throw new IOException("Could not open media.");
            byte[] bytes=readLimited(input,MAX_IMPORT_BYTES);
            String script="window.onNativeProductionMedia && window.onNativeProductionMedia("+JSONObject.quote(queryDisplayName(uri))+","+JSONObject.quote(Base64.encodeToString(bytes,Base64.NO_WRAP))+")";
            runOnUiThread(()->{if(webView!=null)webView.evaluateJavascript(script,null);});
          } catch(IOException|SecurityException error){notifyPage("onNativeProductionMediaError",false,error.getMessage());}
        }, "ScultaProductionMedia").start();
        else if (requestCode == REQUEST_ASSET_RESOURCE) new Thread(() -> {
            try (InputStream input = getContentResolver().openInputStream(uri)) {
                if (input == null) throw new IOException("Could not open resource.");
                byte[] bytes = readLimited(input, MAX_IMPORT_BYTES);
                String script = "window.onNativeAssetResource && window.onNativeAssetResource(" +
                    JSONObject.quote(Base64.encodeToString(bytes, Base64.NO_WRAP)) + ")";
                runOnUiThread(() -> { if (webView != null) webView.evaluateJavascript(script, null); });
            } catch (IOException | SecurityException error) { notifyPage("onNativeAssetResourceError", false, error.getMessage()); }
        }, "ScultaAssetResource").start();
        else if (requestCode == REQUEST_EXTERNAL_PROJECT) importExternalProjectFromUri(uri);
        else if (requestCode == REQUEST_TEXTURE || requestCode == REQUEST_REFERENCE)
            importTextureFromUri(uri, requestCode == REQUEST_REFERENCE);
        else if (requestCode == REQUEST_VOICE || requestCode == REQUEST_AUDIO) new Thread(() -> {
            try (InputStream input = getContentResolver().openInputStream(uri)) {
                if (input == null) throw new IOException("Could not open audio.");
                byte[] bytes = ImportFilePolicy.readLimited(input, 6 * 1024 * 1024, "Choose a WAV under 6 MiB.");
                String encoded = Base64.encodeToString(bytes, Base64.NO_WRAP);
                String callback = requestCode == REQUEST_AUDIO ? "onNativeEffectsAudio" : "onNativeVoice";
                String script = "window." + callback + " && window." + callback + "(" + JSONObject.quote(encoded) + ")";
                runOnUiThread(() -> {
                    if (webView != null) webView.evaluateJavascript(script, null);
                });
            } catch (IOException | SecurityException error) {
                notifyPage(requestCode == REQUEST_AUDIO ? "onNativeEffectsAudioError" : "onNativeVoiceError", false, error.getMessage());
            }
        }, "ScultaVoice").start();
    }

    private void productionReply(String id, boolean ok, String payload) {
        String script="window.onNativeProductionCodec && window.onNativeProductionCodec("+JSONObject.quote(id)+","+ok+","+JSONObject.quote(payload)+")";
        runOnUiThread(()->{if(webView!=null)webView.evaluateJavascript(script,null);});
    }

    private void saveToUri(Uri uri) {
        byte[] bytes = pendingExport;
        boolean project = pendingProject;
        pendingExport = null;
        if (bytes == null) {
            notifyPage("onNativeSaveComplete", false, "There is no pending export.");
            return;
        }
        // "wt" truncates: since Android 10 "w" can leave the tail of a longer old file behind.
        new Thread(() -> {
            try {
                if (project) {
                    new ProjectDocument() {
                        public InputStream read() throws IOException {
                            return getContentResolver().openInputStream(uri);
                        }
                        public OutputStream truncate() throws IOException {
                            return getContentResolver().openOutputStream(uri, "wt");
                        }
                    }.save(bytes);
                } else try (OutputStream output = getContentResolver().openOutputStream(uri, "wt")) {
                    if (output == null) throw new IOException("The selected destination could not be opened.");
                    output.write(bytes);
                    output.flush();
                }
            } catch (IOException | RuntimeException exception) {
                notifyPage("onNativeSaveComplete", false, "Save failed: " + exception.getMessage());
                return;
            }
            notifyPage("onNativeSaveComplete", true, "File saved successfully.");
        }, "ScultaSave").start();
    }

    private void importFromUri(Uri uri) {
        submitImport(uri, false);
    }

    private void importExternalProjectFromUri(Uri uri) {
        submitImport(uri, true);
    }

    private void submitImport(Uri uri, boolean external) {
        String callback = external ? "onNativeExternalProjectImport" : "onNativeImport";
        String failure = callback + "Error";
        boolean accepted = importJob.submit(() -> {
            String name = queryDisplayName(uri);
            if (external) {
                String lower = name.toLowerCase(java.util.Locale.ROOT);
                if (!(lower.endsWith(".scultaproject") || lower.endsWith(".scultabundle")))
                    throw new IOException("Choose a saved .scultaproject or .scultabundle source.");
            } else if (!ImportFilePolicy.supports(name)) {
                throw new IOException("Supported files: .scultaproject, .scultapg, .scultaasset, .sculta, .scultabrush, .scultaaddon, .scultabundle, .scultacache, .txt, .bvh, .fbx, .glb, .obj, and .stl.");
            }
            try (InputStream input = getContentResolver().openInputStream(uri)) {
                if (input == null) throw new IOException("The selected file could not be opened.");
                byte[] bytes = readLimited(input, external ? MAX_IMPORT_BYTES : ImportFilePolicy.byteLimit(name, MAX_IMPORT_BYTES));
                String mime = external ? null : getContentResolver().getType(uri);
                String lower = name.toLowerCase(java.util.Locale.ROOT);
                String payload;
                if (lower.endsWith(".scultaproject") || lower.endsWith(".scultabundle")) {
                    payload = new JSONObject().put("length", bytes.length)
                            .put("hash", ProjectTransfer.digest(bytes))
                            .put("token", incomingProject.stage(bytes)).toString();
                } else {
                    payload = JSONObject.quote(Base64.encodeToString(bytes, Base64.NO_WRAP));
                }
                String args = JSONObject.quote(name) + "," +
                        (external ? "" : JSONObject.quote(mime == null ? "application/octet-stream" : mime) + ",") +
                        payload;
                return "window." + callback + " && window." + callback + "(" + args + ");";
            }
        }, script -> {
            if (webView != null) webView.evaluateJavascript(script, null);
        }, error -> notifyPage(failure, false, error.getMessage()));
        if (!accepted) notifyPage(failure, false, "Wait for the current file import to finish.");
    }

    private void importTextureFromUri(Uri uri, boolean reference) {
        String callback = reference ? "onNativeReferenceImport" : "onNativeTextureImport";
        new Thread(() -> {
        try (InputStream input = getContentResolver().openInputStream(uri)) {
            if (input == null) throw new IOException("The selected image could not be opened.");
            byte[] bytes = ImportFilePolicy.readLimited(input, MAX_TEXTURE_BYTES, "The selected image exceeds the 12 MB texture limit.");
            if (reference) {
                android.graphics.BitmapFactory.Options bounds = new android.graphics.BitmapFactory.Options();
                bounds.inJustDecodeBounds = true;
                android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
                if (bounds.outWidth <= 0 || bounds.outHeight <= 0 ||
                        (long) bounds.outWidth * bounds.outHeight > 16000000L) {
                    throw new IOException("Choose a reference image up to 16 megapixels.");
                }
            }
            String mime = getContentResolver().getType(uri);
            if (!("image/png".equals(mime) || "image/jpeg".equals(mime) || "image/webp".equals(mime))) {
                throw new IOException("Choose a PNG, JPEG, or WebP image.");
            }
            String name = queryDisplayName(uri);
            String javascript = "window." + callback + " && window." + callback + "(" +
                    JSONObject.quote(name) + "," + JSONObject.quote(mime) + "," +
                    JSONObject.quote(Base64.encodeToString(bytes, Base64.NO_WRAP)) + ");";
            runOnUiThread(() -> { if (webView != null) webView.evaluateJavascript(javascript, null); });
        } catch (IOException | SecurityException exception) {
            notifyPage(callback + "Error", false, exception.getMessage());
        }
        }, "ScultaImage").start();
    }

    private byte[] readLimited(InputStream input, int maxBytes) throws IOException {
        return ImportFilePolicy.readLimited(input, maxBytes, "The selected file exceeds the 25 MB import limit.");
    }

    private String queryDisplayName(Uri uri) {
        try (Cursor cursor = getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (index >= 0) return cursor.getString(index);
            }
        } catch (Exception ignored) {
            // Use a deterministic fallback when the document provider omits display metadata.
        }
        return "imported-mesh.stl";
    }

    private void notifyPage(String function, boolean success, String message) {
        String javascript = "window." + function + " && window." + function + "(" + success + "," +
                JSONObject.quote(message == null ? "" : message) + ");";
        runOnUiThread(() -> {
            if (webView != null) webView.evaluateJavascript(javascript, null);
        });
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else new AlertDialog.Builder(this)
                .setTitle("Leave Sculta?")
                .setMessage("Work you have not saved as a project may be lost.")
                .setPositiveButton("Leave", (dialog, which) -> finish())
                .setNegativeButton("Stay", null)
                .show();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if(!productionClosing)productionEncoder.submit(()->{if(productionSession!=null){productionSession.cancel();productionSession=null;}});
        if (webView != null) {
            // Some WebViews do not forward a pointer cancel when their host
            // activity pauses. Release unfinished sculpt edits in the editor.
            webView.evaluateJavascript("window.scultaNativePaused=true;window.dispatchEvent(new Event('sculta-native-pause'))", null);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            // Do not pause global WebView timers: file chooser callbacks, the MCP
            // bridge, media and unrelated editor work have their own lifecycles.
            webView.evaluateJavascript("window.scultaNativePaused=false;window.dispatchEvent(new Event('sculta-native-resume'))", null);
        }
    }

    @Override
    protected void onDestroy() {
        aiClosed=true;
        aiConnection.disconnect();
        aiExecutor.shutdownNow();
        importJob.close();
        importExecutor.shutdownNow();
        surfaceEncoder.shutdownNow();
        productionClosing=true;
        productionEncoder.submit(()->{if(productionSession!=null){productionSession.cancel();productionSession=null;}});
        productionEncoder.shutdown();
        stopMcpTunnelInternal();
        for (CompletableFuture<String> future : pendingMcpRequests.values()) future.completeExceptionally(new IllegalStateException("Sculta activity closed."));
        pendingMcpRequests.clear();
        if (webView != null) {
            webView.removeJavascriptInterface("NativeBridge");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
