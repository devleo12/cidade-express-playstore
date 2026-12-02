package cidade.express;

import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

/** Android receives notification payloads in the background automatically.
 * When foregrounded, display one local notification so the event is visible. */
public class CidadeFirebaseMessagingService extends FirebaseMessagingService {
    @Override public void onMessageReceived(RemoteMessage message) {
        // Notification+data messages are dispatched here when app is foreground.
        // In background Android displays the FCM notification using channel_id.
        // Support data-only payloads too, without showing two notifications.
        if (message.getNotification() == null && message.getData().isEmpty()) return;
        if (!getSharedPreferences("ce_push", Context.MODE_PRIVATE).getBoolean("push_enabled", false)) return;
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) return;
        String title = message.getNotification() == null ? message.getData().get("title") : message.getNotification().getTitle();
        String body = message.getNotification() == null ? message.getData().get("body") : message.getNotification().getBody();
        CidadeNotificationChannels.registerAll(this);
        String channelId = CidadeNotificationChannels.channelForSoundKey(message.getData().get("soundKey"));
        Intent intent = new Intent(this, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        String route = message.getData().get("route");
        if (route != null) intent.putExtra("route", route);
        // Stable id per backend event prevents duplicate notification cards.
        String eventId = message.getData().get("notificationId");
        int notificationId = eventId != null && !eventId.isEmpty() ? (eventId.hashCode() & 0x7fffffff) :
            (int)(System.currentTimeMillis() % Integer.MAX_VALUE);
        PendingIntent pending = PendingIntent.getActivity(this, notificationId, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder n = new NotificationCompat.Builder(this, channelId)
          .setSmallIcon(R.drawable.ic_notification)
          .setColor(ContextCompat.getColor(this, R.color.notification_accent))
          .setContentTitle(title == null ? "Cidade Express" : title)
          .setContentText(body == null ? "Você recebeu uma atualização." : body)
          .setAutoCancel(true).setContentIntent(pending)
          .setPriority(NotificationCompat.PRIORITY_HIGH);
        NotificationManager manager = (NotificationManager)getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) {
          manager.notify(notificationId, n.build());
        }
    }
    @Override public void onNewToken(String token) {
        // Token is associated with the authenticated Supabase user by the Capacitor bridge.
        // Never send token with an unauthenticated request here.
        getSharedPreferences("ce_push", Context.MODE_PRIVATE).edit().putString("latest_fcm_token", token).apply();
    }
}
