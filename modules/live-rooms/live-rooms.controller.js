import mongoose from "mongoose";
import { AccessToken } from "livekit-server-sdk";

import {
    validateCreateRoom,
    validateUpdateRoom,
    validateJoinRoom
} from "./live-rooms.validation.js";

const validId = value => mongoose.Types.ObjectId.isValid(value);

const getUserId = req => req.user?._id;

function sendError(res, error) {
    const status = Number(error?.statusCode) || 500;

    if (status >= 500) {
        console.error("[LIVE ROOMS]", error);
    }

    return res.status(status).json({
        success: false,
        code: error?.code || "LIVE_ROOM_SERVER_ERROR",
        message: status >= 500
            ? "Live Rooms serverida xatolik yuz berdi."
            : error.message
    });
}

function validateParamId(value, label) {
    if (!validId(value)) {
        const error = new Error(`${label} ID noto'g'ri.`);
        error.statusCode = 400;
        error.code = "INVALID_ID";
        throw error;
    }
}

function emitRoomEvent(io, roomId, event, payload = {}) {
    if (!io || !roomId) return;

    io.to(`live-room:${roomId}`).emit(event, {
        roomId: String(roomId),
        ...payload
    });
}

function emitParticipantsUpdated(io, roomId) {
    emitRoomEvent(io, roomId, "live-room:participants-updated");
}

function emitRoomEndedToParticipants(io, roomId, participantUserIds = []) {
    console.log("[LIVE ROOM END] Xona:", String(roomId));
    console.log("[LIVE ROOM END] Qatnashchilar:", participantUserIds);

    emitRoomEvent(io, roomId, "live-room:ended");

    for (const userId of participantUserIds) {
        if (!userId) continue;

        const channel = `user:${String(userId)}`;

        const socketIds = [
            ...(io?.sockets?.adapter?.rooms?.get(channel) || [])
        ];

        console.log("[LIVE ROOM END] Hodisa yuborilmoqda:", channel);
        console.log("[LIVE ROOM END] Kanal socketlari:", socketIds);

        io?.to(channel).emit("live-room:ended", {
            roomId: String(roomId)
        });
    }
}

