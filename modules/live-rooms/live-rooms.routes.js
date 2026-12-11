import express from "express";
import { createLiveRoomsController } from "./live-rooms.controller.js";

export function createLiveRoomsRouter({ service, requireAuth, io }) {
    if (typeof requireAuth !== "function") {
        throw new Error("Live Rooms router uchun requireAuth middleware kerak.");
    }

    const router = express.Router();
    const controller = createLiveRoomsController(service, io);

    router.use(requireAuth);

    router.get("/catalog", controller.catalog);
    router.get("/invitees", controller.invitees);
    router.post("/purchase", controller.purchaseRoom);

    router.get("/", controller.listRooms);

    router.post("/:roomId/join", controller.joinRoom);
    router.post("/:roomId/join-private", controller.joinPrivateRoom);
    router.post("/:roomId/token", controller.liveKitToken);
    router.post("/:roomId/connection-ready", controller.connectionReady);
    router.post("/:roomId/expire", controller.expireRoom);
    router.post("/:roomId/connection-failed", controller.connectionFailed);
    router.post("/:roomId/leave", controller.leaveRoom);

    router.get("/:roomId", controller.getRoom);

    return router;
}
