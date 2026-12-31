package tech.foundrylore.fxd;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Collections;

/** Shows the bundled web app in a WebView. Works offline. */
public class MainActivity extends Activity {
    // Reserved host, served from assets. Keep it: localStorage is tied to this origin.
    private static final String HOST = "appassets.androidplatform.net";
    private static final int PICK_FILE = 1;
    private static final int SAVE_FILE = 2;

    // WebView ignores blob downloads, so hand them to Android (Backup All, CSV, JSON).
    private static final String DOWNLOAD_HOOK =
        "(function(){if(window.fxdHooked)return;window.fxdHooked=true;"
        + "var click=HTMLAnchorElement.prototype.click;"
        + "HTMLAnchorElement.prototype.click=function(){"
        + "if(!this.download||this.href.indexOf('blob:')!==0)return click.call(this);"
        + "var name=this.download;"
        + "fetch(this.href).then(function(r){return r.blob()}).then(function(blob){"
        + "var reader=new FileReader();"
        + "reader.onload=function(){FxdAndroid.save(name,blob.type,String(reader.result).split(',')[1]||'')};"
        + "reader.readAsDataURL(blob)})}})()";

    private WebView web;
    private ValueCallback<Uri[]> filePicker;
    private byte[] pendingSave;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        setContentView(web);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        web.addJavascriptInterface(new Bridge(), "FxdAndroid");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                return HOST.equals(url.getHost()) ? asset(url.getPath()) : null;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (HOST.equals(url.getHost())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, url));
                } catch (ActivityNotFoundException e) {
                    toast("No app can open this link");
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                view.evaluateJavascript(DOWNLOAD_HOOK, null);
            }
        });

        // Also enables the confirm() and prompt() dialogs the app uses.
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePicker != null) filePicker.onReceiveValue(null);
                filePicker = callback;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("*/*");
                try {
                    startActivityForResult(intent, PICK_FILE);
                } catch (ActivityNotFoundException e) {
                    filePicker = null;
                    return false;
                }
                return true;
            }
        });

        web.loadUrl("https://" + HOST + "/index.html");
    }

    private WebResourceResponse asset(String path) {
        String file = path == null || path.length() <= 1 ? "index.html" : path.substring(1);
        String type = file.endsWith(".html") ? "text/html"
                : file.endsWith(".js") ? "text/javascript"
                : file.endsWith(".css") ? "text/css"
                : file.endsWith(".png") ? "image/png"
                : file.endsWith(".webmanifest") ? "application/manifest+json"
                : "application/octet-stream";
        try {
            return new WebResourceResponse(type, "UTF-8", getAssets().open("www/" + file));
        } catch (IOException e) {
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                    Collections.<String, String>emptyMap(), new ByteArrayInputStream(new byte[0]));
        }
    }

    private class Bridge {
        @JavascriptInterface
        public void save(final String name, final String mime, final String base64) {
            runOnUiThread(() -> {
                pendingSave = Base64.decode(base64, Base64.DEFAULT);
                String type = mime.isEmpty() ? "application/octet-stream" : mime.split(";")[0];
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(type)
                        .putExtra(Intent.EXTRA_TITLE, name);
                try {
                    startActivityForResult(intent, SAVE_FILE);
                } catch (ActivityNotFoundException e) {
                    toast("No file manager found");
                }
            });
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        Uri uri = resultCode == RESULT_OK && data != null ? data.getData() : null;
        if (requestCode == PICK_FILE && filePicker != null) {
            filePicker.onReceiveValue(uri == null ? null : new Uri[]{uri});
            filePicker = null;
        } else if (requestCode == SAVE_FILE) {
            if (uri != null && pendingSave != null) {
                try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                    out.write(pendingSave);
                    toast("File saved");
                } catch (IOException | RuntimeException e) {
                    toast("Save failed");
                }
            } else {
                toast("Not saved");
            }
            pendingSave = null;
        }
    }

    private void toast(String message) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
    }
}
