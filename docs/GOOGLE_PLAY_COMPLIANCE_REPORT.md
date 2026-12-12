# Google Play privacy and security readiness report

**Project:** Sovchilar (`uz.chatme.app`)  
**Review date:** 12-dekabr 2026  
**Scope:** repository audit and implementation. Production infrastructure and Play Console state were not accessed.

## Audit findings

- **Authentication:** username/password with bcrypt; Telegram OTP for registration and device verification. Auth cookies contain JWTs, and each API/Socket.IO request checks an `AuthSession` record and active account. Device/session revoke endpoints already existed and revoke server-side records and Socket.IO sessions.
- **Database:** MongoDB/Mongoose stores user profiles and avatar bytes, push tokens, conversations, messages and image bytes, blocks/reports, device/session/login recovery records, virtual wallets and live-room records. Session expiry is enforced by the auth middleware; OTP, registration, and password-reset requests use TTL indexes. Expired sessions are purged by the daily protected cleanup job; revoked sessions and device records are purged after 30 days. Account deletion removes all sessions for the account.
- **Firebase:** code uses Firebase Admin Cloud Messaging only. No Firebase Authentication or Firestore integration was found. Push notifications may include sender name and message text preview.
- **Media:** profile/message images are decoded and re-encoded with Sharp, then stored in MongoDB. Face-to-Chat videos use Cloudflare R2 through signed URLs. LiveKit is present for real-time rooms and calls. No call-recording code was found.
- **Android:** Capacitor app ID is `uz.chatme.app`; manifest requests Internet, camera, microphone, audio settings, notifications, and vibration. No location permission was found. Android app backup is now disabled to reduce backup exposure of local session data.
- **Public profile API:** profile search/detail already required authentication and omitted avatar buffers/push tokens. The avatar byte endpoint had no authentication; it now requires an active session and blocks cross-user avatar reads when either party has blocked the other.
- **Deletion:** no account deletion mechanism existed. A password-confirmed in-app endpoint, password-verified public request endpoint, public deletion page, status token endpoint, and retryable deletion job were added.

## Implemented changes

- Added `/privacy-policy`, `/terms`, and `/delete-account` responsive pages plus Vercel route mappings.
- Added in-app account deletion under Settings. It requires the signed-in session, password re-entry, and a separate confirmation checkbox; success clears auth/device cookies and the UI reloads unauthenticated.
- Added external deletion without an existing login session. The form verifies username/password, is rate-limited, and returns an opaque status token. Status records contain only a token hash and status, no account identifier after completion, and expire after 30 days.
- Added deletion cleanup using a MongoDB transaction for database records and idempotent Cloudflare R2 object deletion before the transaction. A failure leaves the user inactive and job retryable through `/delete-account`; the server logs a non-content error and records a generic failure code.
- Deleted profile, avatar, push tokens, trusted devices, auth sessions, OTP/recovery records, blocks/reports, wallet and wallet transaction rows, and messages authored by the user. Message records authored by other participants remain. Conversations are retained for remaining participants, participant references/unread state are pruned, and their latest message preview is recalculated.
- Face-to-Chat media references and R2 objects are cleared. Live-room participants are anonymized, user-owned rooms are ended and their identifying labels removed, and financial aggregates are preserved with a pseudonymous ID.
- Added settings links to privacy, terms, external deletion, and contact; the existing device list/revoke controls remain. Notification settings explain that Android notification permission is managed in OS settings.
- Added a code-derived Data Safety inventory at [GOOGLE_PLAY_DATA_SAFETY.md](GOOGLE_PLAY_DATA_SAFETY.md).
- Added a MongoDB replica-set integration check at `npm run test:account-deletion`.

## Security work

- Closed unauthenticated access to profile avatar bytes; enforced active-user lookup and block checks.
- Added password reauthentication for in-app deletion and username/password verification for external deletion. A global and endpoint-specific rate limiter protects the public endpoint.
- Revoked database sessions and disconnects their sockets before returning successful deletion; stale JWTs cannot pass the server session lookup. Expired session rows and revoked session/device rows older than 30 days are removed by the protected daily cleanup job.
- Made deletion idempotent/retryable across MongoDB and R2, where a single transaction cannot atomically cover both services.
- Disabled Android app backup. Existing secure cookie and server-side session checks remain.

## Tests run

- `node --check server.js` — passed.
- `npm run build:client` — passed.
- `vercel.json` and `capacitor.config.json` JSON parsing — passed.
- `npm run test:account-deletion` against a temporary MongoDB replica set — passed. Checked wrong-password rejection, internal deletion, public deletion, public status lookup, static page responses, authored-message removal, peer-message preservation, conversation retention, wallet/session/device cleanup, stale-session rejection, and unauthenticated avatar rejection.

The real deployment was not used for testing. Cloudflare R2 failure/retry behavior, Firebase delivery, LiveKit cleanup, Vercel URL rewrites, Android APK/AAB assembly, and a full Google Play pre-launch report remain to be verified in the configured production/staging environment.

## Required external configuration and manual work

1. **Contact email is missing from repository configuration.** Set a monitored `PRIVACY_CONTACT_EMAIL` (or `SUPPORT_EMAIL`) deployment environment variable before release. The policy currently displays a clear notice until it is set. Do not publish while this contact notice is present.
2. Verify actual MongoDB hosting provider/region, encryption at rest, access controls, backups, database logs, and deletion/backup retention. The repository does not prove these.
3. Verify Cloudflare R2 region, encryption/lifecycle/backups, LiveKit deployment and retention/recording policy, Firebase project/data processing, Telegram bot handling, and Vercel/CDN logs.
4. Confirm whether any production payment/top-up SDK or analytics/crash-reporting service exists outside this checkout.
5. Publish and verify these URLs from a logged-out browser: `/privacy-policy`, `/terms`, `/delete-account`. Submit the external deletion URL in the Play Console account deletion declaration.
6. Complete the Play Console Data Safety form using verified production provider settings. The code inventory is not itself a console declaration or legal review.
7. Review the policy/terms with the app operator and set the actual legal developer name and monitored contact details; no legal entity/developer contact was present in source/config.

## Not claimed

This repository work alone cannot prove Play approval, provider encryption/retention, production URL availability, or legal sufficiency. The missing monitored contact and external provider facts remain release blockers for an accurate public declaration.
