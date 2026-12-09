package dev.sculta.mobile;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.util.Log;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.provider.OpenableColumns;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Collections;

public final class MainActivity extends Activity {
    private static final String TAG = "ScultaMobile";
    private static final int REQUEST_IMPORT = 4101;
    private static final int REQUEST_EXPORT = 4102;
    private static final int MAX_IMPORT_BYTES = 25 * 1024 * 1024;
    private static final int MAX_EXPORT_BYTES = 25 * 1024 * 1024;
    private static final String APP_HOST = "appassets.androidplatform.net";

    private WebView webView;
    private byte[] pendingExport;
    private String pendingExportName;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Window window = getWindow();
        window.setStatusBarColor(0xFF101417);
        window.setNavigationBarColor(0xFF101417);
        window.getDecorView().setSystemUiVisibility(0);

        webView = new WebView(this);
        webView.setBackgroundColor(0xFF101417);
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

    private final class AndroidBridge {
        @JavascriptInterface
        public void chooseImport() {
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                        "model/gltf-binary", "model/stl", "application/octet-stream", "text/plain"
                });
                startActivityForResult(intent, REQUEST_IMPORT);
            });
        }

        @JavascriptInterface
        public void saveExport(String filename, String mimeType, String base64) {
            try {
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                if (bytes.length > MAX_EXPORT_BYTES) {
                    notifyPage("onNativeSaveComplete", false, "Export exceeds the 25 MB mobile safety limit.");
                    return;
                }
                pendingExport = bytes;
                pendingExportName = safeName(filename);
                runOnUiThread(() -> {
                    Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType(mimeType == null || mimeType.isEmpty() ? "application/octet-stream" : mimeType);
                    intent.putExtra(Intent.EXTRA_TITLE, pendingExportName);
                    startActivityForResult(intent, REQUEST_EXPORT);
                });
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
        if (resultCode != RESULT_OK || data == null || data.getData() == null) {
            if (requestCode == REQUEST_EXPORT) {
                pendingExport = null;
                pendingExportName = null;
                notifyPage("onNativeSaveComplete", false, "Save cancelled.");
            }
            return;
        }
        Uri uri = data.getData();
        if (requestCode == REQUEST_EXPORT) saveToUri(uri);
        else if (requestCode == REQUEST_IMPORT) importFromUri(uri);
    }

    private void saveToUri(Uri uri) {
        byte[] bytes = pendingExport;
        pendingExport = null;
        pendingExportName = null;
        if (bytes == null) {
            notifyPage("onNativeSaveComplete", false, "There is no pending export.");
            return;
        }
        try (OutputStream output = getContentResolver().openOutputStream(uri, "w")) {
            if (output == null) throw new IOException("The selected destination could not be opened.");
            output.write(bytes);
            output.flush();
            notifyPage("onNativeSaveComplete", true, "File saved successfully.");
        } catch (IOException exception) {
            notifyPage("onNativeSaveComplete", false, "Save failed: " + exception.getMessage());
        }
    }

    private void importFromUri(Uri uri) {
        try (InputStream input = getContentResolver().openInputStream(uri)) {
            if (input == null) throw new IOException("The selected file could not be opened.");
            byte[] bytes = readLimited(input, MAX_IMPORT_BYTES);
            String name = queryDisplayName(uri);
            String lower = name.toLowerCase();
            if (!(lower.endsWith(".glb") || lower.endsWith(".obj") || lower.endsWith(".stl") || lower.endsWith(".sculta") || lower.endsWith(".txt"))) {
                throw new IOException("Supported files: .sculta, .txt, .glb, .obj, and .stl.");
            }
            String mime = getContentResolver().getType(uri);
            String script = "window.onNativeImport && window.onNativeImport(" +
                    JSONObject.quote(name) + "," + JSONObject.quote(mime == null ? "application/octet-stream" : mime) + "," +
                    JSONObject.quote(Base64.encodeToString(bytes, Base64.NO_WRAP)) + ");";
            webView.post(() -> webView.evaluateJavascript(script, null));
        } catch (IOException exception) {
            notifyPage("onNativeImportError", false, exception.getMessage());
        }
    }

    private byte[] readLimited(InputStream input, int maxBytes) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int count;
        while ((count = input.read(buffer)) != -1) {
            if (output.size() + count > maxBytes) throw new IOException("The selected file exceeds the 25 MB import limit.");
            output.write(buffer, 0, count);
        }
        return output.toByteArray();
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
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.removeJavascriptInterface("NativeBridge");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
