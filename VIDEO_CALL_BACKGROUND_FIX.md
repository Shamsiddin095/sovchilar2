# Video call ringtone and background delivery fix

## Changes
- Removed the extra bundled `video-call-ringtone.wav` loop.
- Android foreground incoming calls now use the handset's currently selected system ringtone through the `NativeCallRingtone` Capacitor plugin.
- Ringtone stops on accept, remote media/connection, decline, timeout, call end, app background, and when another device accepts/declines the same call.
- Added the native Android `video_calls_v2` notification channel. It uses the system default ringtone URI and vibration.
- The server sends a high-priority FCM notification for every incoming call, with a 45-second TTL, caller ID, conversation ID, and call ID.
- When the app resumes or the user taps the FCM notification, Socket.IO asks the server for the still-pending incoming call. Expired/accepted calls are not re-opened.
- Other signed-in devices stop ringing when one device accepts or declines.

## Required deployment settings
- Server environment: `FIREBASE_SERVICE_ACCOUNT` must contain the Firebase Admin service-account JSON for the same Firebase project as Android `google-services.json`.
- Each Android installation must grant notification permission and register/sync its FCM token while signed in.
- Deploy the updated `server.js` to Vercel and install a new Android APK containing the native plugin.

## Android behavior limits
- App backgrounded or removed from the recent-apps screen: FCM can show the incoming-call notification while internet and Google Play services are available.
- Android Settings > Apps > Force stop: Android blocks FCM delivery until the user manually opens the app again. This cannot be bypassed by app code.
- Notification permission disabled, Do Not Disturb, battery/network restrictions, or disabled notification channel can suppress or delay sound/alerts.

## Build
```bash
npm ci
npm run build:client
npx cap sync android
cd android
./gradlew.bat assembleDebug
```

The archive includes the updated manually-synced web assets and custom Android plugin. A fresh APK must be built on the developer machine because the build runner did not have network access to retrieve the Gradle distribution.
