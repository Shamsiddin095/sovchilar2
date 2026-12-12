import { LiveRoom, LiveRoomParticipant } from "./live-rooms.model.js";

/**
 * SovchiGo Live Rooms doimiy katalogi.
 * Katalogdagi xona hujjatlari server tomonidan bir marta yaratiladi;
 * foydalanuvchi tomonidan xona yaratish API mavjud emas.
 */
export const PERMANENT_LIVE_ROOMS = [
    { catalogKey: "two-divorced", roomNumber: "2K-01", title: "Ajrashganlar", description: "Hayotning yangi sahifasini ochayotganlar uchun samimiy suhbat.", capacity: 2, fee: 3, sortOrder: 1 },
    { catalogKey: "two-second-family", roomNumber: "2K-02", title: "2-ro‘zg‘orga", description: "Yangi oila va kelajak rejalari haqida suhbat.", capacity: 2, fee: 3, sortOrder: 2 },
    { catalogKey: "two-singles", roomNumber: "2K-03", title: "Bo‘ydoqlar", description: "Yangi insonlar bilan tanishing va suhbatlashing.", capacity: 2, fee: 3, sortOrder: 3 },
    { catalogKey: "two-friends", roomNumber: "2K-04", title: "Do‘stlar", description: "Ikki kishilik erkin va do‘stona muloqot.", capacity: 2, fee: 3, sortOrder: 4 },

    { catalogKey: "four-divorced", roomNumber: "4K-01", title: "Ajrashganlar", description: "To‘rt kishilik davrada tajriba va fikr almashing.", capacity: 4, fee: 2, sortOrder: 5 },
    { catalogKey: "four-second-family", roomNumber: "4K-02", title: "2-ro‘zg‘orga", description: "Kelajak, oila va yangi imkoniyatlar haqida.", capacity: 4, fee: 2, sortOrder: 6 },
    { catalogKey: "four-singles", roomNumber: "4K-03", title: "Bo‘ydoqlar", description: "Yangi tanishlar bilan jonli davra.", capacity: 4, fee: 2, sortOrder: 7 },
    { catalogKey: "four-friends", roomNumber: "4K-04", title: "Do‘stlar", description: "Do‘stona kayfiyatdagi to‘rt kishilik suhbat.", capacity: 4, fee: 2, sortOrder: 8 },

    { catalogKey: "six-chat", roomNumber: "6K-01", title: "Suhbatlashamiz", description: "Olti kishilik katta davrada fikr almashing.", capacity: 6, fee: 1, sortOrder: 9 },
    { catalogKey: "six-fun", roomNumber: "6K-02", title: "Zerikmaymiz", description: "Qiziqarli mavzular va jonli muloqot.", capacity: 6, fee: 1, sortOrder: 10 }
];

export async function seedPermanentLiveRooms() {
    let createdOrUpdated = 0;

    // Old tizimdagi global userId unique index foydalanuvchini eski,
    // endi ko'rsatilmaydigan xonalardagi membership sabab bloklab qo'ymasligi kerak.
    await LiveRoomParticipant.init();
    try {
        const indexes = await LiveRoomParticipant.collection.indexes();
        for (const index of indexes) {
            if (
                index.unique === true &&
                index.key?.userId === 1 &&
                Object.keys(index.key).length === 1
            ) {
                await LiveRoomParticipant.collection.dropIndex(index.name);
                console.log("[LIVE ROOMS] Eski global userId indeksi olib tashlandi.");
            }
        }
    } catch (error) {
        if (error?.code !== 27 && error?.codeName !== "IndexNotFound") throw error;
    }

    for (const item of PERMANENT_LIVE_ROOMS) {
        try {
            await LiveRoom.updateOne(
                { catalogKey: item.catalogKey },
                {
                    $set: {
                        title: item.title,
                        description: item.description,
                        roomTypeCode: item.catalogKey,
                        roomTypeName: `${item.capacity} kishilik`,
                        roomMode: "open",
                        openEntryFee: item.fee,
                        privateRoomFee: 0,
                        visitorEntryFee: item.fee,
                        entryMode: "open",
                        maxVideoParticipants: item.capacity,
                        maxViewers: 0,
                        isPrivate: false,
                        isPermanent: true,
                        status: "active",
                        sortOrder: item.sortOrder,
                        durationMinutes: null,
                        expiresAt: null
                    },
                    $setOnInsert: {
                        ownerId: null,
                        catalogKey: item.catalogKey,
                        roomNumber: item.roomNumber,
                        purchasePrice: 0,
                        purchaseTransactionId: null,
                        startedAt: new Date(),
                        activeVideoSeatNumbers: [],
                        activeViewerCount: 0,
                        endedAt: null,
                        liveKitDeletedAt: null
                    }
                },
                { upsert: true }
            );
            createdOrUpdated++;
        } catch (error) {
            // Vercel'dagi bir nechta sovuq instance bir vaqtda seed qilsa,
            // unique catalogKey/roomNumber poygasi xavfsiz ravishda yutiladi.
            if (error?.code !== 11000) throw error;
            const exists = await LiveRoom.exists({ catalogKey: item.catalogKey });
            if (!exists) throw error;
        }
    }

    return { total: PERMANENT_LIVE_ROOMS.length, createdOrUpdated };
}