export function createLiveRoomsController(service, io) {
    if (!service) {
        throw new Error("Live Rooms controller uchun service kerak.");
    }

    return {
        liveKitToken: async (req, res) => {
            try {
                validateParamId(req.params.roomId, "Xona");

                const apiKey = process.env.LIVEKIT_API_KEY;
                const apiSecret = process.env.LIVEKIT_API_SECRET;
                const serverUrl = process.env.LIVEKIT_URL;

                if (!apiKey || !apiSecret || !serverUrl) {
                    const error = new Error(
                        "LiveKit server sozlamalari to'liq kiritilmagan."
                    );
                    error.statusCode = 503;
                    error.code = "LIVEKIT_NOT_CONFIGURED";
                    throw error;
                }

                const userId = getUserId(req);

                const { room, participant } =
                    await service.getLiveKitParticipant(
                        req.params.roomId,
                        userId
                    );

                const roomName = "chatme-live-" + String(room._id);
                const canPublish =
                    participant.role !== "viewer" &&
                    participant.isVideoParticipant === true;

                const accessToken = new AccessToken(
                    apiKey,
                    apiSecret,
                    {
                        identity: String(userId),
                        ttl: "10m"
                    }
                );

                accessToken.addGrant({
                    roomJoin: true,
                    room: roomName,
                    canPublish,
                    canSubscribe: true,
                    canPublishData: canPublish
                });

                const token = await accessToken.toJwt();

                return res.json({
                    success: true,
                    serverUrl,
                    roomName,
                    token,
                    role: participant.role,
                    canPublish
                });
            } catch (error) {
                return sendError(res, error);
            }
        },

        createRoom: async (req, res) => {
            try {
                const validation = validateCreateRoom(req.body);

                if (!validation.valid) {
                    return res.status(400).json({
                        success: false,
                        code: "VALIDATION_ERROR",
                        message: validation.message
                    });
                }

                const room = await service.createRoom(
                    getUserId(req),
                    validation.value
                );

                return res.status(201).json({
                    success: true,
                    room
                });
            } catch (error) {
                return sendError(res, error);
            }
        },

        listRooms: async (req, res) => {
            try {
                const result = await service.listRooms({
                    page: req.query.page,
                    limit: req.query.limit,
                    userId: getUserId(req)
                });

                return res.json({
                    success: true,
                    ...result
                });
            } catch (error) {
                return sendError(res, error);
            }
        },

        getRoom: async (req, res) => {
            try {
                validateParamId(req.params.roomId, "Xona");

                const result = await service.getRoomDetails(
                    req.params.roomId,
                    getUserId(req)
                );

                return res.json({
                    success: true,
                    ...result
                });
            } catch (error) {
                return sendError(res, error);
            }
        },

        updateRoom: async (req, res) => {
            try {
                validateParamId(req.params.roomId, "Xona");

                const validation = validateUpdateRoom(req.body);

                if (!validation.valid) {
                    return res.status(400).json({
                        success: false,
                        code: "VALIDATION_ERROR",
                        message: validation.message
                    });
                }

                const room = await service.updateRoom(
                    req.params.roomId,
                    getUserId(req),
                    validation.value
                );

                return res.json({
                    success: true,
                    room
                });
            } catch (error) {
                return sendError(res, error);
            }
        },

        joinRoom: async (req, res) => {
            try {
                validateParamId(req.params.roomId, "Xona");

                const validation = validateJoinRoom(req.body || {});

                if (!validation.valid) {
                    return res.status(400).json({
                        success: false,
                        code: "VALIDATION_ERROR",
                        message: validation.message
                    });
                }

                const result = await service.joinRoom(
                    req.params.roomId,
                    getUserId(req),
                    validation.value.requestedRole
                );

                if (result.status === "joined") {
                    emitParticipantsUpdated(io, req.params.roomId);
                }

                return res.json({
                    success: true,
                    ...result
                });
            } catch (error) {
                return sendError(res, error);
            }
        },

        approveRequest: async (req, res) => {
            try {
                validateParamId(req.params.roomId, "Xona");
                validateParamId(req.params.requestId, "So'rov");

                const result = await service.approveJoinRequest(
                    req.params.roomId,
                    req.params.requestId,
                    getUserId(req)
                );

                emitParticipantsUpdated(io, req.params.roomId);

                return res.json({
                    success: true,
                    ...result
                });
            } catch (error) {
                return sendError(res, error);
            }
        },

        rejectRequest: async (req, res) => {
            try {
                validateParamId(req.params.roomId, "Xona");
                validateParamId(req.params.requestId, "So'rov");

                const request = await service.rejectJoinRequest(
                    req.params.roomId,
                    req.params.requestId,
                    getUserId(req)
                );

                return res.json({
                    success: true,
                    request
                });
            } catch (error) {
                return sendError(res, error);
            }
        },

        leaveRoom: async (req, res) => {
            try {
                validateParamId(req.params.roomId, "Xona");

                const result = await service.leaveRoom(
                    req.params.roomId,
                    getUserId(req)
                );

                const {
                    participantUserIds = [],
                    ...publicResult
                } = result;

                if (result.ended) {
                    emitRoomEndedToParticipants(
                        io,
                        req.params.roomId,
                        participantUserIds
                    );
                } else {
                    emitParticipantsUpdated(io, req.params.roomId);
                }

                return res.json({
                    success: true,
                    ...publicResult
                });
            } catch (error) {
                return sendError(res, error);
            }
        },

        kickParticipant: async (req, res) => {
            try {
                validateParamId(req.params.roomId, "Xona");
                validateParamId(req.params.userId, "Foydalanuvchi");

                const participant = await service.kickParticipant(
                    req.params.roomId,
                    req.params.userId,
                    getUserId(req)
                );

                emitRoomEvent(io, req.params.roomId, "live-room:participant-removed", {
                    userId: String(req.params.userId)
                });
                emitParticipantsUpdated(io, req.params.roomId);

                return res.json({
                    success: true,
                    participant
                });
            } catch (error) {
                return sendError(res, error);
            }
        },

        endRoom: async (req, res) => {
            try {
                validateParamId(req.params.roomId, "Xona");

                const result = await service.endRoom(
                    req.params.roomId,
                    getUserId(req)
                );

                const {
                    participantUserIds = [],
                    ...publicResult
                } = result;

                emitRoomEndedToParticipants(
                    io,
                    req.params.roomId,
                    participantUserIds
                );

                return res.json({
                    success: true,
                    ...publicResult
                });
            } catch (error) {
                return sendError(res, error);
            }
        }
    };
}
