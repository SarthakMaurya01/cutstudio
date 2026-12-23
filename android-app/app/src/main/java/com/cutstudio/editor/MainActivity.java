package com.cutstudio.editor;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;

import java.io.OutputStream;

public class MainActivity extends AppCompatActivity {

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;

    private final ActivityResultLauncher<Intent> fileChooserLauncher =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                Uri[] results = null;
                if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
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
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(results);
                    filePathCallback = null;
                }
            });

    /** JS bridge: the editor sends finished videos here to save into Downloads. */
    public class AndroidBridge {
        @JavascriptInterface
        public void saveFile(String fileName, String base64Data, String mimeType) {
            try {
                byte[] bytes = Base64.decode(base64Data, Base64.DEFAULT);
                String name = (fileName == null || fileName.isEmpty()) ? "cutstudio-video.mp4" : fileName;
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, name);
                values.put(MediaStore.Downloads.MIME_TYPE, mimeType == null ? "video/mp4" : mimeType);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                }
                Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri != null) {
                    OutputStream out = getContentResolver().openOutputStream(uri);
                    if (out != null) {
                        out.write(bytes);
                        out.close();
                    }
                    runOnUiThread(() -> Toast.makeText(MainActivity.this,
                            "Saved to Downloads: " + name, Toast.LENGTH_LONG).show());
                }
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(MainActivity.this,
                        "Save failed: " + e.getMessage(), Toast.LENGTH_LONG).show());
            }
        }

        @JavascriptInterface
        public void toast(String message) {
            runOnUiThread(() -> Toast.makeText(MainActivity.this, message, Toast.LENGTH_SHORT).show());
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setUserAgentString(settings.getUserAgentString() + " CutStudioAndroid/1.0");

        webView.addJavascriptInterface(new AndroidBridge(), "CutStudioAndroid");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (url.startsWith("blob:") || url.startsWith("http://") || url.startsWith("https://")) {
                    if (!url.contains("android_asset")) {
                        // External links open in the system browser instead of breaking the editor
                        try {
                            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                            return true;
                        } catch (Exception ignored) {
                            return false;
                        }
                    }
                }
                return false;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                // Intercept blob downloads (exported videos) and route them to the Android bridge
                String script =
                    "(function(){" +
                    "  var origCreate = URL.createObjectURL;" +
                    "  window.__blobMap = window.__blobMap || {};" +
                    "  var oldCreate = URL.createObjectURL.bind(URL);" +
                    "  URL.createObjectURL = function(obj){ var u = oldCreate(obj); try{ window.__blobMap[u]=obj; }catch(e){} return u; };" +
                    "  document.addEventListener('click', function(e){" +
                    "    var a = e.target && e.target.closest ? e.target.closest('a[download]') : null;" +
                    "    if(!a) return;" +
                    "    var href = a.getAttribute('href') || '';" +
                    "    if(href.indexOf('blob:') !== 0) return;" +
                    "    e.preventDefault(); e.stopPropagation();" +
                    "    var blob = window.__blobMap && window.__blobMap[href];" +
                    "    var name = a.getAttribute('download') || 'cutstudio-video.mp4';" +
                    "    var doSave = function(b){" +
                    "      var reader = new FileReader();" +
                    "      reader.onload = function(){" +
                    "        var b64 = String(reader.result).split(',')[1] || '';" +
                    "        if(window.CutStudioAndroid){ window.CutStudioAndroid.saveFile(name, b64, b.type || 'video/mp4'); }" +
                    "      };" +
                    "      reader.readAsDataURL(b);" +
                    "    };" +
                    "    if(blob){ doSave(blob); }" +
                    "    else { fetch(href).then(function(r){return r.blob();}).then(doSave).catch(function(){}); }" +
                    "  }, true);" +
                    "})();";
                view.evaluateJavascript(script, null);
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> filePathCallback,
                                             FileChooserParams fileChooserParams) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                MainActivity.this.filePathCallback = filePathCallback;
                Intent intent = fileChooserParams.createIntent();
                try {
                    fileChooserLauncher.launch(intent);
                } catch (Exception e) {
                    return false;
                }
                return true;
            }
        });

        webView.loadUrl("file:///android_asset/www/index.html");
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }
}
