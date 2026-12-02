package cidade.express;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;

/**
 * Custom sound channels. Android 8+ locks the sound after channel creation,
 * so use a versioned ID whenever sound assets or routing changes.
 * FCM's channel_id MUST match these IDs.
 */
public final class CidadeNotificationChannels {
    private CidadeNotificationChannels() { }

    public static final String DEFAULT = "cidade_express_avisos";
    public static final String COURIER = "ce_sound_courier_delivery_v2";
    public static final String CUSTOMER = "ce_sound_customer_notification_v2";
    public static final String STORE_MESSAGE = "ce_sound_store_message_v2";
    public static final String STORE_NEW_ORDER = "ce_sound_store_new_order_v2";
    public static final String STORE_UPDATED = "ce_sound_store_order_updated_v2";
    public static final String STORE_CANCELLED = "ce_sound_store_order_cancelled_v2";
    public static final String STORE_COMPLETED = "ce_sound_store_order_completed_v2";

    public static String channelForSoundKey(String key) {
        if (key == null) return DEFAULT;
        switch (key) {
            case "courier_delivery":
            case "courier-delivery": return COURIER;
            case "customer_notification":
            case "customer-notification": return CUSTOMER;
            case "store_message":
            case "store-message": return STORE_MESSAGE;
            case "store_new_order":
            case "store-new-order": return STORE_NEW_ORDER;
            case "store_order_updated":
            case "store-order-updated": return STORE_UPDATED;
            case "store_order_cancelled":
            case "store-order-cancelled": return STORE_CANCELLED;
            case "store_order_completed":
            case "store-order-completed": return STORE_COMPLETED;
            default: return DEFAULT;
        }
    }

    private static void add(Context app, NotificationManager nm, String id, String title, int soundRes) {
        if (nm.getNotificationChannel(id) != null) return;
        NotificationChannel c = new NotificationChannel(id, title, NotificationManager.IMPORTANCE_HIGH);
        c.setDescription("Avisos específicos do Cidade Express com áudio personalizado");
        c.enableVibration(true);
        Uri sound = Uri.parse("android.resource://" + app.getPackageName() + "/" + soundRes);
        AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        c.setSound(sound, attrs);
        nm.createNotificationChannel(c);
    }

    public static void registerAll(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        // Keep the legacy default channel for older backend messages.
        if (nm.getNotificationChannel(DEFAULT) == null) {
            NotificationChannel legacy = new NotificationChannel(DEFAULT, "Avisos gerais Cidade Express", NotificationManager.IMPORTANCE_HIGH);
            legacy.enableVibration(true);
            nm.createNotificationChannel(legacy);
        }
        add(context, nm, COURIER, "Entregador • Nova corrida", R.raw.ce_courier_delivery);
        add(context, nm, CUSTOMER, "Cliente • Atualizações", R.raw.ce_customer_notification);
        add(context, nm, STORE_MESSAGE, "Loja • Mensagem", R.raw.ce_store_message);
        add(context, nm, STORE_NEW_ORDER, "Loja • Novo pedido", R.raw.ce_store_new_order);
        add(context, nm, STORE_UPDATED, "Loja • Pedido atualizado", R.raw.ce_store_order_updated);
        add(context, nm, STORE_CANCELLED, "Loja • Pedido cancelado", R.raw.ce_store_order_cancelled);
        add(context, nm, STORE_COMPLETED, "Loja • Pedido concluído", R.raw.ce_store_order_completed);
    }
}
