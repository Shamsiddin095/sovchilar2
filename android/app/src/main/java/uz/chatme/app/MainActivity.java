package uz.chatme.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebView;

import androidx.activity.EdgeToEdge;

import com.getcapacitor.BridgeActivity;

import uz.chatme.app.plugins.NativeCallRingtonePlugin;

public class MainActivity extends BridgeActivity {
    private static final String VIDEO_CALL_CHANNEL_ID = "video_calls_v2";
    private static final int MEDIA_PERMISSION_REQUEST_CODE = 1001;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativeCallRingtonePlugin.class);
        super.onCreate(savedInstanceState);

        EdgeToEdge.enable(this);
        createVideoCallNotificationChannel();
        requestStartMediaPermissions();

        WebView webView = getBridge().getWebView();
        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    java.util.ArrayList<String> allowed = new java.util.ArrayList<>();
                    for (String resource : request.getResources()) {
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) {
                            if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                                allowed.add(resource);
                            }
                        } else if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) {
                            if (checkSelfPermission(android.Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                                allowed.add(resource);
                            }
                        } else {
                            allowed.add(resource);
                        }
                    }

                    if (allowed.isEmpty()) {
                        request.deny();
                    } else {
                        request.grant(allowed.toArray(new String[0]));
                    }
                });
            }
        });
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

    private void requestStartMediaPermissions() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;

        boolean cameraGranted = checkSelfPermission(android.Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
        boolean audioGranted = checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;

        if (!cameraGranted || !audioGranted) {
            java.util.ArrayList<String> permissions = new java.util.ArrayList<>();
            if (!cameraGranted) permissions.add(android.Manifest.permission.CAMERA);
            if (!audioGranted) permissions.add(android.Manifest.permission.RECORD_AUDIO);
            requestPermissions(permissions.toArray(new String[0]), MEDIA_PERMISSION_REQUEST_CODE);
        }
    }
}
