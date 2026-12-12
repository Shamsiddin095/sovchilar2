import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryReplSet } from "mongodb-memory-server";

const replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
const jwtSecret = "local-account-deletion-test-secret-32chars-min";
process.env.MONGO_URI = replicaSet.getUri();
process.env.DB_NAME = "sovchilar_account_deletion_test";
process.env.JWT_SECRET = jwtSecret;
process.env.VERCEL = "1";
process.env.FIREBASE_SERVICE_ACCOUNT = "";
process.env.TURN_URLS = "";

let server;
try {
    const serverModule = await import("../server.js");
    server = serverModule.default;
    globalThis.testSocketServer = serverModule.io;
    const health = await request(server).get("/health");
    assert.equal(health.status, 200, "temporary MongoDB replica set should connect");
    for (const path of ["/privacy-policy", "/terms", "/delete-account"]) {
        const page = await request(server).get(path);
        assert.equal(page.status, 200, `${path} should be publicly reachable`);
    }
    const User = mongoose.models.User;
    const Conversation = mongoose.models.Conversation;
    const Message = mongoose.models.Message;
    const AuthSession = mongoose.models.AuthSession;
    const TrustedDevice = mongoose.models.TrustedDevice;
    const Wallet = mongoose.models.Wallet;
    const WalletTransaction = mongoose.models.WalletTransaction;

    const passHash = await bcrypt.hash("Strong-Test-Pass-123", 4);
    const [owner, peer] = await User.create([
        { name: "Deletion test", username: "delete_test", password: passHash, age: 30, gender: "male", isActive: true },
        { name: "Peer test", username: "peer_test", password: passHash, age: 28, gender: "female", isActive: true }
    ]);
    owner.avatar = { data: Buffer.from("test-avatar"), contentType: "image/webp", updatedAt: new Date() };
    await owner.save();
    const publicAvatar = await request(server).get(`/api/users/${owner._id}/avatar`);
    assert.equal(publicAvatar.status, 401, "avatars should require an authenticated session");
    const device = await TrustedDevice.create({ userId: owner._id, tokenHash: "test-device-token-hash", label: "Test device" });
    const sessionId = "delete-test-session";
    await AuthSession.create({ sessionId, userId: owner._id, deviceId: device._id, expiresAt: new Date(Date.now() + 60_000) });
    await Wallet.create({ userId: owner._id, balance: 2 });
    await WalletTransaction.create({ userId: owner._id, type: "credit", amount: 2, balanceAfter: 2, idempotencyKey: "delete-test-wallet", description: "test" });

    const conversation = await Conversation.create({ participants: [owner._id, peer._id] });
    const ownMessage = await Message.create({ conversation: conversation._id, sender: owner._id, receiver: peer._id, text: "remove my data" });
    const peerMessage = await Message.create({ conversation: conversation._id, sender: peer._id, receiver: owner._id, text: "keep peer data" });
    conversation.lastMessage = ownMessage._id;
    conversation.lastMessageText = ownMessage.text;
    await conversation.save();

    const cookie = `muloq_token=${jwt.sign({ userId: String(owner._id), sessionId }, jwtSecret, { expiresIn: "1h" })}`;
    const wrongPassword = await request(server).delete("/api/account").set("Cookie", cookie).send({ password: "incorrect" });
    assert.equal(wrongPassword.status, 401, "wrong password must not delete an account");
    assert.ok(await User.exists({ _id: owner._id }), "account must still exist after wrong password");

    const result = await request(server).delete("/api/account").set("Cookie", cookie).send({ password: "Strong-Test-Pass-123" });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.status, "completed");
    assert.ok(result.body.requestToken, "status token should be returned");
    assert.equal(await User.exists({ _id: owner._id }), null, "profile should be deleted");
    assert.equal(await AuthSession.exists({ sessionId }), null, "session should be revoked/deleted");
    assert.equal(await TrustedDevice.exists({ _id: device._id }), null, "trusted device should be deleted");
    assert.equal(await Wallet.exists({ userId: owner._id }), null, "wallet should be deleted");
    assert.equal(await WalletTransaction.exists({ userId: owner._id }), null, "wallet transactions should be deleted");
    assert.equal(await Message.exists({ _id: ownMessage._id }), null, "user-authored message should be deleted");
    assert.ok(await Message.exists({ _id: peerMessage._id }), "peer-authored message should be preserved");
    const updatedConversation = await Conversation.findById(conversation._id).lean();
    assert.deepEqual(updatedConversation.participants.map(String), [String(peer._id)], "peer should retain the conversation");
    assert.equal(String(updatedConversation.lastMessage), String(peerMessage._id), "conversation preview should point to retained message");

    const staleRequest = await request(server).get("/api/profile").set("Cookie", cookie);
    assert.equal(staleRequest.status, 401, "old session must no longer access authenticated APIs");
    const status = await request(server).get(`/api/public/account-deletion-requests/${result.body.requestToken}`);
    assert.equal(status.status, 200);
    assert.equal(status.body.status, "completed");

    const [webUser] = await User.create([{ name: "Web deletion", username: "web_delete", password: passHash, isActive: true }]);
    const webResult = await request(server).post("/api/public/account-deletion-requests").send({ username: "web_delete", password: "Strong-Test-Pass-123" });
    assert.equal(webResult.status, 200, JSON.stringify(webResult.body));
    assert.equal(await User.exists({ _id: webUser._id }), null, "external request should delete the verified account");
    console.log("Account deletion integration checks passed.");
} finally {
    await globalThis.testSocketServer?.close().catch(() => {});
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    await mongoose.disconnect().catch(() => {});
    await replicaSet.stop();
}
