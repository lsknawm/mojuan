package com.mojuan.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

public class MainActivity extends Activity {
    public static final String DEFAULT_SERVER_URL = "http://8.133.177.164:3001/";
    private static final String PREFS_NAME = "mojuan_prefs";
    private static final String KEY_SERVER_URL = "server_url";
    private static final int FILE_CHOOSER_REQUEST_CODE = 1001;

    private FrameLayout rootLayout;
    private WebView webView;
    private ProgressBar progressBar;
    private LinearLayout errorOverlay;
    private TextView errorDetailText;

    private ValueCallback<Uri[]> filePathCallback;
    private long lastBackPressMs = 0L;
    private boolean mainFrameError = false;
    private WebView printWebView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        rootLayout = new FrameLayout(this);
        applyThemeSurfaceColor();
        setupEdgeToEdgeInsets();

        webView = new WebView(this);
        FrameLayout.LayoutParams webParams = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        );
        rootLayout.addView(webView, webParams);

        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setMax(100);
        progressBar.setVisibility(View.GONE);
        int barHeightPx = dp(2.5f);
        FrameLayout.LayoutParams barParams = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            barHeightPx,
            Gravity.TOP
        );
        rootLayout.addView(progressBar, barParams);

        errorOverlay = buildErrorOverlay();
        errorOverlay.setVisibility(View.GONE);
        rootLayout.addView(errorOverlay, webParams);

        setContentView(rootLayout);
        configureWebView();

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(getServerUrl());
        }
    }

    private void applyThemeSurfaceColor() {
        int nightMode = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        boolean isDark = nightMode == Configuration.UI_MODE_NIGHT_YES;
        rootLayout.setBackgroundColor(Color.parseColor(isDark ? "#0F1115" : "#F9FAFB"));
    }

    private void setupEdgeToEdgeInsets() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            rootLayout.setOnApplyWindowInsetsListener((v, insets) -> {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsets.CONSUMED;
            });
        } else {
            rootLayout.setFitsSystemWindows(true);
        }
    }

    private LinearLayout buildErrorOverlay() {
        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setGravity(Gravity.CENTER);
        int pad = dp(28);
        container.setPadding(pad, pad, pad, pad);

        int nightMode = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        boolean isDark = nightMode == Configuration.UI_MODE_NIGHT_YES;
        container.setBackgroundColor(Color.parseColor(isDark ? "#0F1115" : "#F9FAFB"));

        TextView badge = new TextView(this);
        badge.setText("墨");
        badge.setTextColor(Color.WHITE);
        badge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 24);
        badge.setTypeface(Typeface.DEFAULT_BOLD);
        badge.setGravity(Gravity.CENTER);
        badge.setBackgroundColor(Color.parseColor("#2563EB"));
        LinearLayout.LayoutParams badgeParams = new LinearLayout.LayoutParams(dp(56), dp(56));
        badgeParams.bottomMargin = dp(16);
        container.addView(badge, badgeParams);

        TextView title = new TextView(this);
        title.setText("无法连接到墨卷服务器");
        title.setTextColor(Color.parseColor(isDark ? "#F3F4F6" : "#111827"));
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setGravity(Gravity.CENTER);
        container.addView(title);

        errorDetailText = new TextView(this);
        errorDetailText.setText("请检查手机网络或确认服务是否正常运行");
        errorDetailText.setTextColor(Color.parseColor(isDark ? "#9CA3AF" : "#6B7280"));
        errorDetailText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        errorDetailText.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams detailParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        detailParams.topMargin = dp(8);
        detailParams.bottomMargin = dp(24);
        container.addView(errorDetailText, detailParams);

        LinearLayout btnRow = new LinearLayout(this);
        btnRow.setOrientation(LinearLayout.HORIZONTAL);
        btnRow.setGravity(Gravity.CENTER);

        Button retryBtn = new Button(this);
        retryBtn.setText("重新加载");
        retryBtn.setTextColor(Color.WHITE);
        retryBtn.setBackgroundColor(Color.parseColor("#2563EB"));
        retryBtn.setPadding(dp(20), dp(10), dp(20), dp(10));
        retryBtn.setOnClickListener(v -> reloadApp());

        Button configBtn = new Button(this);
        configBtn.setText("修改地址");
        configBtn.setPadding(dp(18), dp(10), dp(18), dp(10));
        LinearLayout.LayoutParams cfgParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        cfgParams.leftMargin = dp(12);
        configBtn.setOnClickListener(v -> showEditServerDialog());

        btnRow.addView(retryBtn);
        btnRow.addView(configBtn, cfgParams);
        container.addView(btnRow);

        return container;
    }

    @SuppressWarnings("SetJavaScriptEnabled")
    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(new MoJuanBridge(), "MoJuanAndroid");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                mainFrameError = false;
                if (errorOverlay != null) {
                    errorOverlay.setVisibility(View.GONE);
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
                if ("http".equals(scheme) || "https".equals(scheme)) {
                    Uri serverUri = Uri.parse(getServerUrl());
                    String serverHost = serverUri.getHost() != null ? serverUri.getHost() : "";
                    String targetHost = uri.getHost() != null ? uri.getHost() : "";
                    if (serverHost.equalsIgnoreCase(targetHost)) {
                        return false;
                    }
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (ActivityNotFoundException ignored) {
                    Toast.makeText(MainActivity.this, "未找到可打开该链接的应用", Toast.LENGTH_SHORT).show();
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (!mainFrameError && errorOverlay != null) {
                    errorOverlay.setVisibility(View.GONE);
                }
                injectPrintBridge();
                CookieManager.getInstance().flush();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    mainFrameError = true;
                    String desc = error != null && error.getDescription() != null
                        ? error.getDescription().toString()
                        : "网络连接失败";
                    if (errorDetailText != null) {
                        errorDetailText.setText("当前地址：" + getServerUrl() + "\n原因：" + desc);
                    }
                    if (errorOverlay != null) {
                        errorOverlay.setVisibility(View.VISIBLE);
                    }
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (progressBar == null) return;
                if (newProgress >= 100) {
                    progressBar.setVisibility(View.GONE);
                } else {
                    if (progressBar.getVisibility() != View.VISIBLE) {
                        progressBar.setVisibility(View.VISIBLE);
                    }
                    progressBar.setProgress(newProgress);
                }
            }

            @Override
            public boolean onShowFileChooser(
                WebView webView,
                ValueCallback<Uri[]> filePathCallback,
                FileChooserParams fileChooserParams
            ) {
                if (MainActivity.this.filePathCallback != null) {
                    MainActivity.this.filePathCallback.onReceiveValue(null);
                }
                MainActivity.this.filePathCallback = filePathCallback;

                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                String[] acceptTypes = fileChooserParams != null ? fileChooserParams.getAcceptTypes() : null;
                if (acceptTypes != null && acceptTypes.length == 1 && !acceptTypes[0].trim().isEmpty()) {
                    intent.setType(acceptTypes[0].trim());
                } else {
                    intent.setType("*/*");
                }
                if (fileChooserParams != null
                    && fileChooserParams.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }

                try {
                    startActivityForResult(
                        Intent.createChooser(intent, "选择文件"),
                        FILE_CHOOSER_REQUEST_CODE
                    );
                } catch (ActivityNotFoundException e) {
                    MainActivity.this.filePathCallback = null;
                    Toast.makeText(MainActivity.this, "未找到文件选择器", Toast.LENGTH_SHORT).show();
                    return false;
                }
                return true;
            }
        });

        webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
            if (url != null && (url.startsWith("http://") || url.startsWith("https://"))) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                } catch (ActivityNotFoundException ignored) {
                    Toast.makeText(MainActivity.this, "请长按或使用浏览器下载该文件", Toast.LENGTH_SHORT).show();
                }
            } else {
                Toast.makeText(MainActivity.this, "提示：导出文件建议在系统浏览器中保存", Toast.LENGTH_SHORT).show();
            }
        });
    }

    private void injectPrintBridge() {
        String js =
            "(function(){" +
            "if(!window.MoJuanAndroid||window.__mojuanPrintPatched)return;" +
            "window.__mojuanPrintPatched=true;" +
            "window.print=function(){window.MoJuanAndroid.printPage();};" +
            "try{" +
            "var origCreate=document.createElement.bind(document);" +
            "document.createElement=function(tag,opts){" +
            "var el=origCreate(tag,opts);" +
            "if(String(tag).toLowerCase()==='iframe'){" +
            "el.addEventListener('load',function(){" +
            "try{" +
            "if(el.contentWindow&&el.contentWindow.document){" +
            "el.contentWindow.print=function(){" +
            "var html='<!DOCTYPE html>'+el.contentWindow.document.documentElement.outerHTML;" +
            "window.MoJuanAndroid.printHtml(html);" +
            "};" +
            "}" +
            "}catch(_){}" +
            "});" +
            "}" +
            "return el;" +
            "};" +
            "}catch(_){}" +
            "})();";
        webView.evaluateJavascript(js, null);
    }

    private class MoJuanBridge {
        @JavascriptInterface
        public void printPage() {
            runOnUiThread(() -> {
                PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                if (pm == null) return;
                PrintDocumentAdapter adapter = webView.createPrintDocumentAdapter("墨卷_MoJuan");
                pm.print("墨卷_MoJuan", adapter, new PrintAttributes.Builder().build());
            });
        }

        @JavascriptInterface
        public void printHtml(String html) {
            if (html == null || html.isEmpty()) {
                printPage();
                return;
            }
            runOnUiThread(() -> {
                if (printWebView != null) {
                    printWebView.destroy();
                }
                printWebView = new WebView(MainActivity.this);
                WebSettings ws = printWebView.getSettings();
                ws.setJavaScriptEnabled(true);
                ws.setAllowFileAccess(true);
                ws.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
                printWebView.setWebViewClient(new WebViewClient() {
                    @Override
                    public void onPageFinished(WebView view, String url) {
                        PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                        if (pm != null && printWebView != null) {
                            PrintDocumentAdapter adapter = printWebView.createPrintDocumentAdapter("墨卷_A4试卷");
                            pm.print("墨卷_A4试卷", adapter, new PrintAttributes.Builder().build());
                        }
                    }
                });
                printWebView.loadDataWithBaseURL(getServerUrl(), html, "text/html", "UTF-8", null);
            });
        }
    }

    private String getServerUrl() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        String saved = prefs.getString(KEY_SERVER_URL, DEFAULT_SERVER_URL);
        if (saved == null || saved.trim().isEmpty()) {
            return DEFAULT_SERVER_URL;
        }
        return saved.trim();
    }

    private void saveServerUrl(String url) {
        String clean = url == null ? "" : url.trim();
        if (clean.isEmpty()) {
            clean = DEFAULT_SERVER_URL;
        }
        if (!clean.startsWith("http://") && !clean.startsWith("https://")) {
            clean = "http://" + clean;
        }
        getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .edit()
            .putString(KEY_SERVER_URL, clean)
            .apply();
    }

    private void reloadApp() {
        mainFrameError = false;
        if (errorOverlay != null) {
            errorOverlay.setVisibility(View.GONE);
        }
        webView.loadUrl(getServerUrl());
    }

    private void showEditServerDialog() {
        EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setText(getServerUrl());
        input.setSelection(input.getText().length());

        FrameLayout wrapper = new FrameLayout(this);
        int padH = dp(20);
        int padV = dp(8);
        wrapper.setPadding(padH, padV, padH, 0);
        wrapper.addView(input);

        new AlertDialog.Builder(this)
            .setTitle("服务器地址")
            .setView(wrapper)
            .setNegativeButton("取消", null)
            .setNeutralButton("恢复默认", (d, w) -> {
                saveServerUrl(DEFAULT_SERVER_URL);
                reloadApp();
            })
            .setPositiveButton("确定并连接", (d, w) -> {
                saveServerUrl(input.getText().toString());
                reloadApp();
            })
            .show();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER_REQUEST_CODE) {
            if (filePathCallback == null) return;
            Uri[] results = null;
            if (resultCode == Activity.RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    int count = data.getClipData().getItemCount();
                    results = new Uri[count];
                    for (int i = 0; i < count; i++) {
                        results[i] = data.getClipData().getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    results = new Uri[] { data.getData() };
                }
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        long now = System.currentTimeMillis();
        if (now - lastBackPressMs < 2000L) {
            super.onBackPressed();
            return;
        }
        lastBackPressMs = now;
        Toast.makeText(this, "再按一次退出墨卷", Toast.LENGTH_SHORT).show();
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applyThemeSurfaceColor();
    }

    @Override
    protected void onDestroy() {
        if (printWebView != null) {
            printWebView.destroy();
            printWebView = null;
        }
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private int dp(float val) {
        return Math.round(
            TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                val,
                getResources().getDisplayMetrics()
            )
        );
    }
}
