# Live Rooms — doimiy katalog yangilanishi

## Xona katalogi

Server ishga tushganda MongoDB'da 10 ta doimiy xona avtomatik tayyorlanadi:

| Sig'im | Xonalar | Tashrif narxi |
|---|---|---:|
| 2 kishilik | Ajrashganlar, 2-ro‘zg‘orga, Bo‘ydoqlar, Do‘stlar | 3 olmos |
| 4 kishilik | Ajrashganlar, 2-ro‘zg‘orga, Bo‘ydoqlar, Do‘stlar | 2 olmos |
| 6 kishilik | Suhbatlashamiz, Zerikmaymiz | 1 olmos |

Foydalanuvchi xona yarata olmaydi. Eski `purchase`, `join-private`, `invitees` va `catalog` API marshrutlari olib tashlangan; Live Rooms API faqat katalogdagi `isPermanent: true` xonalarni ko‘rsatadi.

## Kirish va balans

- `Tashrif buyurish` tugmasi bosilganda tasdiqlash oynasisiz kirish tranzaksiyasi boshlanadi.
- Server avval xona sig‘imini va foydalanuvchining boshqa katalog xonasida emasligini tekshiradi, keyin balansdan tashrif narxini atomik yechadi.
- Faol sessiyani qayta ochish (masalan, ilova ichida qayta ulanish) ikkinchi marta pul yechmaydi.
- Xonadan chiqib, keyin qayta kirish yangi tashrif hisoblanadi va narx yana yechiladi.
- LiveKit video ulanishi boshlanmasa, kirish to‘lovi qaytariladi.
- Xona egasi uchun yashirin seat yo‘q: 2/4/6 kishilik xonada hamma joylar mehmonlar uchun.
- Barcha tashrif to‘lovi platforma daromadi sifatida qayd etiladi; xona egasiga ulush ajratilmaydi.

## Bandlik va uzilishlar

- Bo‘sh joylar faol video participant yozuvlari asosida hisoblanadi. Oxirgi joy uchun bir vaqtda kelgan so‘rovlar MongoDB tranzaksiyasida xona hujjatini rezervatsiya qilib ketma-ketlashtiriladi.
- Xona to‘lsa `TO‘LGAN` belgisi chiqadi va tashrif tugmasi o‘chadi.
- Live Rooms sahifasi ochiq turganida client Socket.IO heartbeat yuboradi.
- 120 soniyadan ortiq heartbeat kelmagan qatnashchi keyingi katalog so‘rovida chiqariladi; pending ulanish bo‘lsa to‘lov qaytariladi, ulangan qatnashchi LiveKit serveridan ham chiqariladi.
- Katalogdagi bandlik yangilanishlari Socket.IO orqali barcha Live Rooms oynalariga yuboriladi. Sahifa ochiq turganda katalog har 30 soniyada tekshiriladi.
- Xonalar uchun expiry/cron taymeri yo‘q; ular doimiy.

## 18+ cheklovi

Bu tanishuv va jonli video suhbat bo‘limi faqat 18 yoshdan kattalar uchun. Cheklov frontend bilan cheklanmaydi: room list, room details, join, LiveKit token va Socket.IO subscribe server tomonda ham saqlangan `User.age >= 18` qiymatini tekshiradi. Bu mavjud profil yoshiga asoslangan server tekshiruvi; hujjat orqali yoshni tasdiqlash tizimi emas. Xonadan chiqish endpointi foydalanuvchiga doim ochiq qoladi.

## MongoDB migratsiyasi

`seedPermanentLiveRooms()` doimiy xonalarni `catalogKey` bo‘yicha upsert qiladi. Eski `LiveRoomParticipant` kolleksiyasidagi global `userId_1` unique indeksi olib tashlanadi; bu eski, endi ko‘rsatilmaydigan user-created xonalardagi a’zolik yangi katalogga kirishni to‘smasligi uchun kerak. Yangi oqim bitta faol katalog xonasini service transaction va Wallet hujjatidagi write-conflict orqali ta’minlaydi. Database foydalanuvchisida `dropIndex` huquqi bo‘lishi kerak.

Eski user-created xona hujjatlari o‘chirilmaydi, ammo yangi UI ro‘yxatida ko‘rinmaydi va yangi LiveKit token olish uchun qabul qilinmaydi.

MongoDB transaction va Socket.IO Mongo adapter uchun replica set / MongoDB Atlas cluster ishlatish tavsiya etiladi.

## Android / deploy

```bash
npm install
npm run build:client
npx cap sync android
```

APK:

```bash
cd android
./gradlew.bat assembleDebug
```

Android WebView assetlari (`live-rooms.html`, `live-rooms.js`, `live-rooms.css`, `assets/`) ZIP ichida `android/app/src/main/assets/public/live-rooms/` manziliga ham ko‘chirilgan.

Vercel environment variables avvalgidek kerak: `MONGO_URI`, `DB_NAME`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`. Firebase push bu xona katalogi uchun majburiy emas; chat push konfiguratsiyasini alohida saqlang.

## Tekshiruv chegarasi

Ushbu zip ichidagi o‘zgartirilgan JavaScript fayllari `node --check` bilan tekshirilgan, katalog soni/narxlari va Android nusxalarining tengligi skript bilan tekshirilgan. Bu ishchi muhitda `node_modules` yo‘qligi va haqiqiy MongoDB/LiveKit ulanishi bo‘lmagani uchun integratsion tranzaksiya, real kamera/mikrofon va ko‘p foydalanuvchili load-test bajarilmadi. Birinchi lokal ishga tushirish va Vercel deploydan keyin ikki yoki undan ko‘p alohida hisob bilan real sinov qilish kerak.
