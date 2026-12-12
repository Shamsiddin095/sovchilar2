# SovchiGo — video qo'ng'iroq yangilanishi

## Nimalar tuzatildi

- Faol qo'ng'iroq holati Node.js xotirasidagi `Map`dan MongoDB `video_call_states` kolleksiyasiga ko'chirildi. Socket.IO Mongo adapteri orqali turli Vercel Function nusxalaridagi foydalanuvchilar bir xil qo'ng'iroqni ko'radi.
- Har bir qo'ng'iroqda alohida `callId` ishlatiladi. Qabul qilish, rad etish, tugatish, timeout va WebRTC signal hodisalari shu identifikator bilan tekshiriladi.
- Javob kutilayotgan qo'ng'iroq 45 soniyadan so'ng timeout qilinadi. Faol qo'ng'iroq heartbeat orqali 90 soniyalik muddatni uzaytiradi; mijoz yoki socket uzilsa qo'ng'iroq holati yopiladi.
- `video-call:signal` endi ICE candidate'larda ortiqcha suhbat va block tekshiruvlarini bajarmaydi; qo'ng'iroq huquqi invite/accept bosqichida tekshiriladi.
- Masofaviy audio/video `ontrack` orqali yig'iladi; `event.streams` bo'sh keladigan brauzerlar uchun ham MediaStream fallback bor.
- Mahalliy preview doim `muted`; masofaviy video esa ovoz bilan ijro etiladi. Mikrofon uchun echo cancellation, noise suppression va auto gain control yoqilgan.
- ICE serverlari autentifikatsiyalangan `/api/rtc/ice-servers` endpointidan olinadi. STUN fallback mavjud, TURN esa server environment sozlamasi orqali ulanadi.
- ICE uzilishida caller ikki martagacha ICE restart qiladi.
- Kiruvchi qo'ng'iroq uchun yangi original, yumshoq melodik WAV rington qo'shildi.
- Qo'ng'iroq oynasi mobilga moslashtirildi: mikrofon, kamera, suhbatdosh ovozini o'chirish, qabul qilish, rad etish va tugatish tugmalari; qo'ng'iroq davomiyligi ko'rsatiladi.
- `public/main.bundle.js` va Android ichidagi public fayllar yangilandi.

## Deploy

1. Lokal loyihada `npm install` va `npm run build:client` bajaring.
2. GitHub'ga push qilib Vercel deploy qiling.
3. Android build uchun `npx cap sync android` va `cd android && ./gradlew.bat assembleDebug` bajaring (Windows Git Bash'da `bash gradlew assembleDebug` ham mumkin).

## TURN sozlamasi — muhim

Hozircha STUN serverlari fallback sifatida kiritilgan. Ayrim mobil operatorlar, korporativ Wi-Fi yoki qattiq NAT ortida P2P STUNning o'zi yetmasligi mumkin. Bunday tarmoqlarda ishonchliroq aloqa uchun o'zingiz boshqaradigan yoki ishonchli TURN/coturn xizmatini ulang va Vercel hamda lokal `.env`ga quyidagilarni qo'shing:

- `TURN_URLS` — masalan `turn:turn.example.com:3478?transport=udp,turns:turn.example.com:5349?transport=tcp`
- `TURN_SHARED_SECRET` — coturn `static-auth-secret` bilan bir xil maxfiy kalit (`use-auth-secret` yoqilgan bo'lishi kerak)

Yoki TURN provayderingiz doimiy credential bergan bo'lsa `TURN_USERNAME` va `TURN_CREDENTIAL` ishlatiladi. TURN maxfiy kalitini frontendga, APK ichiga yoki GitHub'ga yozmang; ICE endpoint qisqa muddatli credential yaratadi.

## Tekshiruv chegarasi

Ushbu muhitda haqiqiy ikkita Android qurilma, Vercel deploy, MongoDB replica set va TURN serveriga ulanish yo'q. Shuning uchun kod sintaksisi va fayl sinxronligi tekshirildi, ammo real tarmoq orqali A↔B video/audio qo'ng'iroqni bu yerdan yakuniy tasdiqlashning imkoni bo'lmadi. TURN sozlanmagan holatda ayrim NAT tarmoqlarida aloqa baribir muvaffaqiyatsiz bo'lishi mumkin.
