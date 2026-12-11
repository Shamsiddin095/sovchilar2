import mongoose from "mongoose";
import { AccessToken } from "livekit-server-sdk";
import { deleteLiveKitRoomIfExists } from "./livekit-cleanup.js";

import {
    validatePurchaseRoom,
    validateJoinPrivateRoom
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

function emitRoomEnded(io, roomId) {
    emitRoomEvent(io, roomId, "live-room:ended");
}

export function createLiveRoomsController(service, io) {
    if (!service) {
        throw new Error("Live Rooms controller uchun service kerak.");
    }

    return {
        catalog: async (req, res) => {
            try {
                const result = await service.getCatalog(getUserId(req));
                return res.json({ success: true, ...result });
            } catch (error) {
                return sendError(res, error);
            }
        },

        invitees: async (req, res) => {
            try {
                const result = await service.searchInviteCandidates(
                    getUserId(req),
                    req.query.q || ""
                );

                return res.json({
                    success: true,
                    users: result
                });
            } catch (error) {
                return sendError(res, error);
            }
        },

        purchaseRoom: async (req, res) => {
            try {
                const validation = validatePurchaseRoom(req.body || {});

                if (!validation.valid) {
                    return res.status(400).json({
                        success: false,
                        code: "VALIDATION_ERROR",
                        message: validation.message
                    });
                }

                const result = await service.purchaseRoom(
                    getUserId(req),
                    validation.value
                );

                emitParticipantsUpdated(io, result.room._id);

                return res.status(201).json({
                    success: true,
                    ...result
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

                const accessToken = new AccessToken(apiKey, apiSecret, {
                    identity: String(userId),
                    ttl: "10m"
                });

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

        joinRoom: async (req, res) => {
            try {
                validateParamId(req.params.roomId, "Xona");

                const result = await service.joinRoom(
                    req.params.roomId,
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

        joinPrivateRoom: async (req, res) => {
            try {
                validateParamId(req.params.roomId, "Xona");

                const validation = validateJoinPrivateRoom(req.body || {});
                if (!validation.valid) {
                    return res.status(400).json({
                        success: false,
                        code: "VALIDATION_ERROR",
                        message: validation.message
                    });
                }

                const result = await service.joinPrivateRoom(
                    req.params.roomId,
                    getUserId(req),
                    validation.value.code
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

        leaveRoom: async (req, res) => {
            try {
                validateParamId(req.params.roomId, "Xona");

                const result = await service.leaveRoom(
                    req.params.roomId,
                    getUserId(req)
                );

                if (result.ended) {
                    emitRoomEnded(io, req.params.roomId);
                } else {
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

        connectionReady: async (req, res) => {
            try {
                validateParamId(req.params.roomId, "Xona");

                const result = await service.markConnectionReady(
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

        expireRoom: async (req, res) => {
            try {
                validateParamId(req.params.roomId, "Xona");

                const result = await service.expireRoomIfDue(
                    req.params.roomId
                );

                if (result.ended) {
                    emitRoomEnded(io, req.params.roomId);
                    await deleteLiveKitRoomIfExists(req.params.roomId);
                }

                return res.json({
                    success: true,
                    ...result
                });
            } catch (error) {
                return sendError(res, error);
            }
        },

        connectionFailed: async (req, res) => {
            try {
                validateParamId(req.params.roomId, "Xona");

                const result = await service.markConnectionFailed(
                    req.params.roomId,
                    getUserId(req)
                );

                if (result.ended) {
                    emitRoomEnded(io, req.params.roomId);
                } else {
                    emitParticipantsUpdated(io, req.params.roomId);
                }

                return res.json({
                    success: true,
                    ...result
                });
            } catch (error) {
                return sendError(res, error);
            }
        }
    };
}
