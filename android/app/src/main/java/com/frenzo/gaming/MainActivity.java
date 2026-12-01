package com.frenzo.gaming;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewAssetLoader;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends AppCompatActivity {
    private static final String PREFS = "frenzo_prefs";
    private static final String KEY_SERVER = "server_url";
    private static final String DEFAULT_SERVER = "http://10.0.2.2:4000";
    private static final String BUNDLED_APP_URL = "https://appassets.androidplatform.net/index.html";

    private WebView webView;
    private FrameLayout rootContainer;
    private View customFullscreenView;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private boolean isImmersiveFullscreen = false;
    private ValueCallback<Uri[]> fileCallback;
    private PermissionRequest pendingWebPerm;

    private final ActivityResultLauncher<Intent> filePickerLauncher =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                if (fileCallback == null) return;
                Uri[] results = null;
                if (result.getResultCode() == RESULT_OK && result.getData() != null) {
                    Intent data = result.getData();
                    if (data.getClipData() != null) {
                        int count = data.getClipData().getItemCount();
                        results = new Uri[count];
                        for (int i = 0; i < count; i++) {
                            results[i] = data.getClipData().getItemAt(i).getUri();
                        }
                    } else if (data.getData() != null) {
                        results = new Uri[]{data.getData()};
                    }
                }
                fileCallback.onReceiveValue(results);
                fileCallback = null;
            });

    private final ActivityResultLauncher<String[]> permLauncher =
            registerForActivityResult(new ActivityResultContracts.RequestMultiplePermissions(), grants -> {
                if (pendingWebPerm != null) {
                    boolean allGranted = true;
                    for (Boolean g : grants.values()) {
                        if (!Boolean.TRUE.equals(g)) allGranted = false;
                    }
                    if (allGranted) pendingWebPerm.grant(pendingWebPerm.getResources());
                    else pendingWebPerm.deny();
                    pendingWebPerm = null;
                }
            });

    private final class AndroidBridge {
        @JavascriptInterface
        public void setFullscreen(boolean enabled) {
            runOnUiThread(() -> applyImmersiveMode(enabled));
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }

        rootContainer = new FrameLayout(this);
        rootContainer.setBackgroundColor(0xFF07090F);

        webView = new WebView(this);
        webView.setBackgroundColor(0xFF07090F);
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        rootContainer.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
        setContentView(rootContainer);

        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String serverUrl = prefs.getString(KEY_SERVER, DEFAULT_SERVER);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        settings.setUserAgentString(settings.getUserAgentString() + " FrenzoAndroid/1.0");

        webView.addJavascriptInterface(new AndroidBridge(), "FrenzoAndroid");

        WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
                .addPathHandler("/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if ("appassets.androidplatform.net".equals(uri.getHost())) {
                    WebResourceResponse resp = assetLoader.shouldInterceptRequest(uri);
                    if (resp != null) return resp;
                    // SPA fallback: route any extensionless path cleanly to bundled index.html
                    String path = uri.getPath();
                    if (path == null || !path.contains(".")) {
                        return assetLoader.shouldInterceptRequest(Uri.parse(BUNDLED_APP_URL));
                    }
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if ("appassets.androidplatform.net".equals(uri.getHost())) {
                    return false;
                }
                if ("http".equals(uri.getScheme()) || "https".equals(uri.getScheme())) {
                    return false;
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                String js = "if (!localStorage.getItem('frenzo_server_url')) {" +
                        "window.FRENZO_API_BASE = " + org.json.JSONObject.quote(serverUrl) + ";" +
                        "}";
                view.evaluateJavascript(js, null);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && !BUNDLED_APP_URL.equals(request.getUrl().toString())) {
                    view.loadUrl(BUNDLED_APP_URL);
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customFullscreenView != null) {
                    onHideCustomView();
                }
                customFullscreenView = view;
                customViewCallback = callback;
                rootContainer.addView(customFullscreenView, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                ));
                webView.setVisibility(View.GONE);
                applyImmersiveMode(true);
            }

            @Override
            public void onHideCustomView() {
                if (customFullscreenView == null) return;
                rootContainer.removeView(customFullscreenView);
                customFullscreenView = null;
                if (customViewCallback != null) {
                    customViewCallback.onCustomViewHidden();
                    customViewCallback = null;
                }
                webView.setVisibility(View.VISIBLE);
                applyImmersiveMode(false);
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                fileCallback = callback;
                Intent intent = params.createIntent();
                filePickerLauncher.launch(intent);
                return true;
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                List<String> needed = new ArrayList<>();
                for (String res : request.getResources()) {
                    if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res) &&
                            ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                        needed.add(Manifest.permission.CAMERA);
                    }
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res) &&
                            ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                        needed.add(Manifest.permission.RECORD_AUDIO);
                    }
                }
                if (needed.isEmpty()) {
                    request.grant(request.getResources());
                } else {
                    pendingWebPerm = request;
                    permLauncher.launch(needed.toArray(new String[0]));
                }
            }
        });

        requestStartupPermissions();

        // Always load bundled FRENZO UI natively from inside APK -> zero "Page View Not Found" errors
        webView.loadUrl(BUNDLED_APP_URL);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (customFullscreenView != null) {
                    webView.getWebChromeClient().onHideCustomView();
                    return;
                }
                if (isImmersiveFullscreen) {
                    webView.evaluateJavascript(
                            "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));",
                            null
                    );
                    applyImmersiveMode(false);
                    return;
                }
                if (webView.canGoBack()) webView.goBack();
                else promptServerOrExit(prefs);
            }
        });
    }

    private void applyImmersiveMode(boolean enable) {
        isImmersiveFullscreen = enable;
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), rootContainer);
        if (enable) {
            WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
            controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            controller.hide(WindowInsetsCompat.Type.systemBars());
        } else {
            WindowCompat.setDecorFitsSystemWindows(getWindow(), true);
            controller.show(WindowInsetsCompat.Type.systemBars());
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
        if (isImmersiveFullscreen) applyImmersiveMode(true);
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            rootContainer.removeView(webView);
            webView.destroy();
        }
        super.onDestroy();
    }

    private void requestStartupPermissions() {
        List<String> reqs = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 33 &&
                ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            reqs.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (!reqs.isEmpty()) {
            permLauncher.launch(reqs.toArray(new String[0]));
        }
    }

    private void promptServerOrExit(SharedPreferences prefs) {
        EditText input = new EditText(this);
        input.setText(prefs.getString(KEY_SERVER, DEFAULT_SERVER));
        new AlertDialog.Builder(this)
                .setTitle("FRENZO Server URL or Exit")
                .setMessage("Update FRENZO backend URL (e.g. http://192.168.1.10:4000) or exit:")
                .setView(input)
                .setPositiveButton("Save & Reload", (d, w) -> {
                    String nextUrl = input.getText().toString().trim().replaceAll("/+$", "");
                    prefs.edit().putString(KEY_SERVER, nextUrl).apply();
                    webView.evaluateJavascript(
                            "localStorage.setItem('frenzo_server_url', " + org.json.JSONObject.quote(nextUrl) + "); location.reload();",
                            null
                    );
                })
                .setNegativeButton("Exit App", (d, w) -> finish())
                .setNeutralButton("Cancel", null)
                .show();
    }
}
