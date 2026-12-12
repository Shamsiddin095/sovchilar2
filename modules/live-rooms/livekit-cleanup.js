import { RoomServiceClient } from "livekit-server-sdk";
import { LiveRoom } from "./live-rooms.model.js";


export async function removeLiveKitParticipant(roomId, userId) {
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const serverUrl = process.env.LIVEKIT_URL;

    if (!apiKey || !apiSecret || !serverUrl) {
        const error = new Error("LiveKit server sozlamalari to'liq kiritilmagan.");
        error.statusCode = 503;
        error.code = "LIVEKIT_NOT_CONFIGURED";
        throw error;
    }

    const roomName = "chatme-live-" + String(roomId);
    const client = new RoomServiceClient(serverUrl, apiKey, apiSecret);

    try {
        await client.removeParticipant(roomName, String(userId));
        return { success: true, removed: true, roomName };
    } catch (error) {
        const message = String(error?.message || "").toLowerCase();
        if (
            message.includes("participant") &&
            (message.includes("not found") || message.includes("does not exist"))
        ) {
            return { success: true, removed: false, roomName };
        }
        if (message.includes("room") && (message.includes("not found") || message.includes("does not exist"))) {
            return { success: true, removed: false, roomName };
        }
        throw error;
    }
}

export async function deleteLiveKitRoomIfExists(roomId) {
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const serverUrl = process.env.LIVEKIT_URL;

    if (!apiKey || !apiSecret || !serverUrl) {
        const error = new Error("LiveKit server sozlamalari to'liq kiritilmagan.");
        error.statusCode = 503;
        error.code = "LIVEKIT_NOT_CONFIGURED";
        throw error;
    }

    const roomName = "chatme-live-" + String(roomId);
    const client = new RoomServiceClient(serverUrl, apiKey, apiSecret);

    const rooms = await client.listRooms([roomName]);
    const exists = rooms.some(room => room.name === roomName);

    if (exists) {
        await client.deleteRoom(roomName);
    }

    await LiveRoom.updateOne(
        {
            _id: roomId,
            status: "ended",
            liveKitDeletedAt: null
        },
        {
            $set: { liveKitDeletedAt: new Date() }
        }
    );

    return {
        success: true,
        roomName,
        alreadyAbsent: !exists
    };
}
