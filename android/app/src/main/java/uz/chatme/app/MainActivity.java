package uz.chatme.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.WebView;

import androidx.activity.EdgeToEdge;

import com.getcapacitor.BridgeActivity;

import uz.chatme.app.plugins.NativeCallRingtonePlugin;

public class MainActivity extends BridgeActivity {
    private static final String VIDEO_CALL_CHANNEL_ID = "video_calls_v2";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativeCallRingtonePlugin.class);
        super.onCreate(savedInstanceState);

        EdgeToEdge.enable(this);
        createVideoCallNotificationChannel();

        WebView webView = getBridge().getWebView();
        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);
    }

    private void createVideoCallNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;

        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        // Yangi channel ID eski custom ringtone channel sozlamalariga bog'lanmaydi.
        NotificationChannel channel = new NotificationChannel(
            VIDEO_CALL_CHANNEL_ID,
            "Video qo'ng'iroqlar",
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Kiruvchi video qo'ng'iroqlar");
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[]{0, 350, 180, 350});

        Uri systemRingtone = RingtoneManager.getActualDefaultRingtoneUri(
            this, RingtoneManager.TYPE_RINGTONE
        );
        if (systemRingtone == null) {
            systemRingtone = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        }
        AudioAttributes attributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        channel.setSound(systemRingtone, attributes);
        manager.createNotificationChannel(channel);
    }
}
