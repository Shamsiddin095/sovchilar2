import express from "express";
import { createLiveRoomsController } from "./live-rooms.controller.js";

export function createLiveRoomsRouter({ service, requireAuth, io }) {
    if (typeof requireAuth !== "function") {
        throw new Error("Live Rooms router uchun requireAuth middleware kerak.");
    }

    const router = express.Router();
    const controller = createLiveRoomsController(service, io);

    router.use(requireAuth);

    router.get("/", controller.listRooms);
    router.post("/", controller.createRoom);

    router.get("/:roomId", controller.getRoom);
    router.post("/:roomId/token", controller.liveKitToken);
    router.patch("/:roomId", controller.updateRoom);

    router.post("/:roomId/join", controller.joinRoom);
    router.post(
        "/:roomId/requests/:requestId/approve",
        controller.approveRequest
    );
    router.post(
        "/:roomId/requests/:requestId/reject",
        controller.rejectRequest
    );

    router.post("/:roomId/leave", controller.leaveRoom);
    router.post("/:roomId/kick/:userId", controller.kickParticipant);
    router.post("/:roomId/end", controller.endRoom);

    return router;
}
