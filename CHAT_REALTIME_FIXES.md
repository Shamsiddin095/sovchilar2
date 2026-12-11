# Chat real-time / push optimizations

## O'zgartirilgan qismlar

- Xabar yuborilganda `Conversation.unreadCounts` endi MongoDB'da atomik `$inc` bilan yangilanadi. Socket event ichiga server hisoblagan haqiqiy `unreadCount` ham qo'shiladi.
- Parallel `/api/conversations` so'rovi kechikib qaytib, Socket.IO orqali kelgan yangi `+1` ni eski qiymat bilan bosib yubormasligi uchun frontendda vaqt belgili unread override qo'shildi.
- Chat ochilganda unread badge server `PATCH /read` so'rovi muvaffaqiyatli tugagandan keyingina nol qilinadi.
- Chat tarixi so'rovida rasmning katta `Buffer` ma'lumoti olinmaydi; faqat rasm URL'i uchun kerakli metadata qaytariladi.
- Suhbat ishtirokchilarining avatar binary ma'lumoti `/api/conversations` va `/api/users` ro'yxatlariga yuklanmaydi.
- Socket.IO serverlararo xabar va presence hodisalari uchun MongoDB adapter qo'shildi. U MongoDB replica set yoki sharded cluster'dagi Change Streams orqali ishlaydi.
- Socket qayta ulanganda foydalanuvchining mavjud suhbatdoshlari uchun `presence:snapshot` yuboriladi; frontend status hodisalarini kontakt ro'yxati hali yuklanmagan bo'lsa ham vaqtincha saqlaydi.
- Bir nechta qurilma/tab bir foydalanuvchi hisobiga ulanganida, oxirgi Socket uzilmaguncha foydalanuvchi offline qilinmaydi.
- Firebase push yuborish HTTP xabar javobini kutib turmaydi. Vercel'da vazifa `waitUntil()` bilan request lifecycle ichida davom etadi.
- Push token qayta login/reconnect paytida qayta sinxronlanadi; logout paytida token avvalgi hisobdan olib tashlanadi.
- `GET /api/push-status` diagnostika endpointi qo'shildi. U tokenning o'zini emas, faqat Firebase konfiguratsiyasi va tokenlar sonini qaytaradi.

## O'rnatish va build (Windows / Git Bash)

Loyiha papkasida:

```bash
npm install
npm run build:client
npx cap sync android
```

Android APK:

```bash
cd android
bash gradlew assembleDebug
```

PowerShell'da wrapper:

```powershell
cd android
.\gradlew.bat assembleDebug
```

`package.json` ga `@socket.io/mongo-adapter` va `@vercel/functions` qo'shildi. Ushbu muhitda npm registry DNS ulanishi mavjud bo'lmagani sabab `package-lock.json` qayta generatsiya qilinmadi. Shuning uchun birinchi marta `npm ci` emas, `npm install` ishlating; u lock faylini yangi dependency'lar bilan yangilaydi.

## Vercel / MongoDB tekshiruvi

Deploydan keyin quyidagini tekshiring:

- `GET /health` javobida `database: "connected"` bo'lishi kerak.
- Vercel'da bir nechta Function instance ishlaganda `socketAdapter: "mongodb"` bo'lishi kerak. `"in-memory"` chiqsa, `MONGO_URI` standalone MongoDB'ga ulanmoqda yoki Change Streams ishlamayapti. MongoDB connection replica set / sharded cluster bo'lishi va DB foydalanuvchisida kerakli ruxsatlar bo'lishi kerak.
- `firebasePush: true` bo'lishi uchun Vercel Environment Variables'da `FIREBASE_SERVICE_ACCOUNT` to'g'ri Firebase service-account JSON bo'lishi kerak. Android `google-services.json` ichidagi Firebase project bilan service account `project_id` bir xil bo'lishi kerak (`chatmego-49956`).
- Ilova ichida autentifikatsiyalangan hisob bilan `GET /api/push-status` ni oching. `firebaseConfigured: true` va `tokenCount` kamida `1` bo'lishi kutiladi.
- Android'da ilovaga bildirishnoma ruxsati berilgan bo'lishi kerak. Android 13+ birinchi ishga tushishda tizim ruxsat oynasini ko'rsatadi.

## Sinov tartibi

1. Ikki alohida qurilma yoki brauzerda A va B hisoblariga kiring.
2. B chat oynasini yopib qo'ying. A ketma-ket bir nechta xabar yuborsin. B sahifani aylantirmasdan ham sidebar unread soni har bir xabarga mos oshishi kerak.
3. A ilovadan chiqib ketganda B'da A offline bo'lishi; A qayta kirganda B'da sahifa aylantirilmasdan online holati yangilanishi kerak.
4. B ilovasi fonda/yopiq turganda A xabar yuborsin. Android bildirishnomasi kelishini va B hisobidagi `/api/push-status` da token borligini tekshiring.
5. Vercel Function logs'da `[SOCKET.IO]` va `[FCM]` loglarini tekshiring. `FIREBASE_SERVICE_ACCOUNT` JSON yoki FCM tokenlarni logga qo'ymang.

## Cheklov

Bu loyiha muhitida Vercel/MongoDB production credentials va real Android qurilma mavjud bo'lmagani sabab real push delivery, ikki Function instance o'rtasidagi socket delivery va kechikishlar production'da o'lchanmadi. Kod sintaksisi tekshirildi; yuqoridagi tekshiruvlar deploy qilingandan keyin bajarilishi kerak.
