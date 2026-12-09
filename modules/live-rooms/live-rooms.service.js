import {
    LiveRoom,
    LiveRoomParticipant,
    LiveRoomJoinRequest
} from "./live-rooms.model.js";

const VIDEO_SEAT_COUNT = 6;
const REQUEST_LIFETIME_MS = 10 * 60 * 1000;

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

export function createLiveRoomsService({ Block }) {
    if (!Block) {
        throw new Error("Live Rooms service uchun Block modeli kerak.");
    }

    async function getRoom(roomId) {
        const room = await LiveRoom.findById(roomId);

        if (!room) {
            throw new LiveRoomError("Xona topilmadi.", 404, "ROOM_NOT_FOUND");
        }

        return room;
    }

    async function getActiveParticipant(roomId, userId) {
        return LiveRoomParticipant.findOne({
            roomId,
            userId,
            status: "active"
        });
    }

    async function assertRoomActive(room) {
        if (room.status !== "active") {
            throw new LiveRoomError("Bu xona faol emas.", 410, "ROOM_ENDED");
        }
    }

    async function assertNotBlocked(userId, otherUserIds) {
        const ids = [...new Set(otherUserIds.map(idOf))]
            .filter(id => id !== idOf(userId));

        if (!ids.length) return;

        const blocked = await Block.exists({
            $or: [
                { blocker: userId, blocked: { $in: ids } },
                { blocker: { $in: ids }, blocked: userId }
            ]
        });

        if (blocked) {
            throw new LiveRoomError(
                "Bloklangan foydalanuvchi bilan bir xonada qatnashib bo'lmaydi.",
                403,
                "ROOM_BLOCKED_USER"
            );
        }
    }

    async function assertRoomUsersCompatible(roomId, userId) {
        const members = await LiveRoomParticipant.find({
            roomId,
            status: "active"
        }).select("userId");

        await assertNotBlocked(
            userId,
            members.map(member => member.userId)
        );
    }

    // Har bir video joyini alohida atomik band qilamiz.
    async function reserveVideoSeat(roomId) {
        for (let seat = 0; seat < VIDEO_SEAT_COUNT; seat++) {
            const room = await LiveRoom.findOneAndUpdate(
                {
                    _id: roomId,
                    status: "active",
                    activeVideoSeatNumbers: { $ne: seat },
                    $or: [
                        { maxVideoParticipants: { $gt: seat } },
                        { maxVideoParticipants: { $exists: false } }
                    ]
                },
                {
                    $addToSet: { activeVideoSeatNumbers: seat }
                },
                { new: true }
            );

            if (room) return seat;
        }

        throw new LiveRoomError(
            "Xonadagi barcha video joylari band.",
            409,
            "VIDEO_SEATS_FULL"
        );
    }

    async function releaseVideoSeat(roomId, seatNumber) {
        if (seatNumber === null || seatNumber === undefined) return;

        await LiveRoom.updateOne(
            { _id: roomId },
            { $pull: { activeVideoSeatNumbers: seatNumber } }
        );
    }

    async function assertUserHasNoOtherVideo(userId) {
        const existing = await LiveRoomParticipant.findOne({
            userId,
            status: "active",
            isVideoParticipant: true
        });

        if (existing) {
            throw new LiveRoomError(
                "Siz boshqa xonada video qatnashchisiz. Avval o'sha xonadan chiqing.",
                409,
                "USER_ALREADY_IN_VIDEO_ROOM"
            );
        }
    }

    async function addParticipant(room, userId, role) {
        const isVideo = role !== "viewer";
        let seatNumber = null;

        if (isVideo) {
            await assertUserHasNoOtherVideo(userId);
            seatNumber = await reserveVideoSeat(room._id);
        } else {
            const reserved = await LiveRoom.findOneAndUpdate(
                {
                    _id: room._id,
                    status: "active",
                    activeViewerCount: { $lt: room.maxViewers }
                },
                { $inc: { activeViewerCount: 1 } },
                { new: true }
            );

            if (!reserved) {
                throw new LiveRoomError(
                    "Tomoshabinlar uchun joy qolmagan.",
                    409,
                    "VIEWER_LIMIT_REACHED"
                );
            }
        }

        try {
            return await LiveRoomParticipant.create({
                roomId: room._id,
                userId,
                role,
                status: "active",
                seatNumber,
                isVideoParticipant: isVideo,
                audioEnabled: false,
                videoEnabled: false
            });
        } catch (error) {
            if (isVideo) {
                await releaseVideoSeat(room._id, seatNumber);
            } else {
                await LiveRoom.updateOne(
                    { _id: room._id, activeViewerCount: { $gt: 0 } },
                    { $inc: { activeViewerCount: -1 } }
                );
            }

            if (isDuplicateError(error)) {
                throw new LiveRoomError(
                    "Foydalanuvchi allaqachon boshqa faol video xonada yoki bu joy band.",
                    409,
                    "PARTICIPANT_CONFLICT"
                );
            }

            throw error;
        }
    }

    async function createJoinRequest(room, userId, requestedRole) {
        const existing = await LiveRoomJoinRequest.findOne({
            roomId: room._id,
            userId,
            status: "pending"
        });

        if (existing && existing.expiresAt > new Date()) {
            return existing;
        }

        if (existing) {
            existing.status = "expired";
            existing.respondedAt = new Date();
            await existing.save();
        }

        try {
            return await LiveRoomJoinRequest.create({
                roomId: room._id,
                userId,
                requestedRole,
                status: "pending",
                expiresAt: new Date(Date.now() + REQUEST_LIFETIME_MS)
            });
        } catch (error) {
            if (isDuplicateError(error)) {
                const request = await LiveRoomJoinRequest.findOne({
                    roomId: room._id,
                    userId,
                    status: "pending"
                });

                if (request) return request;
            }

            throw error;
        }
    }

    async function createRoom(ownerId, input) {
        const existingRoom = await LiveRoom.findOne({
            ownerId,
            status: "active"
        });

        if (existingRoom) {
            throw new LiveRoomError(
                "Sizda allaqachon faol xona mavjud. Avval uni tugating.",
                409,
                "USER_ACTIVE_ROOM_EXISTS"
            );
        }

        const room = await LiveRoom.create({
            ownerId,
            title: input.title,
            description: input.description || "",
            entryMode: "open",
            maxVideoParticipants: input.maxVideoParticipants ?? 6,
            maxViewers: input.maxViewers ?? 100,
            isPrivate: input.isPrivate ?? false,
            status: "active"
        });

        try {
            await addParticipant(room, ownerId, "owner");
            return room;
        } catch (error) {
            await LiveRoom.findByIdAndDelete(room._id);
            throw error;
        }
    }

    async function listRooms({ page = 1, limit = 20, userId } = {}) {
        const safePage = Math.max(1, Number(page) || 1);
        const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));

        const filter = {
            status: "active"
        };

        const [rooms, total] = await Promise.all([
            LiveRoom.find(filter)
                .select("-activeVideoSeatNumbers")
                .populate("ownerId", "name username")
                .sort({ createdAt: -1 })
                .skip((safePage - 1) * safeLimit)
                .limit(safeLimit)
                .lean(),

            LiveRoom.countDocuments(filter)
        ]);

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

        const isOwner = idOf(room.ownerId) === idOf(userId);
        const myParticipant = await getActiveParticipant(roomId, userId);
        const canViewLive = !room.isPrivate || isOwner || Boolean(myParticipant);

        const [participants, requests, myRequest] = await Promise.all([
            canViewLive
                ? LiveRoomParticipant.find({
                    roomId,
                    status: "active"
                })
                    .populate("userId", "name username")
                    .sort({ joinedAt: 1 })
                    .lean()
                : Promise.resolve([]),

            isOwner
                ? LiveRoomJoinRequest.find({
                    roomId,
                    status: "pending",
                    expiresAt: { $gt: new Date() }
                })
                    .populate("userId", "name username")
                    .sort({ createdAt: 1 })
                    .lean()
                : Promise.resolve([]),

            !isOwner && !myParticipant
                ? LiveRoomJoinRequest.findOne({
                    roomId,
                    userId,
                    status: "pending",
                    expiresAt: { $gt: new Date() }
                }).lean()
                : Promise.resolve(null)
        ]);

        return {
            room,
            participants,
            requests,
            myRequest,
            canViewLive,
            isParticipant: Boolean(myParticipant)
        };
    }

    async function joinRoom(roomId, userId, requestedRole = "speaker") {
        const room = await getRoom(roomId);
        await assertRoomActive(room);

        const existing = await getActiveParticipant(roomId, userId);

        if (existing) {
            return {
                status: "already_joined",
                participant: existing
            };
        }

        const role = requestedRole === "viewer" ? "viewer" : "speaker";

        if (room.isPrivate) {
            const request = await createJoinRequest(room, userId, role);

            return {
                status: "pending",
                request
            };
        }

        await assertRoomUsersCompatible(roomId, userId);

        const participant = await addParticipant(room, userId, role);

        return {
            status: "joined",
            participant
        };
    }

    async function assertCanManage(roomId, userId) {
        const member = await getActiveParticipant(roomId, userId);

        if (
            !member ||
            !["owner", "moderator"].includes(member.role)
        ) {
            throw new LiveRoomError(
                "Bu amalni bajarish uchun huquqingiz yo'q.",
                403,
                "ROOM_PERMISSION_DENIED"
            );
        }

        return member;
    }

    async function approveJoinRequest(roomId, requestId, managerId) {
        const room = await getRoom(roomId);
        await assertRoomActive(room);
        await assertCanManage(roomId, managerId);

        const request = await LiveRoomJoinRequest.findOne({
            _id: requestId,
            roomId,
            status: "pending",
            expiresAt: { $gt: new Date() }
        });

        if (!request) {
            throw new LiveRoomError(
                "Kirish so'rovi topilmadi yoki muddati tugagan.",
                404,
                "JOIN_REQUEST_NOT_FOUND"
            );
        }

        await assertRoomUsersCompatible(roomId, request.userId);

        const participant = await addParticipant(
            room,
            request.userId,
            request.requestedRole
        );

        const updatedRequest = await LiveRoomJoinRequest.findOneAndUpdate(
            {
                _id: request._id,
                status: "pending",
                expiresAt: { $gt: new Date() }
            },
            {
                $set: {
                    status: "approved",
                    respondedBy: managerId,
                    respondedAt: new Date()
                }
            },
            { new: true }
        );

        if (!updatedRequest) {
            participant.status = "left";
            participant.leftAt = new Date();
            await participant.save();

            if (participant.isVideoParticipant) {
                await releaseVideoSeat(roomId, participant.seatNumber);
            } else if (participant.role === "viewer") {
                await LiveRoom.updateOne(
                    { _id: roomId, activeViewerCount: { $gt: 0 } },
                    { $inc: { activeViewerCount: -1 } }
                );
            }

            throw new LiveRoomError(
                "So'rov boshqa administrator tomonidan hal qilingan.",
                409,
                "REQUEST_ALREADY_HANDLED"
            );
        }

        return { request: updatedRequest, participant };
    }

    async function rejectJoinRequest(roomId, requestId, managerId) {
        await getRoom(roomId);
        await assertCanManage(roomId, managerId);

        const request = await LiveRoomJoinRequest.findOneAndUpdate(
            {
                _id: requestId,
                roomId,
                status: "pending"
            },
            {
                $set: {
                    status: "rejected",
                    respondedBy: managerId,
                    respondedAt: new Date()
                }
            },
            { new: true }
        );

        if (!request) {
            throw new LiveRoomError(
                "Kutilayotgan so'rov topilmadi.",
                404,
                "JOIN_REQUEST_NOT_FOUND"
            );
        }

        return request;
    }

    async function leaveRoom(roomId, userId) {
        const room = await getRoom(roomId);
        const participant = await getActiveParticipant(roomId, userId);

        if (!participant) {
            throw new LiveRoomError(
                "Siz bu xonada qatnashmayapsiz.",
                404,
                "PARTICIPANT_NOT_FOUND"
            );
        }

        if (participant.role === "owner") {
            return endRoom(roomId, userId);
        }

        const updatedParticipant = await LiveRoomParticipant.findOneAndUpdate(
            { _id: participant._id, status: "active" },
            {
                $set: {
                    status: "left",
                    leftAt: new Date(),
                    audioEnabled: false,
                    videoEnabled: false
                }
            },
            { new: true }
        );

        if (!updatedParticipant) {
            throw new LiveRoomError(
                "Qatnashchining holati allaqachon o'zgargan.",
                409,
                "PARTICIPANT_ALREADY_LEFT"
            );
        }

        if (updatedParticipant.isVideoParticipant) {
            await releaseVideoSeat(roomId, updatedParticipant.seatNumber);
        } else if (updatedParticipant.role === "viewer") {
            await LiveRoom.updateOne(
                { _id: roomId, activeViewerCount: { $gt: 0 } },
                { $inc: { activeViewerCount: -1 } }
            );
        }

        return { success: true, roomId: idOf(room._id) };
    }

    async function kickParticipant(roomId, targetUserId, managerId) {
        await getRoom(roomId);
        const manager = await assertCanManage(roomId, managerId);

        const target = await getActiveParticipant(roomId, targetUserId);

        if (!target || target.role === "owner") {
            throw new LiveRoomError(
                "Qatnashchini chiqarib bo'lmaydi.",
                404,
                "PARTICIPANT_NOT_FOUND"
            );
        }

        if (manager.role === "moderator" && target.role === "moderator") {
            throw new LiveRoomError(
                "Moderator boshqa moderatorni chiqara olmaydi.",
                403,
                "ROOM_PERMISSION_DENIED"
            );
        }

        const removedParticipant = await LiveRoomParticipant.findOneAndUpdate(
            { _id: target._id, status: "active" },
            {
                $set: {
                    status: "removed",
                    leftAt: new Date(),
                    audioEnabled: false,
                    videoEnabled: false
                }
            },
            { new: true }
        );

        if (!removedParticipant) {
            throw new LiveRoomError(
                "Qatnashchi allaqachon xonadan chiqqan.",
                409,
                "PARTICIPANT_ALREADY_LEFT"
            );
        }

        if (removedParticipant.isVideoParticipant) {
            await releaseVideoSeat(roomId, removedParticipant.seatNumber);
        } else if (removedParticipant.role === "viewer") {
            await LiveRoom.updateOne(
                { _id: roomId, activeViewerCount: { $gt: 0 } },
                { $inc: { activeViewerCount: -1 } }
            );
        }

        return removedParticipant;
    }

    async function updateRoom(roomId, ownerId, input) {
        const room = await getRoom(roomId);

        if (idOf(room.ownerId) !== idOf(ownerId)) {
            throw new LiveRoomError(
                "Faqat xona egasi sozlamalarni o'zgartira oladi.",
                403,
                "ROOM_OWNER_REQUIRED"
            );
        }

        Object.assign(room, input);
        await room.save();

        return room;
    }

    async function endRoom(roomId, ownerId) {
        const room = await getRoom(roomId);

        if (idOf(room.ownerId) !== idOf(ownerId)) {
            throw new LiveRoomError(
                "Faqat xona egasi xonani tugata oladi.",
                403,
                "ROOM_OWNER_REQUIRED"
            );
        }

        if (room.status === "ended") {
            return {
                success: true,
                alreadyEnded: true,
                ended: true,
                roomId: idOf(room._id),
                participantUserIds: []
            };
        }

        // Xona yopilishidan OLDIN barcha faol qatnashchilarni aniqlaymiz.
        const activeParticipants = await LiveRoomParticipant.find({
            roomId,
            status: "active"
        }).select("userId").lean();

        const participantUserIds = [
            ...new Set([
                ...activeParticipants.map(item => String(item.userId)),
                String(ownerId)
            ])
        ];

        room.status = "ended";
        room.endedAt = new Date();
        room.activeVideoSeatNumbers = [];
        room.activeViewerCount = 0;
        await room.save();

        await Promise.all([
            LiveRoomParticipant.updateMany(
                { roomId, status: "active" },
                {
                    $set: {
                        status: "left",
                        leftAt: new Date(),
                        audioEnabled: false,
                        videoEnabled: false
                    }
                }
            ),

            LiveRoomJoinRequest.updateMany(
                { roomId, status: "pending" },
                {
                    $set: {
                        status: "expired",
                        respondedAt: new Date()
                    }
                }
            )
        ]);

        return {
            success: true,
            roomId: idOf(room._id),
            ended: true,
            participantUserIds
        };
    }

    async function getLiveKitParticipant(roomId, userId) {
        const room = await getRoom(roomId);
        await assertRoomActive(room);

        const participant = await getActiveParticipant(roomId, userId);

        if (!participant) {
            throw new LiveRoomError(
                "LiveKit ulanishi uchun xonada faol qatnashchi bo'lishingiz kerak.",
                403,
                "LIVEKIT_PARTICIPANT_REQUIRED"
            );
        }

        return { room, participant };
    }

    return {
        createRoom,
        listRooms,
        getRoomDetails,
        getLiveKitParticipant,
        joinRoom,
        approveJoinRequest,
        rejectJoinRequest,
        leaveRoom,
        kickParticipant,
        updateRoom,
        endRoom
    };
}

export { LiveRoomError };
