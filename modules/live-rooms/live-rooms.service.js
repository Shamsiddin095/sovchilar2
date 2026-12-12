import mongoose from "mongoose";
import {
    randomBytes,
    randomInt,
    createHash,
    timingSafeEqual
} from "node:crypto";

import {
    LiveRoom,
    LiveRoomParticipant,
    LiveRoomInvitation
} from "./live-rooms.model.js";
import { PlatformRevenue } from "./platform-revenue.model.js";
import { removeLiveKitParticipant } from "./livekit-cleanup.js";

const INVITATION_EXPIRY = new Date("9999-12-31T23:59:59.999Z");
const VIDEO_SEAT_COUNT = 6;

class LiveRoomError extends Error {
    constructor(message, statusCode = 400, code = "LIVE_ROOM_ERROR") {
        super(message);
        this.name = "LiveRoomError";
        this.statusCode = statusCode;
        this.code = code;
    }
}

const idOf = value => String(value?._id || value);
const isDuplicateError = error => error?.code === 11000;
const hashCode = value => createHash("sha256").update(String(value)).digest("hex");

function safeHashEqual(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function escapeRegex(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function createLiveRoomsService({
    Block,
    Wallet,
    WalletTransaction,
    PlatformRevenue,
    RoomType,
    User,
    sendTelegramMessage
}) {
    for (const [name, value] of Object.entries({
        Block,
        Wallet,
        WalletTransaction,
        PlatformRevenue,
        RoomType,
        User,
        sendTelegramMessage
    })) {
        if (!value) {
            throw new Error(`Live Rooms service uchun ${name} kerak.`);
        }
    }


    async function assertAdultUser(userId) {
        const user = await User.findById(userId).select("age isActive").lean();
        if (!user || user.isActive === false) {
            throw new LiveRoomError("Foydalanuvchi topilmadi.", 401, "USER_NOT_FOUND");
        }
        if (!Number.isFinite(Number(user.age)) || Number(user.age) < 18) {
            throw new LiveRoomError(
                "Live Rooms bo‘limi faqat 18 yoshdan kattalar uchun.",
                403,
                "LIVE_ROOMS_ADULTS_ONLY"
            );
        }
        return user;
    }

    async function getRoom(roomId, session = null) {
        let query = LiveRoom.findById(roomId);
        if (session) query = query.session(session);
        const room = await query;

        if (!room) {
            throw new LiveRoomError("Xona topilmadi.", 404, "ROOM_NOT_FOUND");
        }

        return room;
    }

    async function getActiveParticipant(roomId, userId, session = null) {
        let query = LiveRoomParticipant.findOne({
            roomId,
            userId,
            status: "active"
        });
        if (session) query = query.session(session);
        return query;
    }

    async function assertNotBlocked(userId, otherUserIds, session = null) {
        const ids = [...new Set(otherUserIds.map(idOf))]
            .filter(id => id !== idOf(userId));

        if (!ids.length) return;

        let query = Block.exists({
            $or: [
                { blocker: userId, blocked: { $in: ids } },
                { blocker: { $in: ids }, blocked: userId }
            ]
        });
        if (session) query = query.session(session);

        if (await query) {
            throw new LiveRoomError(
                "Bloklangan foydalanuvchi bilan bir xonada qatnashib bo'lmaydi.",
                403,
                "ROOM_BLOCKED_USER"
            );
        }
    }

    async function assertUserHasNoOtherVideo(userId, session) {
        const permanentRoomIds = await LiveRoom.distinct("_id", { isPermanent: true });
        if (!permanentRoomIds.length) return;

        let query = LiveRoomParticipant.findOne({
            userId,
            roomId: { $in: permanentRoomIds },
            status: "active",
            isVideoParticipant: true
        }).select("_id roomId");
        if (session) query = query.session(session);

        if (await query) {
            throw new LiveRoomError(
                "Siz boshqa Live Rooms xonasida qatnashyapsiz. Avval u yerdan chiqing.",
                409,
                "USER_ALREADY_IN_VIDEO_ROOM"
            );
        }
    }

    async function getNextSeat(room, session, isOwner = false) {
        // Seat reservation xona hujjatining o'zida tranzaksiya ichida yoziladi.
        // Bir vaqtda bir nechta user kelsa, MongoDB write-conflict tranzaksiyani
        // qayta urinadi va keyingi urinish navbatdagi bo'sh seatni tanlaydi.
        let roomQuery = LiveRoom.findById(room._id)
            .select("+activeVideoSeatNumbers");
        if (session) roomQuery = roomQuery.session(session);
        const currentRoom = await roomQuery;

        if (!currentRoom) {
            throw new LiveRoomError("Xona topilmadi.", 404, "ROOM_NOT_FOUND");
        }

        // Joylar faqat faol participant hujjatlaridan hisoblanadi;
        // eski/kesilgan sessiondan qolgan array qiymatlari joyni band qilmaydi.
        const occupied = new Set();

        let participantQuery = LiveRoomParticipant.find({
            roomId: room._id,
            status: "active",
            isVideoParticipant: true
        }).select("seatNumber");
        if (session) participantQuery = participantQuery.session(session);

        for (const participant of await participantQuery) {
            const seat = Number(participant.seatNumber);
            if (Number.isInteger(seat) && seat >= 0) occupied.add(seat);
        }

        const firstSeat = room.isPermanent ? 0 : (isOwner ? 0 : 1);

        for (let seat = firstSeat; seat < Number(room.maxVideoParticipants); seat++) {
            if (occupied.has(seat)) continue;

            occupied.add(seat);
            currentRoom.activeVideoSeatNumbers = [...occupied].sort((a, b) => a - b);
            await currentRoom.save(session ? { session } : {});
            return seat;
        }

        throw new LiveRoomError(
            "Xonada bo'sh joy qolmagan.",
            409,
            "ROOM_FULL"
        );
    }

    async function refreshRoomStatus(roomId, session = null) {
        let query = LiveRoomParticipant.find({
            roomId,
            status: "active",
            isVideoParticipant: true
        }).select("seatNumber");
        if (session) query = query.session(session);

        const participants = await query;
        const seatNumbers = participants
            .map(item => Number(item.seatNumber))
            .filter(seat => Number.isInteger(seat) && seat >= 0);
        const room = await getRoom(roomId, session);

        room.activeVideoSeatNumbers = [...new Set(seatNumbers)].sort((a, b) => a - b);
        room.status = participants.length >= room.maxVideoParticipants ? "full" : "active";
        await room.save(session ? { session } : {});
        return { ended: false, participantUserIds: [] };
    }

    async function expireRoomIfDue(roomId) {
        const session = await mongoose.startSession();
        let ended = false;

        try {
            await session.withTransaction(async () => {
                const now = new Date();

                // Xonani faqat birinchi bo'lib topgan tranzaksiya yakunlaydi.
                const claimedRoom = await LiveRoom.findOneAndUpdate(
                    {
                        _id: roomId,
                        isPermanent: { $ne: true },
                        status: { $in: ["active", "full"] },
                        expiresAt: { $ne: null, $lte: now }
                    },
                    {
                        $set: {
                            status: "ended",
                            endedAt: now,
                            activeVideoSeatNumbers: [],
                            activeViewerCount: 0
                        }
                    },
                    {
                        new: true,
                        session
                    }
                );

                if (!claimedRoom) return;

                await LiveRoomParticipant.updateMany(
                    {
                        roomId,
                        status: "active"
                    },
                    {
                        $set: {
                            status: "left",
                            leftAt: now,
                            audioEnabled: false,
                            videoEnabled: false
                        }
                    },
                    { session }
                );

                await LiveRoomInvitation.updateMany(
                    {
                        roomId,
                        status: { $in: ["pending", "accepted"] }
                    },
                    {
                        $set: { status: "revoked" }
                    },
                    { session }
                );

                ended = true;
            });
        } finally {
            await session.endSession();
        }

        return {
            success: true,
            ended,
            roomId: idOf(roomId)
        };
    }

    async function debitWallet({
        userId,
        amount,
        idempotencyKey,
        referenceType,
        referenceId,
        description,
        metadata = {},
        session
    }) {
        const normalizedAmount = Number(Number(amount).toFixed(1));
        const wallet = await Wallet.findOneAndUpdate(
            { userId, balance: { $gte: normalizedAmount } },
            { $inc: { balance: -normalizedAmount } },
            { new: true, session }
        );

        if (!wallet) {
            throw new LiveRoomError(
                "Diamond balansingiz yetarli emas.",
                402,
                "INSUFFICIENT_DIAMONDS"
            );
        }

        const [transaction] = await WalletTransaction.create([{
            userId,
            type: "debit",
            amount: normalizedAmount,
            balanceAfter: Number(Number(wallet.balance).toFixed(1)),
            idempotencyKey,
            referenceType,
            referenceId,
            description,
            metadata
        }], { session });

        return transaction;
    }

    async function creditWallet({
        userId,
        amount,
        idempotencyKey,
        referenceType,
        referenceId,
        description,
        type = "refund",
        metadata = {},
        session
    }) {
        const normalizedAmount = Number(Number(amount).toFixed(1));
        const wallet = await Wallet.findOneAndUpdate(
            { userId },
            { $inc: { balance: normalizedAmount } },
            { new: true, upsert: true, setDefaultsOnInsert: true, session }
        );

        const [transaction] = await WalletTransaction.create([{
            userId,
            type,
            amount: normalizedAmount,
            balanceAfter: Number(Number(wallet.balance).toFixed(1)),
            idempotencyKey,
            referenceType,
            referenceId,
            description,
            metadata
        }], { session });

        return transaction;
    }

    async function getCatalog(userId) {
        const [types, wallet] = await Promise.all([
            RoomType.find({ isActive: true })
                .sort({ sortOrder: 1 })
                .select("code name capacity openEntryFee privateRoomFee sortOrder")
                .lean(),
            Wallet.findOne({ userId }).select("balance").lean()
        ]);

        return {
            roomTypes: types,
            balance: wallet?.balance || 0
        };
    }

    async function searchInviteCandidates(ownerId, search = "") {
        const term = String(search || "").trim();
        if (term.length < 2) return [];

        const regex = new RegExp(escapeRegex(term), "i");
        const users = await User.find({
            _id: { $ne: ownerId },
            isActive: { $ne: false },
            $or: [
                { name: regex },
                { username: regex }
            ]
        })
            .select("name username avatar region district +telegramChatId")
            .limit(40)
            .lean();

        const ids = users.map(user => user._id);
        const blocked = ids.length
            ? await Block.find({
                $or: [
                    { blocker: ownerId, blocked: { $in: ids } },
                    { blocker: { $in: ids }, blocked: ownerId }
                ]
            }).select("blocker blocked").lean()
            : [];

        const blockedIds = new Set(
            blocked.map(item =>
                idOf(item.blocker) === idOf(ownerId)
                    ? idOf(item.blocked)
                    : idOf(item.blocker)
            )
        );

        return users
            .filter(user => !blockedIds.has(idOf(user._id)))
            .map(user => ({
                _id: idOf(user._id),
                name: user.name,
                username: user.username,
                avatar: user.avatar || null,
                region: user.region || "",
                district: user.district || "",
                hasTelegram: Boolean(user.telegramChatId)
            }));
    }

    async function makeRoomNumber() {
        for (let attempt = 0; attempt < 20; attempt++) {
            const roomNumber = `CR-${randomInt(10000, 100000)}`;
            const exists = await LiveRoom.exists({ roomNumber });
            if (!exists) return roomNumber;
        }

        throw new LiveRoomError(
            "Xona raqamini yaratib bo'lmadi. Qayta urinib ko'ring.",
            503,
            "ROOM_NUMBER_GENERATION_FAILED"
        );
    }

    async function purchaseRoom(ownerId, input) {
        const roomType = await RoomType.findOne({
            code: input.roomTypeCode,
            isActive: true
        }).lean();

        if (!roomType) {
            throw new LiveRoomError(
                "Xona tarifi topilmadi.",
                404,
                "ROOM_TYPE_NOT_FOUND"
            );
        }

        const roomMode = input.roomMode === "private" ? "private" : "open";
        const inviteeIds = [...new Set((input.inviteeIds || []).map(idOf))];

        if (roomMode === "private" && inviteeIds.length === 0) {
            throw new LiveRoomError(
                "Yopiq xona yaratish uchun kamida bitta foydalanuvchini taklif qiling.",
                400,
                "PRIVATE_ROOM_INVITEE_REQUIRED"
            );
        }

        if (roomMode === "open" && inviteeIds.length) {
            throw new LiveRoomError(
                "Ochiq xonaga taklifnoma yuborilmaydi.",
                400,
                "OPEN_ROOM_INVITATIONS_NOT_ALLOWED"
            );
        }

        if (roomMode === "private" && inviteeIds.length > roomType.capacity - 1) {
            throw new LiveRoomError(
                `Bu xonaga ko'pi bilan ${roomType.capacity - 1} kishini taklif qilishingiz mumkin.`,
                400,
                "TOO_MANY_INVITEES"
            );
        }

        if (inviteeIds.some(id => id === idOf(ownerId))) {
            throw new LiveRoomError(
                "O'zingizni taklif qila olmaysiz.",
                400,
                "SELF_INVITATION"
            );
        }

        const roomNumber = await makeRoomNumber();
        const roomId = new mongoose.Types.ObjectId();
        const ownerParticipantId = new mongoose.Types.ObjectId();
        const session = await mongoose.startSession();
        let createdRoom;
        let invitationsToSend = [];

        try {
            await session.withTransaction(async () => {
                const existing = await LiveRoomParticipant.findOne({
                    userId: ownerId,
                    status: "active",
                    isVideoParticipant: true
                }).session(session);

                if (existing) {
                    throw new LiveRoomError(
                        "Siz allaqachon boshqa faol video xonadasiz.",
                        409,
                        "USER_ALREADY_IN_VIDEO_ROOM"
                    );
                }

                const existingOwnerRoom = await LiveRoom.exists({
                    ownerId,
                    status: { $in: ["active", "full"] }
                }).session(session);

                if (existingOwnerRoom) {
                    throw new LiveRoomError(
                        "Sizda allaqachon faol xona mavjud.",
                        409,
                        "USER_ACTIVE_ROOM_EXISTS"
                    );
                }

                let invitees = [];
                if (roomMode === "private" && inviteeIds.length) {
                    invitees = await User.find({
                        _id: { $in: inviteeIds },
                        isActive: { $ne: false }
                    })
                        .select("name username +telegramChatId")
                        .session(session)
                        .lean();

                    if (invitees.length !== inviteeIds.length) {
                        throw new LiveRoomError(
                            "Taklif qilinayotgan foydalanuvchilardan biri topilmadi.",
                            404,
                            "INVITEE_NOT_FOUND"
                        );
                    }

                    if (invitees.some(user => !user.telegramChatId)) {
                        throw new LiveRoomError(
                            "Tanlangan foydalanuvchilardan birida Telegram ulanmagan.",
                            400,
                            "INVITEE_TELEGRAM_REQUIRED"
                        );
                    }

                    await assertNotBlocked(ownerId, inviteeIds, session);

                    const busyInvitee = await LiveRoomParticipant.findOne({
                        userId: { $in: inviteeIds },
                        status: "active",
                        isVideoParticipant: true
                    }).session(session);

                    if (busyInvitee) {
                        throw new LiveRoomError(
                            "Taklif qilingan foydalanuvchilardan biri boshqa video xonada.",
                            409,
                            "INVITEE_ALREADY_IN_ROOM"
                        );
                    }
                }

                const durationMinutes = Number(input.durationMinutes);
                const durationPrices = {
                    1: 0.3,
                    5: 1,
                    10: 4,
                    15: 8,
                    30: 12,
                    45: 16,
                    60: 22
                };
                const fee = durationPrices[durationMinutes];

                if (!Number.isFinite(fee)) {
                    throw new LiveRoomError(
                        "Xona davomiyligi yoki narxi noto'g'ri.",
                        400,
                        "INVALID_ROOM_DURATION"
                    );
                }

                const debit = await debitWallet({
                    userId: ownerId,
                    amount: fee,
                    idempotencyKey: `live-room-purchase:${roomId}`,
                    referenceType: "live_room_purchase",
                    referenceId: roomId,
                    description: roomMode === "open"
                        ? `${roomType.name} ochiq xona ${durationMinutes} daqiqalik xaridi`
                        : `${roomType.name} yopiq xona xaridi`,
                    session
                });

                const roomData = {
                    _id: roomId,
                    ownerId,
                    title: roomType.name,
                    roomNumber,
                    description: "",
                    roomTypeCode: roomType.code,
                    roomTypeName: roomType.name,
                    roomMode,
                    openEntryFee: roomType.openEntryFee,
                    privateRoomFee: roomType.privateRoomFee,
                    durationMinutes,
                    startedAt: roomMode === "open" ? new Date() : null,
                    expiresAt: roomMode === "open"
                        ? new Date(Date.now() + durationMinutes * 60 * 1000)
                        : null,
                    purchasePrice: fee,
                    purchaseTransactionId: debit._id,
                    entryMode: "open",
                    maxVideoParticipants: roomType.capacity,
                    maxViewers: 0,
                    isPrivate: roomMode === "private",
                    status: roomType.capacity === 1 ? "full" : "active"
                };

                const [room] = await LiveRoom.create([roomData], { session });
                createdRoom = room;

                const [ownerParticipant] = await LiveRoomParticipant.create([{
                    _id: ownerParticipantId,
                    roomId,
                    userId: ownerId,
                    role: "owner",
                    status: "active",
                    seatNumber: 0,
                    isVideoParticipant: true,
                    audioEnabled: false,
                    videoEnabled: false,
                    connectionStatus: "pending",
                    entryFee: 0,
                    debitTransactionId: null
                }], { session });

                room.activeVideoSeatNumbers = [0];
                room.status = roomType.capacity === 1 ? "full" : "active";
                await room.save({ session });

                if (roomMode === "private") {
                    const inviteDocs = [];

                    for (const invitee of invitees) {
                        const code = randomBytes(18).toString("hex");
                        inviteDocs.push({
                            roomId,
                            inviterId: ownerId,
                            inviteeId: invitee._id,
                            codeHash: hashCode(code),
                            status: "pending",
                            expiresAt: INVITATION_EXPIRY
                        });

                        invitationsToSend.push({
                            inviteeId: idOf(invitee._id),
                            chatId: invitee.telegramChatId,
                            name: invitee.name,
                            code
                        });
                    }

                    if (inviteDocs.length) {
                        await LiveRoomInvitation.insertMany(inviteDocs, { session });
                    }
                }

                createdRoom.ownerParticipant = ownerParticipant;
            });
        } finally {
            await session.endSession();
        }

        const telegramResults = [];
        for (const invite of invitationsToSend) {
            const message = [
                "🎥 Sovchilar Live Rooms taklifnomasi",
                "",
                `Xona: ${roomNumber}`,
                `Tarif: ${roomType.name}`,
                `Xona egasi sizni taklif qildi va kutmoqda.`,
                "",
                `Bir martalik taklif kodi: ${invite.code}`,
                "",
                "Sovchilar ilovasidagi Live Rooms bo'limiga kirib, ushbu kod orqali xonaga qo'shiling."
            ].join("\n");

            try {
                await sendTelegramMessage(invite.chatId, message);
                await LiveRoomInvitation.updateOne(
                    { roomId, inviteeId: invite.inviteeId, status: "pending" },
                    { $set: { telegramSentAt: new Date() } }
                );
                telegramResults.push({ userId: invite.inviteeId, sent: true });
            } catch (error) {
                console.error("[LIVE ROOM INVITATION TELEGRAM]", error);
                telegramResults.push({ userId: invite.inviteeId, sent: false });
            }
        }

        const wallet = await Wallet.findOne({ userId: ownerId })
            .select("balance")
            .lean();

        return {
            room: createdRoom,
            balance: wallet?.balance ?? 0,
            telegramResults
        };
    }

    async function releaseStaleParticipants(roomIds = []) {
        const ids = (roomIds || []).filter(Boolean);
        if (!ids.length) return 0;

        const now = Date.now();
        const connectedCutoff = new Date(now - 120 * 1000);
        const pendingCutoff = new Date(now - 120 * 1000);

        const stale = await LiveRoomParticipant.find({
            roomId: { $in: ids },
            status: "active",
            isVideoParticipant: true,
            $or: [
                {
                    connectionStatus: "connected",
                    $or: [
                        { lastHeartbeatAt: { $lt: connectedCutoff } },
                        { lastHeartbeatAt: { $exists: false }, joinedAt: { $lt: connectedCutoff } }
                    ]
                },
                { connectionStatus: "pending", joinedAt: { $lt: pendingCutoff } }
            ]
        }).select("roomId userId connectionStatus").lean();

        let released = 0;
        for (const item of stale) {
            try {
                if (item.connectionStatus === "pending") {
                    const result = await markConnectionFailed(item.roomId, item.userId, { forceRefund: true });
                    if (result?.success) {
                        released++;
                        try { await removeLiveKitParticipant(item.roomId, item.userId); }
                        catch (error) { console.warn("[LIVE ROOMS] LiveKit stale participant cleanup:", error.message); }
                    }
                    continue;
                }

                let shouldDisconnect = false;
                const session = await mongoose.startSession();
                try {
                    await session.withTransaction(async () => {
                        const participant = await LiveRoomParticipant.findOneAndUpdate(
                            {
                                roomId: item.roomId,
                                userId: item.userId,
                                status: "active",
                                connectionStatus: "connected",
                                $or: [
                                    { lastHeartbeatAt: { $lt: connectedCutoff } },
                                    { lastHeartbeatAt: { $exists: false }, joinedAt: { $lt: connectedCutoff } }
                                ]
                            },
                            {
                                $set: {
                                    status: "left",
                                    leftAt: new Date(),
                                    audioEnabled: false,
                                    videoEnabled: false
                                }
                            },
                            { new: true, session }
                        );

                        if (participant) {
                            await refreshRoomStatus(item.roomId, session);
                            shouldDisconnect = true;
                        }
                    });
                } finally {
                    await session.endSession();
                }

                if (shouldDisconnect) {
                    released++;
                    try { await removeLiveKitParticipant(item.roomId, item.userId); }
                    catch (error) { console.warn("[LIVE ROOMS] LiveKit stale participant cleanup:", error.message); }
                }
            } catch (error) {
                console.warn("[LIVE ROOMS] Eskirgan qatnashchini chiqarish:", error.message);
            }
        }

        return released;
    }

    async function listRooms({ page = 1, limit = 30, userId } = {}) {
        await assertAdultUser(userId);
        const safePage = Math.max(1, Number(page) || 1);
        const safeLimit = Math.min(50, Math.max(1, Number(limit) || 30));
        const roomIds = await LiveRoom.find({ isPermanent: true })
            .distinct("_id");
        const staleReleased = await releaseStaleParticipants(roomIds);

        const filter = {
            isPermanent: true,
            status: { $in: ["active", "full"] }
        };

        const [rooms, total, wallet, activeMembership] = await Promise.all([
            LiveRoom.find(filter)
                .select("-activeVideoSeatNumbers")
                .sort({ sortOrder: 1, createdAt: 1 })
                .skip((safePage - 1) * safeLimit)
                .limit(safeLimit)
                .lean(),
            LiveRoom.countDocuments(filter),
            Wallet.findOne({ userId }).select("balance").lean(),
            LiveRoomParticipant.findOne({
                userId,
                roomId: { $in: roomIds },
                status: "active",
                isVideoParticipant: true
            }).select("roomId").lean()
        ]);

        const pageRoomIds = rooms.map(room => room._id);
        const videoCounts = pageRoomIds.length
            ? await LiveRoomParticipant.aggregate([
                {
                    $match: {
                        roomId: { $in: pageRoomIds },
                        status: "active",
                        isVideoParticipant: true
                    }
                },
                { $group: { _id: "$roomId", count: { $sum: 1 } } }
            ])
            : [];

        const videoCountMap = new Map(
            videoCounts.map(item => [idOf(item._id), item.count])
        );
        const activeRoomParticipants = pageRoomIds.length
            ? await LiveRoomParticipant.find({
                roomId: { $in: pageRoomIds },
                status: "active",
                isVideoParticipant: true
            })
                .select("roomId userId seatNumber joinedAt")
                .populate({
                    path: "userId",
                    select: "name username avatar.contentType avatar.updatedAt"
                })
                .sort({ roomId: 1, seatNumber: 1, joinedAt: 1 })
                .lean()
            : [];
        const participantsByRoom = new Map();
        for (const participant of activeRoomParticipants) {
            const user = participant.userId;
            if (!user || typeof user !== "object") continue;
            const participantId = idOf(user._id);
            const roomKey = idOf(participant.roomId);
            const preview = participantsByRoom.get(roomKey) || [];
            preview.push({
                name: user.name || "Foydalanuvchi",
                avatar: user.avatar?.contentType || user.avatar?.updatedAt
                    ? `/api/users/${participantId}/avatar`
                    : null
            });
            participantsByRoom.set(roomKey, preview);
        }

        for (const room of rooms) {
            const occupied = videoCountMap.get(idOf(room._id)) || 0;
            room.activeVideoCount = occupied;
            room.previewParticipants = participantsByRoom.get(idOf(room._id)) || [];
            room.freeVideoSeats = Math.max(0, Number(room.maxVideoParticipants) - occupied);
            room.status = occupied >= Number(room.maxVideoParticipants) ? "full" : "active";
            room.entryFee = Number(room.visitorEntryFee || room.openEntryFee || 0);
            room.isParticipant = Boolean(
                activeMembership && idOf(activeMembership.roomId) === idOf(room._id)
            );
            room.isInAnotherRoom = Boolean(
                activeMembership && idOf(activeMembership.roomId) !== idOf(room._id)
            );
        }

        return {
            rooms,
            balance: Number(wallet?.balance || 0),
            staleReleased,
            pagination: {
                page: safePage,
                limit: safeLimit,
                total,
                pages: Math.ceil(total / safeLimit)
            }
        };
    }

    async function getRoomDetails(roomId, userId) {
        await assertAdultUser(userId);
        await releaseStaleParticipants([roomId]);
        const room = await getRoom(roomId);

        if (!room.isPermanent) {
            throw new LiveRoomError("Bu xona endi mavjud emas.", 404, "ROOM_NOT_FOUND");
        }

        await refreshRoomStatus(roomId);
        const myParticipant = await getActiveParticipant(roomId, userId);
        const participants = await LiveRoomParticipant.find({
            roomId,
            status: "active",
            isVideoParticipant: true
        })
            .populate("userId", "name username avatar")
            .sort({ joinedAt: 1 })
            .lean();

        return {
            room: await getRoom(roomId),
            participants,
            invitations: [],
            canViewLive: true,
            isParticipant: Boolean(myParticipant),
            isInvited: false,
            isOwner: false,
            hasPaid: false
        };
    }

    async function joinOpenRoom(roomId, userId) {
        await assertAdultUser(userId);
        await releaseStaleParticipants([roomId]);

        const session = await mongoose.startSession();
        let participant;
        let charged = false;
        let entryFee = 0;
        let balance = 0;

        try {
            await session.withTransaction(async () => {
                const room = await getRoom(roomId, session);

                if (!room.isPermanent) {
                    throw new LiveRoomError(
                        "Faqat katalogdagi doimiy xonalarga kirish mumkin.",
                        404,
                        "ROOM_NOT_FOUND"
                    );
                }

                if (room.status === "ended") {
                    throw new LiveRoomError("Bu xona faol emas.", 410, "ROOM_NOT_ACTIVE");
                }

                const existing = await getActiveParticipant(roomId, userId, session);
                if (existing) {
                    participant = existing;
                    const currentWallet = await Wallet.findOne({ userId })
                        .select("balance").session(session).lean();
                    balance = Number(currentWallet?.balance || 0);
                    return;
                }

                await assertUserHasNoOtherVideo(userId, session);

                const memberRows = await LiveRoomParticipant.find({
                    roomId,
                    status: "active",
                    isVideoParticipant: true
                }).select("userId").session(session);

                if (memberRows.length >= Number(room.maxVideoParticipants)) {
                    throw new LiveRoomError(
                        "Bu xona to‘lgan. Bo‘sh joy ochilishini kuting.",
                        409,
                        "ROOM_FULL"
                    );
                }

                await assertNotBlocked(
                    userId,
                    memberRows.map(item => item.userId),
                    session
                );

                const seatNumber = await getNextSeat(room, session, false);
                const participantId = new mongoose.Types.ObjectId();
                const fee = Number(room.visitorEntryFee || room.openEntryFee || 0);

                if (![1, 2, 3].includes(fee)) {
                    throw new LiveRoomError(
                        "Xona tashrif narxi sozlanmagan. Administratorga murojaat qiling.",
                        503,
                        "ROOM_FEE_NOT_CONFIGURED"
                    );
                }

                const debit = await debitWallet({
                    userId,
                    amount: fee,
                    idempotencyKey: `live-room-visit:${room._id}:${participantId}`,
                    referenceType: "live_room_visit",
                    referenceId: room._id,
                    description: `${room.title} xonasiga tashrif (${room.maxVideoParticipants} kishilik)`,
                    metadata: {
                        catalogKey: room.catalogKey,
                        capacity: room.maxVideoParticipants,
                        fee
                    },
                    session
                });

                const [created] = await LiveRoomParticipant.create([{
                    _id: participantId,
                    roomId,
                    userId,
                    role: "speaker",
                    status: "active",
                    seatNumber,
                    isVideoParticipant: true,
                    audioEnabled: false,
                    videoEnabled: false,
                    connectionStatus: "pending",
                    joinedAt: new Date(),
                    lastHeartbeatAt: new Date(),
                    entryFee: fee,
                    debitTransactionId: debit._id
                }], { session });

                const [revenueEntry] = await PlatformRevenue.create([{
                    type: "credit",
                    amount: fee,
                    idempotencyKey: `live-room-platform-visit:${participantId}`,
                    roomId: room._id,
                    participantId,
                    ownerId: null,
                    guestId: userId,
                    description: "Doimiy Live Rooms tashrif to‘lovi",
                    metadata: {
                        catalogKey: room.catalogKey,
                        roomTitle: room.title,
                        capacity: room.maxVideoParticipants,
                        entryFee: fee
                    }
                }], { session });

                created.platformRevenueAmount = fee;
                created.platformRevenueEntryId = revenueEntry._id;
                await created.save({ session });

                participant = created;
                charged = true;
                entryFee = fee;
                await refreshRoomStatus(roomId, session);
                balance = Number(debit.balanceAfter);
            });
        } catch (error) {
            if (isDuplicateError(error)) {
                throw new LiveRoomError(
                    "Xona joyi band bo‘lib qoldi yoki siz boshqa video xonaga ulandingiz. Qayta urinib ko‘ring.",
                    409,
                    "PARTICIPANT_CONFLICT"
                );
            }
            throw error;
        } finally {
            await session.endSession();
        }

        if (!Number.isFinite(balance)) {
            const wallet = await Wallet.findOne({ userId }).select("balance").lean();
            balance = Number(wallet?.balance || 0);
        }

        return {
            status: "joined",
            participant,
            balance,
            charged,
            entryFee
        };
    }

    async function joinPrivateRoom(roomId, userId, code) {
        const cleanCode = String(code || "").trim();
        if (!/^[a-f0-9]{36}$/i.test(cleanCode)) {
            throw new LiveRoomError(
                "Taklif kodi noto'g'ri.",
                400,
                "INVALID_INVITATION_CODE"
            );
        }

        const session = await mongoose.startSession();
        let participant;

        try {
            await session.withTransaction(async () => {
                const room = await getRoom(roomId, session);

                if (room.roomMode !== "private" || room.status !== "active") {
                    throw new LiveRoomError(
                        "Yopiq xona faol emas.",
                        410,
                        "ROOM_NOT_ACTIVE"
                    );
                }

                const existing = await getActiveParticipant(roomId, userId, session);
                if (existing) {
                    participant = existing;
                    return;
                }

                await assertUserHasNoOtherVideo(userId, session);

                const invitation = await LiveRoomInvitation.findOne({
                    roomId,
                    inviteeId: userId,
                    $or: [
                        { status: "accepted" },
                        { status: "pending", expiresAt: { $gt: new Date() } }
                    ]
                }).select("+codeHash").session(session);

                if (!invitation || !safeHashEqual(invitation.codeHash, hashCode(cleanCode))) {
                    throw new LiveRoomError(
                        "Taklif kodi noto'g'ri yoki bekor qilingan.",
                        403,
                        "INVALID_INVITATION_CODE"
                    );
                }

                const members = await LiveRoomParticipant.find({
                    roomId,
                    status: "active"
                }).select("userId").session(session);

                await assertNotBlocked(
                    userId,
                    members.map(item => item.userId),
                    session
                );

                const seatNumber = await getNextSeat(room, session);

                // Birinchi kirishda taklifnoma accepted bo'ladi.
                // Shu xona faol ekan, accepted kod bilan qayta kirish mumkin.
                if (invitation.status === "pending") {
                    const consumed = await LiveRoomInvitation.findOneAndUpdate(
                        {
                            _id: invitation._id,
                            inviteeId: userId,
                            status: "pending",
                            codeHash: invitation.codeHash
                        },
                        {
                            $set: {
                                status: "accepted",
                                acceptedAt: new Date(),
                                usedAt: new Date()
                            }
                        },
                        { new: true, session }
                    );

                    if (!consumed) {
                        throw new LiveRoomError(
                            "Taklif kodi bekor qilingan yoki o'zgargan.",
                            409,
                            "INVITATION_ALREADY_USED"
                        );
                    }
                }

                const [created] = await LiveRoomParticipant.create([{
                    roomId,
                    userId,
                    role: "speaker",
                    status: "active",
                    seatNumber,
                    isVideoParticipant: true,
                    connectionStatus: "pending",
                    entryFee: 0
                }], { session });

                participant = created;
                await refreshRoomStatus(roomId, session);
            });
        } catch (error) {
            if (isDuplicateError(error)) {
                throw new LiveRoomError(
                    "Siz boshqa video xonada qatnashyapsiz yoki taklif kodi ishlatilgan.",
                    409,
                    "PARTICIPANT_CONFLICT"
                );
            }
            throw error;
        } finally {
            await session.endSession();
        }

        const wallet = await Wallet.findOne({ userId })
            .select("balance")
            .lean();

        return {
            status: "joined",
            participant,
            balance: wallet?.balance ?? 0
        };
    }

    async function joinRoom(roomId, userId) {
        return joinOpenRoom(roomId, userId);
    }

    async function leaveRoom(roomId, userId) {
        const session = await mongoose.startSession();
        let result;

        try {
            await session.withTransaction(async () => {
                const participant = await getActiveParticipant(roomId, userId, session);

                if (!participant) {
                    throw new LiveRoomError(
                        "Siz bu xonada qatnashmayapsiz.",
                        404,
                        "PARTICIPANT_NOT_FOUND"
                    );
                }

                const updated = await LiveRoomParticipant.findOneAndUpdate(
                    { _id: participant._id, status: "active" },
                    {
                        $set: {
                            status: "left",
                            leftAt: new Date(),
                            audioEnabled: false,
                            videoEnabled: false
                        }
                    },
                    { new: true, session }
                );

                if (!updated) {
                    throw new LiveRoomError(
                        "Qatnashchi allaqachon xonadan chiqqan.",
                        409,
                        "PARTICIPANT_ALREADY_LEFT"
                    );
                }

                result = await refreshRoomStatus(roomId, session);
            });
        } finally {
            await session.endSession();
        }

        return {
            success: true,
            roomId: idOf(roomId),
            ended: Boolean(result?.ended),
            participantUserIds: []
        };
    }

    async function markConnectionReady(roomId, userId) {
        const session = await mongoose.startSession();

        try {
            await session.withTransaction(async () => {
                const participant = await LiveRoomParticipant.findOne({
                    roomId,
                    userId,
                    status: "active"
                }).session(session);

                if (!participant) {
                    throw new LiveRoomError(
                        "Faol qatnashchi topilmadi.",
                        404,
                        "PARTICIPANT_NOT_FOUND"
                    );
                }

                participant.connectionStatus = "connected";
                participant.lastHeartbeatAt = new Date();

                const room = await getRoom(roomId, session);
                const isOwner = idOf(room.ownerId) === idOf(userId);

                // Yopiq xona uchun avvalgi taymer qoidasi saqlanadi.
                if (
                    room.roomMode === "private" &&
                    isOwner &&
                    !room.startedAt &&
                    !room.expiresAt
                ) {
                    let durationMinutes = Number(room.durationMinutes);

                    if (!Number.isFinite(durationMinutes) || durationMinutes < 1) {
                        const roomType = await RoomType.findOne({
                            code: room.roomTypeCode
                        }).select("durationMinutes").lean();

                        durationMinutes = Number(roomType?.durationMinutes) || 30;
                    }

                    const now = new Date();

                    room.durationMinutes = durationMinutes;
                    room.startedAt = now;
                    room.expiresAt = new Date(
                        now.getTime() + durationMinutes * 60 * 1000
                    );

                    await room.save({ session });
                }

                // Ochiq xona mehmonining to'lovi faqat bir marta taqsimlanadi.
                if (
                    !room.isPermanent &&
                    room.roomMode === "open" &&
                    !isOwner &&
                    Number(participant.entryFee) > 0 &&
                    !participant.ownerCreditTransactionId &&
                    !participant.platformRevenueEntryId
                ) {
                    const share = Number(
                        (Number(participant.entryFee) / 2).toFixed(1)
                    );

                    const ownerCredit = await creditWallet({
                        userId: room.ownerId,
                        amount: share,
                        idempotencyKey: "live-room-owner-share:" + participant._id,
                        referenceType: "live_room_owner_share",
                        referenceId: participant._id,
                        description: "Ochiq xona mehmon to'lovidan 50 foiz xona egasi ulushi",
                        type: "credit",
                        metadata: {
                            roomId: idOf(room._id),
                            guestId: idOf(userId)
                        },
                        session
                    });

                    const [platformEntry] = await PlatformRevenue.create([{
                        type: "credit",
                        amount: share,
                        idempotencyKey: "live-room-platform-share:" + participant._id,
                        roomId: room._id,
                        participantId: participant._id,
                        ownerId: room.ownerId,
                        guestId: userId,
                        description: "Ochiq xona mehmon to'lovidan 50 foiz platforma ulushi",
                        metadata: {
                            entryFee: participant.entryFee
                        }
                    }], { session });

                    participant.ownerCreditAmount = share;
                    participant.platformRevenueAmount = share;
                    participant.ownerCreditTransactionId = ownerCredit._id;
                    participant.platformRevenueEntryId = platformEntry._id;
                }

                await participant.save({ session });
            });
        } finally {
            await session.endSession();
        }

        const latestRoom = await getRoom(roomId);

        return {
            success: true,
            connected: true,
            startedAt: latestRoom.startedAt || null,
            expiresAt: latestRoom.expiresAt || null,
            durationMinutes: latestRoom.durationMinutes || null
        };
    }

    async function markConnectionFailed(roomId, userId, options = {}) {
        const session = await mongoose.startSession();
        let refunded = false;
        let ended = false;

        try {
            await session.withTransaction(async () => {
                const participant = await LiveRoomParticipant.findOne({
                    roomId,
                    userId,
                    status: "active",
                    connectionStatus: "pending"
                }).session(session);

                if (!participant) return;

                const gracePeriod = 2 * 60 * 1000;
                if (
                    !options.forceRefund &&
                    Date.now() - new Date(participant.joinedAt).getTime()
                    > gracePeriod
                ) {
                    return;
                }

                const room = await getRoom(roomId, session);

                // Yopiq xona egasi ulana olmasa, xona xaridi qaytariladi
                // va uning xonasi bekor qilinadi.
                const ownerFailed =
                    String(room.ownerId) === String(userId);

                if (ownerFailed && room.purchaseTransactionId) {
                    const refundAmount = Number(
                        room.purchasePrice ||
                        (room.roomMode === "private" ? room.privateRoomFee : 0)
                    );

                    if (refundAmount > 0) {
                        await creditWallet({
                            userId,
                            amount: refundAmount,
                            idempotencyKey:
                                "live-room-refund:" + room.purchaseTransactionId,
                            referenceType: "live_room_purchase_refund",
                            referenceId: room._id,
                            description: room.roomMode === "open"
                                ? "Ochiq Live Room ulanish xatosi uchun xarid qaytarimi"
                                : "Yopiq Live Room ulanish xatosi uchun xarid qaytarimi",
                            session
                        });

                        refunded = true;
                    }
                } else if (
                    participant.entryFee > 0 &&
                    participant.debitTransactionId
                ) {
                    await creditWallet({
                        userId,
                        amount: participant.entryFee,
                        idempotencyKey:
                            "live-room-refund:" + participant.debitTransactionId,
                        referenceType: "live_room_entry_refund",
                        referenceId: participant._id,
                        description: "Live Rooms ulanish xatosi uchun kirish to'lovi qaytarimi",
                        session
                    });

                    refunded = true;

                    if (room.isPermanent && participant.platformRevenueEntryId) {
                        await PlatformRevenue.create([{
                            type: "reversal",
                            amount: participant.entryFee,
                            idempotencyKey: "live-room-platform-visit-refund:" + participant._id,
                            roomId: room._id,
                            participantId: participant._id,
                            ownerId: null,
                            guestId: userId,
                            originalEntryId: participant.platformRevenueEntryId,
                            description: "Live Rooms video ulanishi muvaffaqiyatsiz bo‘lgani uchun daromad qaytarildi",
                            metadata: { refund: true }
                        }], { session });
                    }
                }

                participant.connectionStatus = "failed";
                participant.status = "left";
                participant.leftAt = new Date();
                participant.audioEnabled = false;
                participant.videoEnabled = false;

                if (refunded) {
                    participant.refundedAt = new Date();
                }

                await participant.save({ session });

                if (ownerFailed) {
                    await LiveRoomParticipant.updateMany(
                        {
                            roomId,
                            status: "active"
                        },
                        {
                            $set: {
                                status: "left",
                                leftAt: new Date(),
                                audioEnabled: false,
                                videoEnabled: false
                            }
                        },
                        { session }
                    );

                    room.status = "ended";
                    room.endedAt = new Date();
                    room.activeVideoSeatNumbers = [];
                    room.activeViewerCount = 0;
                    await room.save({ session });

                    await LiveRoomInvitation.updateMany(
                        { roomId, status: { $in: ["pending", "accepted"] } },
                        { $set: { status: "revoked" } },
                        { session }
                    );

                    ended = true;
                } else {
                    const status = await refreshRoomStatus(roomId, session);
                    ended = Boolean(status.ended);
                }
            });
        } finally {
            await session.endSession();
        }

        return { success: true, refunded, ended };
    }

    async function getLiveKitParticipant(roomId, userId) {
        await assertAdultUser(userId);
        const room = await getRoom(roomId);
        if (!room.isPermanent) {
            throw new LiveRoomError("Bu xona endi mavjud emas.", 404, "ROOM_NOT_FOUND");
        }
        if (!["active", "full"].includes(room.status)) {
            throw new LiveRoomError("Bu xona faol emas.", 410, "ROOM_ENDED");
        }

        if (
            room.roomMode === "open" &&
            room.expiresAt &&
            new Date(room.expiresAt).getTime() <= Date.now()
        ) {
            throw new LiveRoomError(
                "Xona vaqti tugagan. Qayta ulanish mumkin emas.",
                410,
                "ROOM_EXPIRED"
            );
        }

        const participant = await getActiveParticipant(roomId, userId);
        if (!participant) {
            throw new LiveRoomError(
                "LiveKit ulanishi uchun xonada qatnashchi bo'lishingiz kerak.",
                403,
                "LIVEKIT_PARTICIPANT_REQUIRED"
            );
        }

        return { room, participant };
    }

    return {
        listRooms,
        getRoomDetails,
        releaseStaleParticipants,
        expireRoomIfDue,
        getLiveKitParticipant,
        joinRoom,
        leaveRoom,
        markConnectionReady,
        markConnectionFailed
    };
}

export { LiveRoomError };
