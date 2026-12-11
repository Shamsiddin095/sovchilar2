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
        let query = LiveRoomParticipant.findOne({
            userId,
            status: "active",
            isVideoParticipant: true
        }).select("_id roomId");
        if (session) query = query.session(session);

        if (await query) {
            throw new LiveRoomError(
                "Siz boshqa video xonada qatnashyapsiz. Avval u yerdan chiqing.",
                409,
                "USER_ALREADY_IN_VIDEO_ROOM"
            );
        }
    }

    async function getNextSeat(room, session, isOwner = false) {
        let query = LiveRoomParticipant.find({
            roomId: room._id,
            status: "active",
            isVideoParticipant: true
        }).select("seatNumber");
        if (session) query = query.session(session);

        const occupied = new Set((await query).map(item => item.seatNumber));

        if (isOwner) {
            if (!occupied.has(0)) return 0;

            throw new LiveRoomError(
                "Xona egasining joyi band.",
                409,
                "ROOM_FULL"
            );
        }

        for (let seat = 1; seat < room.maxVideoParticipants; seat++) {
            if (!occupied.has(seat)) return seat;
        }

        throw new LiveRoomError(
            "Xonada bo'sh joy qolmagan.",
            409,
            "ROOM_FULL"
        );
    }

    async function refreshRoomStatus(roomId, session = null) {
        let query = LiveRoomParticipant.countDocuments({
            roomId,
            status: "active",
            isVideoParticipant: true
        });
        if (session) query = query.session(session);

        const count = await query;
        const room = await getRoom(roomId, session);

        // Qatnashchilar chiqib ketishi xona muddatini tugatmaydi.
        // Xona faqat server taymer muddati tugaganda yakunlanadi.
        room.status = count >= room.maxVideoParticipants ? "full" : "active";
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

    async function listRooms({ page = 1, limit = 20, userId } = {}) {
        const safePage = Math.max(1, Number(page) || 1);
        const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));

        const privateMemberships = await LiveRoomParticipant.find({
            userId,
            status: "active"
        }).distinct("roomId");

        const privateInvitations = await LiveRoomInvitation.find({
            inviteeId: userId,
            status: "pending",
            expiresAt: { $gt: new Date() }
        }).distinct("roomId");

        const privateIds = [...new Set([
            ...privateMemberships.map(idOf),
            ...privateInvitations.map(idOf)
        ])];

        const filter = {
            $or: [
                {
                    roomMode: "open",
                    status: { $in: ["active", "full"] }
                },
                {
                    roomMode: "private",
                    _id: { $in: privateIds },
                    status: { $in: ["active", "full"] }
                }
            ]
        };

        const [rooms, total] = await Promise.all([
            LiveRoom.find(filter)
                .select("-activeVideoSeatNumbers")
                .populate("ownerId", "name username avatar")
                .sort({ createdAt: -1 })
                .skip((safePage - 1) * safeLimit)
                .limit(safeLimit)
                .lean(),
            LiveRoom.countDocuments(filter)
        ]);

        const roomIds = rooms.map(room => room._id);

        const videoCounts = roomIds.length
            ? await LiveRoomParticipant.aggregate([
                {
                    $match: {
                        roomId: { $in: roomIds },
                        status: "active",
                        isVideoParticipant: true
                    }
                },
                {
                    $group: {
                        _id: "$roomId",
                        count: { $sum: 1 }
                    }
                }
            ])
            : [];

        const videoCountMap = new Map(
            videoCounts.map(item => [idOf(item._id), item.count])
        );

        for (const room of rooms) {
            room.activeVideoCount =
                videoCountMap.get(idOf(room._id)) || 0;
        }

        const openRoomIds = rooms
            .filter(room => room.roomMode === "open")
            .map(room => room._id);

        const paidRoomIds = userId && openRoomIds.length
            ? await LiveRoomParticipant.distinct("roomId", {
                userId,
                roomId: { $in: openRoomIds },
                entryFee: { $gt: 0 },
                debitTransactionId: { $ne: null },
                refundedAt: null
            })
            : [];

        const paidRoomIdSet = new Set(paidRoomIds.map(idOf));

        for (const room of rooms) {
            room.hasPaid = room.roomMode === "open" &&
                paidRoomIdSet.has(idOf(room._id));
        }

        return {
            rooms,
            pagination: {
                page: safePage,
                limit: safeLimit,
                total,
                pages: Math.ceil(total / safeLimit)
            }
        };
    }

    async function getRoomDetails(roomId, userId) {
        const room = await getRoom(roomId);
        const myParticipant = await getActiveParticipant(roomId, userId);
        const isOwner = idOf(room.ownerId) === idOf(userId);

        const hasPaid = room.roomMode === "open" && Boolean(
            await LiveRoomParticipant.findOne({
                roomId,
                userId,
                entryFee: { $gt: 0 },
                debitTransactionId: { $ne: null },
                refundedAt: null
            }).select("_id").lean()
        );

        let myInvitation = null;
        if (room.roomMode === "private" && !myParticipant && !isOwner) {
            myInvitation = await LiveRoomInvitation.findOne({
                roomId,
                inviteeId: userId,
                $or: [
                    { status: "accepted" },
                    { status: "pending", expiresAt: { $gt: new Date() } }
                ]
            }).select("+codeHash").lean();

            if (!myInvitation) {
                throw new LiveRoomError(
                    "Bu yopiq xona sizga tegishli emas yoki taklifnomangiz yo'q.",
                    403,
                    "PRIVATE_ROOM_ACCESS_DENIED"
                );
            }
        }

        const participants = await LiveRoomParticipant.find({
            roomId,
            status: "active"
        })
            .populate("userId", "name username avatar")
            .sort({ joinedAt: 1 })
            .lean();

        const invitations = isOwner && room.roomMode === "private"
            ? await LiveRoomInvitation.find({
                roomId,
                status: "pending"
            })
                .populate("inviteeId", "name username")
                .select("-codeHash")
                .lean()
            : [];

        return {
            room,
            participants,
            invitations,
            canViewLive: true,
            isParticipant: Boolean(myParticipant),
            isInvited: Boolean(myInvitation),
            isOwner,
            hasPaid
        };
    }

    async function joinOpenRoom(roomId, userId) {
        const session = await mongoose.startSession();
        let participant;

        try {
            await session.withTransaction(async () => {
                const room = await getRoom(roomId, session);

                if (room.roomMode !== "open") {
                    throw new LiveRoomError(
                        "Bu yopiq xona. Taklif kodi orqali kiring.",
                        403,
                        "PRIVATE_ROOM_REQUIRES_INVITATION"
                    );
                }

                if (
                    room.expiresAt &&
                    new Date(room.expiresAt).getTime() <= Date.now()
                ) {
                    throw new LiveRoomError(
                        "Xona vaqti tugagan. Boshqa faol xonani tanlang.",
                        410,
                        "ROOM_EXPIRED"
                    );
                }

                const isOwner = idOf(room.ownerId) === idOf(userId);

                const existing = await getActiveParticipant(roomId, userId, session);
                if (existing) {
                    participant = existing;
                    return;
                }

                if (
                    room.status !== "active" &&
                    !(isOwner && room.status === "full")
                ) {
                    throw new LiveRoomError(
                        "Xona to'lgan yoki faol emas.",
                        409,
                        "ROOM_NOT_JOINABLE"
                    );
                }

                await assertUserHasNoOtherVideo(userId, session);

                const members = await LiveRoomParticipant.find({
                    roomId,
                    status: "active"
                }).select("userId").session(session);

                await assertNotBlocked(
                    userId,
                    members.map(item => item.userId),
                    session
                );

                const seatNumber = await getNextSeat(room, session, isOwner);

                if (idOf(room.ownerId) === idOf(userId)) {
                    const previousOwner = await LiveRoomParticipant.findOne({
                        roomId,
                        userId,
                        role: "owner",
                        status: { $in: ["left", "removed"] }
                    }).sort({ updatedAt: -1 }).session(session);

                    if (previousOwner) {
                        previousOwner.status = "active";
                        previousOwner.seatNumber = seatNumber;
                        previousOwner.isVideoParticipant = true;
                        previousOwner.connectionStatus = "pending";
                        previousOwner.joinedAt = new Date();
                        previousOwner.leftAt = null;
                        previousOwner.audioEnabled = false;
                        previousOwner.videoEnabled = false;
                        await previousOwner.save({ session });
                        participant = previousOwner;
                    } else {
                        const participantId = new mongoose.Types.ObjectId();
                        const [created] = await LiveRoomParticipant.create([{
                            _id: participantId,
                            roomId,
                            userId,
                            role: "owner",
                            status: "active",
                            seatNumber,
                            isVideoParticipant: true,
                            audioEnabled: false,
                            videoEnabled: false,
                            connectionStatus: "pending",
                            entryFee: 0,
                            debitTransactionId: null
                        }], { session });
                        participant = created;
                    }
                } else {
                const previousPayment = await LiveRoomParticipant.findOne({
                    roomId,
                    userId,
                    status: { $in: ["left", "removed"] },
                    refundedAt: null,
                    entryFee: { $gt: 0 },
                    debitTransactionId: { $ne: null }
                }).sort({ updatedAt: -1 }).session(session);

                if (previousPayment) {
                    previousPayment.status = "active";
                    previousPayment.seatNumber = seatNumber;
                    previousPayment.isVideoParticipant = true;
                    previousPayment.connectionStatus = "pending";
                    previousPayment.joinedAt = new Date();
                    previousPayment.leftAt = null;
                    previousPayment.audioEnabled = false;
                    previousPayment.videoEnabled = false;
                    await previousPayment.save({ session });
                    participant = previousPayment;
                } else {
                    const participantId = new mongoose.Types.ObjectId();
                    const fee = room.openEntryFee;

                    const debit = await debitWallet({
                        userId,
                        amount: fee,
                        idempotencyKey: "live-room-entry:" + participantId,
                        referenceType: "live_room_entry",
                        referenceId: room._id,
                        description: String(room.roomTypeName || room.title) + " ochiq xona kirish haqi",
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
                        connectionStatus: "pending",
                        entryFee: fee,
                        debitTransactionId: debit._id
                    }], { session });

                    participant = created;
                }
                }

                await refreshRoomStatus(roomId, session);
            });
        } catch (error) {
            if (isDuplicateError(error)) {
                throw new LiveRoomError(
                    "Siz boshqa video xonada qatnashyapsiz yoki xona joyi band.",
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

    async function markConnectionFailed(roomId, userId) {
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
        const room = await getRoom(roomId);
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
        getCatalog,
        searchInviteCandidates,
        purchaseRoom,
        listRooms,
        getRoomDetails,
        expireRoomIfDue,
        getLiveKitParticipant,
        joinRoom,
        joinPrivateRoom,
        leaveRoom,
        markConnectionReady,
        markConnectionFailed
    };
}

export { LiveRoomError };
