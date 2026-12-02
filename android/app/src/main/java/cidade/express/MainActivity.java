package cidade.express;

import android.os.Bundle;
import android.os.Build;
import android.content.Intent;
import android.net.Uri;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.annotation.Nullable;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

import java.util.regex.Pattern;

public class MainActivity extends BridgeActivity {
    private static final String APP_ORIGIN = "https://www.cidadeexpress.com.br";
    private static final Pattern SAFE_NOTIFICATION_ROUTE = Pattern.compile(
        "^/(?:support(?:/[0-9a-fA-F-]{36})?|messages(?:\\?thread=[0-9a-fA-F-]{36})?|team/whatsapp(?:\\?conversation=[0-9a-fA-F-]{36})?|returns|business/returns|admin/returns|admin/store-support|wallet|profile|orders(?:/[0-9a-fA-F-]{36})?|business/orders(?:/[0-9a-fA-F-]{36})?|business/integrations|admin/orders(?:/[0-9a-fA-F-]{36})?|driver/deliveries|support/developer)$");

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        registerPlugin(FCMBridgePlugin.class);
        super.onCreate(savedInstanceState);
        // Native channels must exist BEFORE any notification is posted by FCM.
        CidadeNotificationChannels.registerAll(this);

        // Android 15 força edge-to-edge para target SDK 35+. O viewport do
        // WebView precisa ser fisicamente reduzido para não deixar botões sob
        // as barras do sistema, inclusive no modo de navegação por 3 botões.
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);

        final WebView webView = getBridge().getWebView();
        if (webView == null) return;
        final View parent = (View) webView.getParent();
        webView.setPadding(0, 0, 0, 0);
        ViewCompat.setOnApplyWindowInsetsListener(parent, (view, insets) -> {
            Insets bars = insets.getInsets(
                WindowInsetsCompat.Type.statusBars()
                    | WindowInsetsCompat.Type.navigationBars()
                    | WindowInsetsCompat.Type.displayCutout());
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom);

            // O parent já aplicou as barras. Zerar somente esses insets evita
            // padding CSS duplicado e preserva IME/teclado para formulários.
            return new WindowInsetsCompat.Builder(insets)
                .setInsets(WindowInsetsCompat.Type.statusBars()
                    | WindowInsetsCompat.Type.navigationBars()
                    | WindowInsetsCompat.Type.displayCutout(), Insets.NONE)
                .build();
        });
        ViewCompat.requestApplyInsets(parent);
        final WebSettings webSettings = webView.getSettings();

        // Requisitos do Cloudflare Turnstile em WebView. O Capacitor ja
        // habilita JavaScript, mas estes valores explicitos evitam que uma
        // atualizacao do runtime ou do Android remova recursos necessarios.
        webSettings.setJavaScriptEnabled(true);
        webSettings.setDomStorageEnabled(true);
        webSettings.setAllowContentAccess(true);

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);

        // A janela ajusta a area util ao espaco acima da barra de navegacao.
        // Evita CSS e padding nativo aplicarem recuos duas vezes.
        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        controller.setAppearanceLightStatusBars(true);
        controller.setAppearanceLightNavigationBars(true);
        openNotificationRoute(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        openNotificationRoute(intent);
    }

    private void openNotificationRoute(Intent intent) {
        if (intent == null || getBridge() == null) return;
        String route = intent.getStringExtra("route");
        if (route == null) {
            Uri deepLink = intent.getData();
            if (deepLink != null && "https".equalsIgnoreCase(deepLink.getScheme())
                && "www.cidadeexpress.com.br".equalsIgnoreCase(deepLink.getHost())) {
                route = deepLink.getEncodedPath();
                if (deepLink.getEncodedQuery() != null) route += "?" + deepLink.getEncodedQuery();
            }
        }
        if (route == null || route.startsWith("//") || !SAFE_NOTIFICATION_ROUTE.matcher(route).matches()) return;
        final WebView webView = getBridge().getWebView();
        if (webView != null) {
            final String target = APP_ORIGIN + route;
            webView.post(() -> webView.loadUrl(target));
        }
        intent.removeExtra("route");
    }
}
