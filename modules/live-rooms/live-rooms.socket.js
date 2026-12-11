import mongoose from "mongoose";

import {
    LiveRoom,
    LiveRoomParticipant
} from "./live-rooms.model.js";

const roomChannel = roomId => `live-room:${roomId}`;

function sendSocketError(socket, message, code = "LIVE_ROOM_SOCKET_ERROR") {
    socket.emit("live-room:error", { message, code });
}

export function attachLiveRoomSockets(io) {
    if (!io) {
        throw new Error("Live Rooms Socket uchun mavjud Socket.IO serveri kerak.");
    }

    io.on("connection", socket => {
        const userId = socket.userId;

        if (!userId) return;

        // Faqat faol qatnashchi xona kanaliga qo'shila oladi.
        socket.on("live-room:subscribe", async payload => {
            try {
                const roomId = String(payload?.roomId || "");

                if (!mongoose.Types.ObjectId.isValid(roomId)) {
                    return sendSocketError(
                        socket,
                        "Xona identifikatori noto'g'ri.",
                        "INVALID_ROOM_ID"
                    );
                }

                const participant = await LiveRoomParticipant.findOne({
                    roomId,
                    userId,
                    status: "active"
                }).select("_id role");

                if (!participant) {
                    return sendSocketError(
                        socket,
                        "Bu xona hodisalarini tinglash uchun a'zo bo'lishingiz kerak.",
                        "ROOM_MEMBERSHIP_REQUIRED"
                    );
                }

                const room = await LiveRoom.findOne({
                    _id: roomId,
                    status: { $in: ["active", "full"] }
                }).select("_id");

                if (!room) {
                    return sendSocketError(
                        socket,
                        "Xona faol emas yoki topilmadi.",
                        "ROOM_NOT_ACTIVE"
                    );
                }

                await socket.join(roomChannel(roomId));

                socket.emit("live-room:subscribed", {
                    roomId,
                    role: participant.role
                });
            } catch (error) {
                console.error("[LIVE ROOM SOCKET SUBSCRIBE]", error);

                sendSocketError(
                    socket,
                    "Xona kanaliga ulanishda xatolik yuz berdi."
                );
            }
        });

        // Foydalanuvchi xona kanalidan chiqadi.
        socket.on("live-room:unsubscribe", async payload => {
            try {
                const roomId = String(payload?.roomId || "");

                if (!mongoose.Types.ObjectId.isValid(roomId)) {
                    return sendSocketError(
                        socket,
                        "Xona identifikatori noto'g'ri.",
                        "INVALID_ROOM_ID"
                    );
                }

                await socket.leave(roomChannel(roomId));

                socket.emit("live-room:unsubscribed", { roomId });
            } catch (error) {
                console.error("[LIVE ROOM SOCKET UNSUBSCRIBE]", error);

                sendSocketError(
                    socket,
                    "Xona kanalidan chiqishda xatolik yuz berdi."
                );
            }
        });
    });

    console.log("[LIVE ROOMS] Socket.IO handlers registered.");
}
