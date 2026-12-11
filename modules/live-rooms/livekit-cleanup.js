import { RoomServiceClient } from "livekit-server-sdk";
import { LiveRoom } from "./live-rooms.model.js";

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
