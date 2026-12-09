import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";


"use strict";

let muloqSocket = null;
window.getMuloqSocket = () => muloqSocket;

// LIVE VIDEO CALL — WebRTC holati
let videoCallPeerConnection = null;
let videoCallLocalStream = null;
let videoCallConversationId = null;
let videoCallRemoteUserId = null;
let videoCallPendingIncoming = null;
let videoCallQueuedIceCandidates = [];
let videoCallRole = null;
let videoCallMicEnabled = true;
let videoCallCameraEnabled = true;
let videoCallIsEnding = false;
let videoCallConnectedNotified = false;
const messageNotificationAudio = new Audio("./sounds/sms.mp3");

messageNotificationAudio.preload = "auto";
messageNotificationAudio.volume = 0.7;

let notificationSoundReady = false;
let notificationSoundUnlocking = false;

async function unlockNotificationSound() {
    if (notificationSoundReady || notificationSoundUnlocking) return;

    notificationSoundUnlocking = true;

    try {
        messageNotificationAudio.pause();
        messageNotificationAudio.currentTime = 0;

        await messageNotificationAudio.play();

        messageNotificationAudio.pause();
        messageNotificationAudio.currentTime = 0;

        notificationSoundReady = true;
        console.log("Bildirishnoma ovozi tayyor!");
    } catch (error) {
        if (error?.name !== "AbortError") {
            console.warn("Ovozga ruxsat berilmadi:", error);
        }
    } finally {
        notificationSoundUnlocking = false;
    }
}

function playMessageNotificationSound() {
    if (!notificationSoundReady) return;

    messageNotificationAudio.currentTime = 0;

    messageNotificationAudio.play().catch(error => {
        console.warn("Xabar ovozida xatolik:", error);
    });
}

document.addEventListener(
    "pointerdown",
    unlockNotificationSound,
    { once: true }
);

document.addEventListener(
    "keydown",
    unlockNotificationSound,
    { once: true }
);

let pushNotificationsInitialized = false;

async function initializePushNotifications() {
    if (!Capacitor.isNativePlatform()) return;
    if (!state.isAuthenticated || !state.currentUser) return;
    if (pushNotificationsInitialized) return;

    pushNotificationsInitialized = true;

    try {
        await PushNotifications.addListener("registration", async (token) => {
            console.log("FCM token olindi.");
            try {
                await apiRequest("/api/push-token", {
                    method: "POST",
                    body: { token: token.value }
                });
                console.log("Push token serverga saqlandi.");
            } catch (error) {
                console.error("Push tokenni saqlash xatosi:", error);
            }
        });

        await PushNotifications.addListener("registrationError", error => {
            console.error("FCM registration xatosi:", error);
        });

        await PushNotifications.addListener("pushNotificationReceived", notification => {
            console.log("Push xabar olindi:", notification);
        });

        await PushNotifications.addListener("pushNotificationActionPerformed", action => {
            console.log("Push bosildi:", action);
        });

        let permission = await PushNotifications.checkPermissions();
        if (permission.receive === "prompt") {
            permission = await PushNotifications.requestPermissions();
        }

        if (permission.receive !== "granted") {
            pushNotificationsInitialized = false;
            console.warn("Bildirishnoma ruxsati berilmagan.");
            return;
        }

        await PushNotifications.createChannel({
            id: "chat_messages_v2",
            name: "ChatMe xabarlari",
            description: "Yangi xabarlar haqida bildirishnomalar",
            importance: 5,
            sound: "sms",
            vibration: true
        });

        await PushNotifications.register();
        console.log("FCM ro'yxatdan o'tkazish boshlandi.");

    } catch (error) {
        pushNotificationsInitialized = false;
        console.error("Push ishga tushmadi:", error);
    }
}

function initializeSocketConnection() {
    if (!state.isAuthenticated || !state.currentUser) {
        console.warn("Socket ulanishi uchun foydalanuvchi tizimga kirmagan.");
        return;
    }

    if (muloqSocket) {
        if (muloqSocket.connected || muloqSocket.active) {
            return;
        }

        muloqSocket.connect();
        return;
    }

    if (typeof io !== "function") {
        console.error("Socket.IO kutubxonasi yuklanmagan!");
        return;
    }

   muloqSocket = io(APP_CONFIG.apiBaseUrl, {
    withCredentials: true,

    // Vercel uchun WebSocket transporti
    transports: ["websocket"],

    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000
});

    // Live Rooms moduliga Socket.IO yaratilganini bildirish.
    window.dispatchEvent(new Event("muloq-socket-ready"));

    // Socket muvaffaqiyatli ulanganda
    muloqSocket.on("connect", async () => {
        console.log("Muloq Socket.IO ulandi:", muloqSocket.id);

        if (!state.isAuthenticated) return;
await loadUsersFromServer();
await loadConversationsFromServer();
        // Faol suhbat xonasiga qayta ulanamiz
        const selectedUser = getSelectedUser();

        if (selectedUser?.id) {
            try {
                const conversation = await ensureServerConversation(
                    selectedUser.id
                );

                if (conversation?.serverId) {
                    muloqSocket.emit(
                        "conversation:join",
                        conversation.serverId
                    );
                }
            } catch (error) {
                console.error(
                    "Suhbat xonasiga ulanish xatosi:",
                    error
                );
            }
        }
    });

    // YANGI FOYDALANUVCHI RO'YXATDAN O'TGANDA
    muloqSocket.on("user:created", data => {
        if (!data?.user || !state.currentUser) return;

        let newUser;

        try {
            newUser = normalizeUserResponse(data.user);
        } catch (error) {
            console.error("Yangi foydalanuvchini o'qish xatosi:", error);
            return;
        }

        if (!newUser.id) return;

        // O'zimizni ro'yxatga qo'shmaymiz
        if (
            String(newUser.id) === String(state.currentUser.id)
        ) {
            return;
        }

        // Bloklangan foydalanuvchini ko'rsatmaymiz
        if (
            state.blockedUsers.some(
                id => String(id) === String(newUser.id)
            )
        ) {
            return;
        }

        const existingIndex = state.users.findIndex(
            user => String(user.id) === String(newUser.id)
        );

        if (existingIndex !== -1) {
            state.users[existingIndex] = {
                ...state.users[existingIndex],
                ...newUser
            };
        } else {
            state.users.unshift(newUser);
        }

        renderPeople();
        renderOnlineUsers();
        renderChats();
        saveState();

        console.log(
            "Yangi foydalanuvchi avtomatik qo'shildi:",
            newUser.name
        );
    });

    // Online / offline holati o'zgarganda
    muloqSocket.on("user:status", data => {
        if (!data || !data.userId) return;

        const user = state.users.find(
            item => String(item.id) === String(data.userId)
        );

        if (!user) return;

        user.online = Boolean(data.online);
        user.lastSeen = data.lastSeen || null;

        renderPeople();
        renderChats();

        const selectedUser = getSelectedUser();

        if (String(selectedUser?.id) === String(data.userId)) {
            DOM.chatUserStatus.textContent = user.online
                ? "Online"
                : "Offline";

            DOM.chatOnlineIndicator.hidden = !user.online;

            renderProfile(user);
        }

        console.log(
            "Foydalanuvchi holati o'zgardi:",
            user.name,
            user.online ? "ONLINE" : "OFFLINE"
        );
    });

    // Yangi xabar
    // FACE-TO-CHAT: yangi video kelganida bildirishnoma
    muloqSocket.on("face-chat:video-ready", async data => {
        if (!data?.conversationId || !state.currentUser) return;

        console.log("FACE-TO-CHAT: yangi video taklifi:", data);

        await loadConversationsFromServer();

        const sender = state.users.find(
            user => String(user.id) === String(data.senderId)
        );

        showNotification(
            `${sender?.name || "Foydalanuvchi"} sizga Face-to-Chat videosini yubordi!`,
            "success"
        );

        renderChats();

        if (String(state.selectedUserId) === String(data.senderId)) {
            // Yangi video kelganda eski video manbasi va holatini tozalaymiz.
            clearFaceChatVideoElements();
            await refreshFaceChatPanel(data.senderId);
        }
    });

    // FACE-TO-CHAT: video ko'rildi
    muloqSocket.on("face-chat:video-viewed", async data => {
        if (!data?.conversationId || !state.currentUser) return;

        console.log("FACE-TO-CHAT: video ko'rildi:", data);

        if (!state.selectedUserId) return;

        const conversation = getConversation(state.selectedUserId);

        if (String(conversation?.serverId) === String(data.conversationId)) {
            await refreshFaceChatPanel(state.selectedUserId);
            showNotification("Suhbatdoshingiz videongizni ko'rdi.", "success");
        }
    });

    // FACE-TO-CHAT: ikkinchi tomon rozilik berdi
    muloqSocket.on("face-chat:consent-updated", async data => {
        if (!data?.conversationId || !state.currentUser) return;

        console.log("FACE-TO-CHAT: rozilik yangilandi:", data);

        if (!state.selectedUserId) return;

        const conversation = getConversation(state.selectedUserId);

        if (String(conversation?.serverId) === String(data.conversationId)) {
            await refreshFaceChatPanel(state.selectedUserId);
            showNotification("Suhbatdoshingiz tanishishni davom ettirishga rozilik berdi.", "success");
        }
    });

    // FACE-TO-CHAT: ikkala tomon rozilik berdi, chat ochildi
    muloqSocket.on("face-chat:unlocked", async data => {
        if (!data?.conversationId || !state.currentUser) return;

        console.log("FACE-TO-CHAT: chat ochildi:", data);

        if (!state.selectedUserId) return;

        const conversation = getConversation(state.selectedUserId);

        if (String(conversation?.serverId) === String(data.conversationId)) {
            await playFaceChatUnlockAnimation(
                state.selectedUserId,
                data.conversationId
            );
        }
    });

    // FACE-TO-CHAT: 24 soatlik taklif muddati tugadi
    muloqSocket.on("face-chat:expired", async data => {
        if (!data?.conversationId || !state.currentUser) return;

        console.log("FACE-TO-CHAT: taklif muddati tugadi:", data);

        if (!state.selectedUserId) return;

        const conversation = getConversation(state.selectedUserId);

        if (String(conversation?.serverId) === String(data.conversationId)) {
            await refreshFaceChatPanel(state.selectedUserId);
            showNotification("Face-to-Chat taklifining 24 soatlik muddati tugadi.", "error");
        }
    });

    // FACE-TO-CHAT: qayta yuborilgan taklif
    muloqSocket.on("face-chat:restarted", async data => {
        if (!data?.conversationId || !state.currentUser || !state.selectedUserId) return;

        const conversation = getConversation(state.selectedUserId);
        if (String(conversation?.serverId) === String(data.conversationId)) {
            await refreshFaceChatPanel(state.selectedUserId);
            showNotification("Yangi Face-to-Chat taklifi yuborildi.", "success");
        }
    });

    // FACE-TO-CHAT: taklif rad etildi
    muloqSocket.on("face-chat:declined", async data => {
        if (!data?.conversationId || !state.currentUser) return;

        console.log("FACE-TO-CHAT: taklif rad etildi:", data);

        if (!state.selectedUserId) return;

        const conversation = getConversation(state.selectedUserId);

        if (String(conversation?.serverId) === String(data.conversationId)) {
            await refreshFaceChatPanel(state.selectedUserId);
            showNotification("Face-to-Chat taklifi rad etildi.", "error");
        }
    });

    muloqSocket.on("message:new", message => {
        console.log("YANGI XABAR KELDI:", message);
        handleIncomingSocketMessage(message);
    });

    // Xabar yuborildi
    muloqSocket.on("message:sent", message => {
        console.log("Xabar serverga yuborildi:", message);
    });

    // Xabar qabul qiluvchi tomonidan o'qilganda
    muloqSocket.on("message:read", data => {
        if (!data || !Array.isArray(data.messageIds)) return;

        const readIds = new Set(data.messageIds.map(String));

        Object.keys(state.messages).forEach(userId => {
            state.messages[userId] = (state.messages[userId] || [])
                .map(message => {
                    const messageId = String(
                        message.id || message._id || ""
                    );

                    if (
                        readIds.has(messageId) &&
                        String(message.senderId) ===
                            String(state.currentUser?.id)
                    ) {
                        return {
                            ...message,
                            isRead: true,
                            status: "read",
                            readAt: data.readAt ||
                                new Date().toISOString()
                        };
                    }

                    return message;
                });
        });

        renderMessages();
        renderChats();
        saveState();

        console.log("Xabarlar o'qildi:", data.messageIds);
    });

    // Xabarlar ikkala foydalanuvchidan ham o'chirilganda
    muloqSocket.on("message:deleted", data => {
        if (!data || !Array.isArray(data.messageIds)) return;

        const deletedIds = new Set(data.messageIds.map(String));

        Object.keys(state.messages).forEach(userId => {
            state.messages[userId] = (state.messages[userId] || [])
                .filter(message =>
                    !deletedIds.has(
                        String(message.id || message._id || "")
                    )
                );
        });

        if (Array.isArray(state.selectedMessageIds)) {
            state.selectedMessageIds =
                state.selectedMessageIds.filter(
                    id => !deletedIds.has(String(id))
                );
        }

        renderMessages();
        renderChats();
        saveState();

        console.log(
            "Xabarlar ikkala tomondan o'chirildi:",
            data.messageIds
        );
    });

    // Socket uzildi
    // LIVE VIDEO CALL — SOCKET EVENTLARI
    muloqSocket.on("video-call:incoming", data => {
        if (!data?.conversationId || !data?.callerId) return;

        if (videoCallConversationId || videoCallPendingIncoming) {
            muloqSocket.emit("video-call:decline", {
                conversationId: data.conversationId
            });
            return;
        }

        videoCallPendingIncoming = {
            conversationId: String(data.conversationId),
            callerId: String(data.callerId)
        };

        const caller = state.users.find(
            user => String(user.id) === String(data.callerId)
        );

        videoCallRingtoneStart();
        videoCallShowModal();
        DOM.videoCallTitle.textContent = "Kiruvchi video qo'ng'iroq";
        DOM.videoCallAcceptButton.hidden = false;
        DOM.videoCallDeclineButton.hidden = false;
        DOM.videoCallEndButton.hidden = true;

        videoCallSetStatus(
            (caller?.name || "Suhbatdoshingiz") + " sizga qo'ng'iroq qilmoqda."
        );

        showNotification("Sizga video qo'ng'iroq kelmoqda.", "success");
    });

    muloqSocket.on("video-call:ringing", data => {
        if (String(data?.conversationId) !== String(videoCallConversationId)) return;
        videoCallSetStatus("Chaqiruv yuborildi. Javob kutilmoqda...");
    });

    muloqSocket.on("video-call:accepted", async data => {
        if (
            String(data?.conversationId) !== String(videoCallConversationId) ||
            videoCallRole !== "caller"
        ) return;

        videoCallSetStatus("Qo'ng'iroq qabul qilindi. Ulanmoqda...");
        await videoCallCreateOffer();
    });

    muloqSocket.on("video-call:signal", data => {
        videoCallHandleSignal(data);
    });

    muloqSocket.on("video-call:declined", async data => {
        const eventId = String(data?.conversationId);
        const activeId = String(videoCallConversationId);
        const pendingId = String(videoCallPendingIncoming?.conversationId);

        if (eventId !== activeId && eventId !== pendingId) return;

        await videoCallEnd(false);
        showNotification("Suhbatdoshingiz qo'ng'iroqni rad etdi.", "error");
    });

    muloqSocket.on("video-call:no-answer", async data => {
        const eventId = String(data?.conversationId);
        const activeId = String(videoCallConversationId);
        const pendingId = String(videoCallPendingIncoming?.conversationId);

        if (eventId !== activeId && eventId !== pendingId) return;

        await videoCallEnd(false);
        showNotification("Qo'ng'iroqqa javob berilmadi.", "error");
    });

    muloqSocket.on("video-call:missed", async data => {
        if (
            String(data?.conversationId) ===
            String(videoCallPendingIncoming?.conversationId)
        ) {
            await videoCallEnd(false);
        }

        showNotification("Sizga o'tkazib yuborilgan video qo'ng'iroq bor.", "success");
    });

    muloqSocket.on("video-call:ended", async data => {
        const eventId = String(data?.conversationId);
        const activeId = String(videoCallConversationId);
        const pendingId = String(videoCallPendingIncoming?.conversationId);

        if (eventId !== activeId && eventId !== pendingId) return;

        await videoCallEnd(false);
        showNotification("Video qo'ng'iroq tugatildi.", "success");
    });

    muloqSocket.on("video-call:error", async data => {
        const message = data?.message || "Video qo'ng'iroqda xatolik yuz berdi.";
        if (videoCallConversationId) {
            await videoCallEnd(false);
        }
        showNotification(message, "error");
    });

    muloqSocket.on("connect_error", error => {
        console.error("SOCKET CONNECT XATOSI:", error.message, error);
    });

    muloqSocket.on("disconnect", reason => {
        console.log("Socket uzildi:", reason);
    });
}


/* =====================================================
   CHATME — LIVE VIDEO CALL / WEBRTC
   Face-to-Chat tanishuv videosidan mustaqil ishlaydi
===================================================== */

let videoCallRingtoneContext = null;
let videoCallRingtoneInterval = null;
let videoCallRingtoneTimeouts = [];

async function videoCallRingtoneUnlock() {
    try {
        const AudioContextClass =
            window.AudioContext || window.webkitAudioContext;

        if (!AudioContextClass) return;

        if (!videoCallRingtoneContext) {
            videoCallRingtoneContext = new AudioContextClass();
        }

        if (videoCallRingtoneContext.state === "suspended") {
            await videoCallRingtoneContext.resume();
        }

        if (
            videoCallPendingIncoming &&
            videoCallRingtoneInterval === null &&
            videoCallRingtoneContext.state === "running"
        ) {
            videoCallRingtoneStart();
        }
    } catch (error) {
        console.warn("Audio tizimini faollashtirib bo'lmadi:", error);
    }
}

document.addEventListener(
    "pointerdown",
    videoCallRingtoneUnlock,
    { passive: true }
);

document.addEventListener(
    "keydown",
    videoCallRingtoneUnlock
);

async function videoCallRingtoneStart() {
    if (videoCallRingtoneInterval !== null) return;

    try {
        const AudioContextClass =
            window.AudioContext || window.webkitAudioContext;

        if (!AudioContextClass) return;

        if (!videoCallRingtoneContext) {
            videoCallRingtoneContext = new AudioContextClass();
        }

        const context = videoCallRingtoneContext;

        if (context.state === "suspended") {
            await context.resume();
        }

        if (videoCallRingtoneInterval !== null) return;

        const playBeep = () => {
            if (context.state !== "running") return;

            const oscillator = context.createOscillator();
            const gain = context.createGain();
            const now = context.currentTime;

            oscillator.type = "sine";
            oscillator.frequency.setValueAtTime(440, now);

            gain.gain.setValueAtTime(0.0001, now);
            gain.gain.exponentialRampToValueAtTime(0.16, now + 0.03);
            gain.gain.setValueAtTime(0.16, now + 0.22);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);

            oscillator.connect(gain);
            gain.connect(context.destination);

            oscillator.start(now);
            oscillator.stop(now + 0.34);
        };

        const ringOnce = () => {
            playBeep();
            videoCallRingtoneTimeouts.push(
                setTimeout(playBeep, 420)
            );
        };

        ringOnce();

        videoCallRingtoneInterval = setInterval(ringOnce, 1800);
    } catch (error) {
        console.warn("Qo'ng'iroq ovozini ishga tushirib bo'lmadi:", error);
    }
}

function videoCallRingtoneStop() {
    if (videoCallRingtoneInterval !== null) {
        clearInterval(videoCallRingtoneInterval);
        videoCallRingtoneInterval = null;
    }

    videoCallRingtoneTimeouts.forEach(clearTimeout);
    videoCallRingtoneTimeouts = [];
}

function videoCallShowModal() {
    DOM.videoCallModal.hidden = false;
    DOM.videoCallAcceptButton.hidden = true;
    DOM.videoCallDeclineButton.hidden = true;
    DOM.videoCallEndButton.hidden = false;
    DOM.videoCallMicButton.disabled = false;
    DOM.videoCallCameraButton.disabled = false;
    DOM.videoCallMicButton.innerHTML =
        '<i class="fa-solid fa-microphone"></i> Mikrofon';
    DOM.videoCallCameraButton.innerHTML =
        '<i class="fa-solid fa-video"></i> Kamera';
}

function videoCallSetStatus(message) {
    DOM.videoCallStatus.textContent = message;
}

async function videoCallGetMedia() {
    if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Bu qurilmada kamera yoki mikrofon ishlamayapti.");
    }

    return navigator.mediaDevices.getUserMedia({
        audio: true,
        video: {
            facingMode: "user",
            width: { ideal: 640 },
            height: { ideal: 480 },
            frameRate: { ideal: 24, max: 30 }
        }
    });
}

function videoCallCreatePeerConnection() {
    if (videoCallPeerConnection) {
        videoCallPeerConnection.close();
    }

    videoCallPeerConnection = new RTCPeerConnection({
        iceServers: [
            { urls: "stun:stun.l.google.com:19302" },
            { urls: "stun:stun1.l.google.com:19302" }
        ]
    });

    videoCallLocalStream.getTracks().forEach(track => {
        videoCallPeerConnection.addTrack(track, videoCallLocalStream);
    });

    videoCallPeerConnection.ontrack = event => {
        if (event.streams && event.streams[0]) {
            DOM.videoCallRemoteVideo.srcObject = event.streams[0];
            DOM.videoCallPlaceholder.hidden = true;
            DOM.videoCallRemoteVideo.play().catch(() => {});
            videoCallSetStatus("Suhbatdoshingiz bilan bog'landingiz.");
        }
    };

    videoCallPeerConnection.onicecandidate = event => {
        if (!event.candidate || !muloqSocket?.connected) return;

        muloqSocket.emit("video-call:signal", {
            conversationId: videoCallConversationId,
            signalType: "ice-candidate",
            signal: event.candidate
        });
    };

    videoCallPeerConnection.onconnectionstatechange = () => {
        const connectionState = videoCallPeerConnection?.connectionState;

        if (connectionState === "connected") {
            if (!videoCallConnectedNotified && muloqSocket?.connected) {
                videoCallConnectedNotified = true;
                muloqSocket.emit("video-call:connected", {
                    conversationId: videoCallConversationId
                });
            }

            videoCallSetStatus("Video qo'ng'iroq davom etmoqda.");
        } else if (connectionState === "connecting") {
            videoCallSetStatus("Ulanmoqda...");
        } else if (connectionState === "failed") {
            showNotification("Video ulanish amalga oshmadi.", "error");
            videoCallEnd(true);
        } else if (connectionState === "disconnected") {
            videoCallSetStatus("Aloqa uzildi. Qayta ulanish kutilmoqda...");
        }
    };

    DOM.videoCallLocalVideo.srcObject = videoCallLocalStream;
    DOM.videoCallLocalVideo.play().catch(error => {
        console.warn("Mahalliy video avtomatik ijro etilmadi:", error);
    });
    DOM.videoCallPlaceholder.hidden = false;
}

async function videoCallFlushIceCandidates() {
    if (!videoCallPeerConnection?.remoteDescription) return;

    const candidates = videoCallQueuedIceCandidates.splice(0);

    for (const candidate of candidates) {
        try {
            await videoCallPeerConnection.addIceCandidate(
                new RTCIceCandidate(candidate)
            );
        } catch (error) {
            console.warn("ICE candidate qo'shilmadi:", error);
        }
    }
}

async function videoCallHandleSignal(data) {
    if (
        !data ||
        String(data.conversationId) !== String(videoCallConversationId) ||
        !videoCallPeerConnection
    ) {
        return;
    }

    try {
        if (data.signalType === "offer" && videoCallRole === "callee") {
            await videoCallPeerConnection.setRemoteDescription(
                new RTCSessionDescription(data.signal)
            );

            await videoCallFlushIceCandidates();

            const answer = await videoCallPeerConnection.createAnswer();

            await videoCallPeerConnection.setLocalDescription(answer);

            muloqSocket.emit("video-call:signal", {
                conversationId: videoCallConversationId,
                signalType: "answer",
                signal: videoCallPeerConnection.localDescription
            });

        } else if (
            data.signalType === "answer" &&
            videoCallRole === "caller"
        ) {
            await videoCallPeerConnection.setRemoteDescription(
                new RTCSessionDescription(data.signal)
            );

            await videoCallFlushIceCandidates();

        } else if (data.signalType === "ice-candidate") {
            if (!videoCallPeerConnection.remoteDescription) {
                videoCallQueuedIceCandidates.push(data.signal);
            } else {
                await videoCallPeerConnection.addIceCandidate(
                    new RTCIceCandidate(data.signal)
                );
            }
        }
    } catch (error) {
        console.error("WebRTC signal xatosi:", error);
        showNotification("Video ulanishida xatolik yuz berdi.", "error");
    }
}

async function videoCallCreateOffer() {
    if (!videoCallPeerConnection) return;

    try {
        const offer = await videoCallPeerConnection.createOffer();

        await videoCallPeerConnection.setLocalDescription(offer);

        muloqSocket.emit("video-call:signal", {
            conversationId: videoCallConversationId,
            signalType: "offer",
            signal: videoCallPeerConnection.localDescription
        });

        videoCallSetStatus("Suhbatdoshingizga ulanmoqda...");
    } catch (error) {
        console.error("WebRTC offer xatosi:", error);
        showNotification("Qo'ng'iroqni ulashda xatolik.", "error");
        videoCallEnd(true);
    }
}

async function videoCallStart() {
    videoCallConnectedNotified = false;

    if (videoCallConversationId) {
        showNotification("Video qo'ng'iroq allaqachon faol.", "error");
        return;
    }

    const selectedUser = getSelectedUser();

    if (!selectedUser?.id) {
        showNotification("Avval suhbatdoshni tanlang.", "error");
        return;
    }

    if (!muloqSocket?.connected) {
        showNotification("Serverga ulanish kutilmoqda. Qayta urinib ko'ring.", "error");
        return;
    }

    let conversation;

    try {
        conversation = await ensureServerConversation(selectedUser.id);

        if (!conversation?.serverId) {
            throw new Error("Suhbat topilmadi.");
        }

        const result = await apiRequest(
            "/api/face-chat/" +
            encodeURIComponent(conversation.serverId) +
            "/status"
        );

        if (result?.faceChat?.status !== "unlocked") {
            throw new Error("Avval ikkala tomon Face-to-Chat tanishuviga rozilik berishi kerak.");
        }

        videoCallConversationId = String(conversation.serverId);
        videoCallRemoteUserId = String(selectedUser.id);
        videoCallRole = "caller";
        videoCallQueuedIceCandidates = [];
        videoCallIsEnding = false;

        videoCallShowModal();
        DOM.videoCallTitle.textContent = "Video qo'ng'iroq";
        videoCallSetStatus("Kamera va mikrofon ishga tushirilmoqda...");

        videoCallLocalStream = await videoCallGetMedia();

        videoCallCreatePeerConnection();

        videoCallSetStatus("Suhbatdoshingiz chaqirilmoqda...");

        muloqSocket.emit("video-call:invite", {
            conversationId: videoCallConversationId
        });

    } catch (error) {
        console.error("Video qo'ng'iroqni boshlash xatosi:", error);

        await videoCallEnd(false);

        showNotification(
            error.message || "Video qo'ng'iroqni boshlash imkonsiz.",
            "error"
        );
    }
}

async function videoCallAcceptIncoming() {
    const incoming = videoCallPendingIncoming;

    if (!incoming || !muloqSocket?.connected) return;

    videoCallRingtoneStop();

    try {
        videoCallConversationId = String(incoming.conversationId);
        videoCallRemoteUserId = String(incoming.callerId);
        videoCallRole = "callee";
        videoCallQueuedIceCandidates = [];
        videoCallIsEnding = false;
        videoCallConnectedNotified = false;

        videoCallSetStatus("Kamera va mikrofon ishga tushirilmoqda...");

        videoCallLocalStream = await videoCallGetMedia();

        videoCallCreatePeerConnection();

        muloqSocket.emit("video-call:accept", {
            conversationId: videoCallConversationId
        });

        DOM.videoCallAcceptButton.hidden = true;
        DOM.videoCallDeclineButton.hidden = true;
        DOM.videoCallEndButton.hidden = false;

        videoCallSetStatus("Qo'ng'iroqqa ulanmoqda...");

    } catch (error) {
        console.error("Qo'ng'iroqni qabul qilish xatosi:", error);

        muloqSocket.emit("video-call:decline", {
            conversationId: incoming.conversationId
        });

        await videoCallEnd(false);

        showNotification(
            error.message || "Kamera yoki mikrofonni ishga tushirib bo'lmadi.",
            "error"
        );
    }
}

function videoCallDeclineIncoming() {
    videoCallRingtoneStop();
    const incoming = videoCallPendingIncoming;

    if (incoming && muloqSocket?.connected) {
        muloqSocket.emit("video-call:decline", {
            conversationId: incoming.conversationId
        });
    }

    videoCallPendingIncoming = null;
    videoCallEnd(false);
}

async function videoCallEnd(notifyPeer = true) {
    videoCallRingtoneStop();
    if (videoCallIsEnding) return;

    videoCallIsEnding = true;

    const conversationId = videoCallConversationId;

    if (notifyPeer && conversationId && muloqSocket?.connected) {
        muloqSocket.emit("video-call:end", { conversationId });
    }

    if (videoCallPeerConnection) {
        videoCallPeerConnection.ontrack = null;
        videoCallPeerConnection.onicecandidate = null;
        videoCallPeerConnection.onconnectionstatechange = null;
        videoCallPeerConnection.close();
        videoCallPeerConnection = null;
    }

    if (videoCallLocalStream) {
        videoCallLocalStream.getTracks().forEach(track => track.stop());
        videoCallLocalStream = null;
    }

    DOM.videoCallLocalVideo.srcObject = null;
    DOM.videoCallRemoteVideo.srcObject = null;
    DOM.videoCallPlaceholder.hidden = false;

    DOM.videoCallModal.hidden = true;
    DOM.videoCallAcceptButton.hidden = true;
    DOM.videoCallDeclineButton.hidden = true;

    videoCallConversationId = null;
    videoCallRemoteUserId = null;
    videoCallPendingIncoming = null;
    videoCallQueuedIceCandidates = [];
    videoCallRole = null;
    videoCallConnectedNotified = false;
    videoCallMicEnabled = true;
    videoCallCameraEnabled = true;

    videoCallIsEnding = false;
}


const APP_CONFIG = {
   apiBaseUrl:
    window.location.protocol === "capacitor:" ||
    (window.location.protocol === "https:" &&
     window.location.hostname === "localhost")
        ? "https://chatme-bice.vercel.app"
        : window.location.hostname === "127.0.0.1" ||
          window.location.hostname === "localhost"
            ? "http://127.0.0.1:5000"
            : window.location.origin,

    storageKey: "muloq_frontend_v1",
    maxMessageLength: 5000,
    maxImageSize: 4 * 1024 * 1024,
    defaultAvatar: "https://placehold.co/100x100/e9e5ff/7357f5?text=User",

    endpoints: {
        register: "/api/auth/register",
        registerStart: "/api/auth/register/start",
        registerComplete: "/api/auth/register/complete",
        passwordForgot: "/api/auth/password/forgot",
        passwordReset: "/api/auth/password/reset",
        login: "/api/auth/login",
        me: "/api/auth/me",
        logout: "/api/auth/logout"
    }
};


const EMOJI_LIST = {
    faces: [
        "😀","😃","😄","😁","😆","😅","😂","🤣",
        "😊","😇","🙂","🙃","😉","😍","🥰","😘",
        "😗","😙","😚","😋","😛","😜","🤪","😝",
        "🤗","🤭","🤫","🤔","🫡","😎","🤓","🥳",
        "😏","😒","😔","😢","😭","😡","🤬","😱",
        "😴","🤤","🥱","😷","🤒","🤕","🤮","🤧",
        "😇","🥺","😤","😳","🥶","🥵","🤯","😵"
    ],

    hearts: [
        "❤️","🧡","💛","💚","💙","💜","🖤","🤍",
        "🤎","💔","❣️","💕","💞","💓","💗","💖",
        "💘","💝","💟","♥️","💌","💋","💑","💏"
    ],

    hands: [
        "👋","🤚","🖐️","✋","🖖","👌","🤌","🤏",
        "✌️","🤞","🫰","🤟","🤘","🤙","👈","👉",
        "👆","👇","☝️","👍","👎","✊","👊","🤛",
        "🤜","👏","🙌","👐","🤲","🙏","💪","🫶"
    ],

    animals: [
        "🐶","🐱","🐭","🐹","🐰","🦊","🐻","🐼",
        "🐨","🐯","🦁","🐮","🐷","🐸","🐵","🐔",
        "🐧","🐦","🦆","🦅","🦉","🦋","🐌","🐢",
        "🐍","🦎","🐙","🦀","🐬","🐳","🦈","🐘"
    ],

    food: [
        "🍎","🍐","🍊","🍋","🍌","🍉","🍇","🍓",
        "🫐","🍒","🍑","🥭","🍍","🥥","🥝","🍅",
        "🥑","🥦","🥕","🌽","🌶️","🥒","🍔","🍟",
        "🍕","🌭","🥪","🌮","🌯","🍜","🍝","🍰",
        "🎂","🍩","🍪","🍫","🍿","☕","🧃","🥤"
    ],

    activities: [
        "⚽","🏀","🏈","⚾","🎾","🏐","🏓","🏸",
        "🥊","🥋","🎯","🎮","🎲","🎸","🎹","🎤",
        "🎧","🎬","🎨","🎭","🏆","🥇","🎉","🎊"
    ],

    travel: [
        "🚗","🚕","🚌","🚎","🏎️","🚓","🚑","🚒",
        "🚲","🛵","🏍️","✈️","🚀","🚁","🚢","⛵",
        "🚆","🚉","🏠","🏡","🏖️","🏝️","🌍","🌈"
    ],

    objects: [
        "⌚","📱","💻","⌨️","🖥️","📷","📸","💡",
        "🔦","📚","📖","✏️","📝","📌","📍","🔑",
        "🔒","🔔","🎁","💎","💰","💵","📦","🛍️"
    ]
};

function renderEmojiCategory(category = "faces") {
    if (!DOM.emojiGrid) return;

    const emojis = EMOJI_LIST[category] || EMOJI_LIST.faces;

    DOM.emojiGrid.innerHTML = emojis.map(emoji => `
        <button
            type="button"
            class="emoji-item"
            data-emoji="${emoji}"
            aria-label="${emoji}"
        >${emoji}</button>
    `).join("");

    DOM.emojiCategories?.querySelectorAll("[data-category]")
        .forEach(button => {
            button.classList.toggle(
                "active",
                button.dataset.category === category
            );
        });
}

function toggleEmojiPicker() {
    if (!DOM.emojiPicker) return;

    DOM.emojiPicker.hidden = !DOM.emojiPicker.hidden;

    if (!DOM.emojiPicker.hidden) {
        renderEmojiCategory("faces");
    }
}

function insertSelectedEmoji(emoji) {
    const input = DOM.messageInput;

    if (!input) return;

    const start = input.selectionStart;
    const end = input.selectionEnd;

    const currentText = input.value;

    input.value =
        currentText.slice(0, start) +
        emoji +
        currentText.slice(end);

    const cursorPosition = start + emoji.length;

    input.focus();
    input.setSelectionRange(cursorPosition, cursorPosition);

    updateComposerState();
}
const REGION_DISTRICTS = {
    "Qoraqalpog'iston": [
        "Nukus", "Amudaryo", "Beruniy", "Bo'zatov",
        "Qorao'zak", "Kegeyli", "Qo'ng'irot", "Qanliko'l",
        "Mo'ynoq", "Nukus tumani", "Taxiatosh",
        "Taxtako'pir", "To'rtko'l", "Xo'jayli",
        "Chimboy", "Shumanay", "Ellikkala"
    ],

    "Andijon": [
        "Andijon shahri", "Xonobod", "Oltinko'l",
        "Andijon", "Baliqchi", "Bo'ston", "Buloqboshi",
        "Jalaquduq", "Izboskan", "Ulug'nor",
        "Qo'rg'ontepa", "Asaka", "Marhamat",
        "Shahrixon", "Paxtaobod", "Xo'jaobod"
    ],

    "Buxoro": [
        "Buxoro shahri", "Kogon shahri", "Olot",
        "Buxoro", "Vobkent", "G'ijduvon", "Kogon",
        "Qorako'l", "Qorovulbozor", "Peshku",
        "Romitan", "Jondor", "Shofirkon"
    ],

    "Jizzax": [
        "Jizzax shahri", "Arnasoy", "Baxmal",
        "G'allaorol", "Sharof Rashidov", "Do'stlik",
        "Zomin", "Zarbdor", "Mirzacho'l",
        "Zafarobod", "Paxtakor", "Forish", "Yangiobod"
    ],

    "Qashqadaryo": [
        "Qarshi shahri", "Shahrisabz shahri", "Ko'kdala",
        "G'uzor", "Dehqonobod", "Qamashi", "Qarshi",
        "Koson", "Kitob", "Mirishkor", "Muborak",
        "Nishon", "Kasbi", "Chiroqchi", "Shahrisabz",
        "Yakkabog'"
    ],

    "Navoiy": [
        "Navoiy shahri", "Zarafshon", "G'ozg'on",
        "Konimex", "Qiziltepa", "Navbahor", "Karmana",
        "Nurota", "Tomdi", "Uchquduq", "Xatirchi"
    ],

    "Namangan": [
        "Namangan shahri", "Davlatobod", "Yangi Namangan",
        "Mingbuloq", "Kosonsoy", "Namangan tumani",
        "Norin", "Pop", "To'raqo'rg'on", "Uychi",
        "Uchqo'rg'on", "Chortoq", "Chust", "Yangiqo'rg'on"
    ],

    "Samarqand": [
        "Samarqand shahri", "Kattaqo'rg'on shahri",
        "Oqdaryo", "Bulung'ur", "Jomboy", "Ishtixon",
        "Kattaqo'rg'on tumani", "Qo'shrabot", "Narpay",
        "Payariq", "Pastdarg'om", "Paxtachi",
        "Samarqand tumani", "Nurobod", "Urgut", "Tayloq"
    ],

    "Surxondaryo": [
        "Termiz shahri", "Oltinsoy", "Angor", "Bandixon",
        "Boysun", "Muzrabot", "Denov", "Jarqo'rg'on",
        "Qumqo'rg'on", "Qiziriq", "Sariosiyo",
        "Termiz tumani", "Uzun", "Sherobod", "Sho'rchi"
    ],

    "Sirdaryo": [
        "Guliston shahri", "Shirin shahri", "Yangiyer shahri",
        "Oqoltin", "Boyovut", "Sayxunobod", "Guliston tumani",
        "Sardoba", "Mirzaobod", "Sirdaryo tumani", "Xovos"
    ],

    "Toshkent viloyati": [
        "Nurafshon shahri", "Olmaliq shahri", "Angren shahri",
        "Bekobod shahri", "Chirchiq shahri", "Ohangaron shahri",
        "Yangiyo'l shahri", "Oqqo'rg'on", "Ohangaron tumani",
        "Bekobod tumani", "Bo'stonliq", "Bo'ka",
        "Quyi Chirchiq", "Zangiota", "Yuqori Chirchiq",
        "Qibray", "Parkent", "Piskent", "O'rta Chirchiq",
        "Chinoz", "Yangiyo'l tumani", "Toshkent tumani"
    ],

    "Farg'ona": [
        "Farg'ona shahri", "Qo'qon shahri", "Quvasoy shahri",
        "Marg'ilon shahri", "Oltiariq", "Qo'shtepa",
        "Bog'dod", "Buvayda", "Beshariq", "Quva",
        "Uchko'prik", "Rishton", "So'x", "Toshloq",
        "O'zbekiston tumani", "Farg'ona tumani",
        "Dang'ara", "Furqat", "Yozyovon"
    ],

    "Xorazm": [
        "Urganch shahri", "Xiva shahri", "Bog'ot",
        "Gurlan", "Qo'shko'pir", "Urganch tumani",
        "Xazorasp", "Tuproqqal'a", "Xonqa",
        "Xiva tumani", "Shovot", "Yangiariq", "Yangibozor"
    ],

    "Toshkent shahri": [
        "Uchtepa", "Bektemir", "Yunusobod",
        "Mirzo Ulug'bek", "Mirobod", "Shayxontohur",
        "Olmazor", "Sergeli", "Sirg'ali",
        "Yakkasaroy", "Yashnobod", "Yangihayot",
        "Chilonzor"
    ]
};


/* =========================================================
   4. STATE
========================================================= */

const state = {
    currentUser: null,
    isAuthenticated: false,

users: [],

    conversations: [],
    messages: {},
selectedMessageIds: [],
isDeletingMessages: false,
    blockedUsers: [],
    reportedUsers: [],

    selectedUserId: null,
    pendingChatUserId: null,
    requireProfileCompletion: false,
    activeTab: "people",

    filters: {
        gender: "",
        ageMin: "",
        ageMax: "",
        region: "",
        district: "",
        maritalStatus: "",
        intention: "",
        language: ""
    },

    searchQuery: ""
};


/* =========================================================
   5. DOM CACHE
========================================================= */

/* =========================================================
   SERVER CONVERSATION HELPERS
========================================================= */
async function ensureServerConversation(userId) {
    const currentUserId = String(state.currentUser?.id || "");
    const targetUserId = String(userId || "");

    if (!targetUserId) {
        throw new Error("Suhbatdosh foydalanuvchi ID si topilmadi.");
    }

    if (targetUserId === currentUserId) {
        console.error("O'zingizga xabar yuborishga urinish:", {
            currentUserId,
            targetUserId,
            selectedUser: getSelectedUser()
        });

        throw new Error("O'zingiz bilan suhbat yarata olmaysiz.");
    }

    let conversation = getConversation(targetUserId);

    if (conversation?.serverId) {
        return conversation;
    }

    const result = await apiRequest("/api/conversations", {
        method: "POST",
        body: {
            userId: targetUserId
        }
    });

    const serverConversation =
        result.conversation ||
        result.data?.conversation ||
        result.data ||
        result;

    const serverId = serverConversation.id || serverConversation._id;

    if (!serverId) {
        throw new Error("Server suhbat ID sini qaytarmadi.");
    }

    if (!conversation) {
        conversation = {
            id: String(serverId),
            serverId: String(serverId),
            participantIds: [currentUserId, targetUserId],
            lastMessage: "",
            unreadCount: 0,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };

        state.conversations.push(conversation);
    } else {
        conversation.serverId = String(serverId);
    }

    saveState();

    return conversation;
}




function normalizeServerMessage(message) {
    const sender = message.sender;
    const receiver = message.receiver;

    const senderId = (
        sender && typeof sender === "object"
            ? sender.id || sender._id
            : sender
    ) || message.senderId || "";

    const receiverId = (
        receiver && typeof receiver === "object"
            ? receiver.id || receiver._id
            : receiver
    ) || message.receiverId || "";

   const rawImageUrl = message.imageUrl ||
    (message.id || message._id
        ? `/api/messages/${message.id || message._id}/image`
        : null);

const imageUrl = rawImageUrl
    ? (
        rawImageUrl.startsWith("http")
            ? rawImageUrl
            : `${APP_CONFIG.apiBaseUrl.replace(/\/$/, "")}${rawImageUrl.startsWith("/") ? "" : "/"}${rawImageUrl}`
      )
    : null;

    return {
        id: String(message.id || message._id || createId("message")),
        conversationId: String(
            message.conversation?.id ||
            message.conversation?._id ||
            message.conversationId ||
            ""
        ),
        senderId: String(senderId),
        receiverId: String(receiverId),
        type: message.type || "text",

        content: message.type === "image"
            ? imageUrl
            : message.text || message.content || "",

        imageUrl,
        callData: message.callData || null,
        createdAt: message.createdAt || new Date().toISOString(),
        isRead: Boolean(message.isRead),
        status: message.isRead ? "read" : "sent"
    };
}


async function loadServerMessages(userId) {
    try {
        const conversation = await ensureServerConversation(userId);
        // Foydalanuvchini Socket.IO suhbat xonasiga ulaymiz.
if (muloqSocket?.connected) {
    muloqSocket.emit("conversation:join", conversation.serverId);
}
        const result = await apiRequest(
            `/api/conversations/${encodeURIComponent(conversation.serverId)}/messages`
        );

        const messages = Array.isArray(result.messages)
            ? result.messages
            : Array.isArray(result.data?.messages)
                ? result.data.messages
                : [];

        state.messages[userId] = messages
            .map(normalizeServerMessage)
            .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

        renderMessages();
        renderChats();
        saveState();

        // Faqat foydalanuvchi aynan shu chatni ko'rayotgan bo'lsa,
        // xabarlarni o'qilgan deb belgilaymiz.
        const isActiveChat =
            String(state.selectedUserId) === String(userId) &&
            !DOM.messagesContainer.hidden &&
            document.visibilityState === "visible";

        if (isActiveChat) {
            try {
                const readResult = await apiRequest(
                    `/api/conversations/${encodeURIComponent(conversation.serverId)}/read`,
                    {
                        method: "PATCH"
                    }
                );

                console.log(
                    "O'qilgan xabarlar soni:",
                    readResult.updatedCount ?? 0
                );

            } catch (readError) {
                console.error(
                    "Xabarlarni o'qilgan deb belgilash xatosi:",
                    readError
                );
            }
        }

    } catch (error) {
        console.error("Xabarlar tarixini yuklash xatosi:", error);

        showNotification(
            "Xabarlar tarixini yuklab bo'lmadi: " + error.message,
            "error"
        );
    }
}


const DOM = {};




function cacheDOM() {
    const ids = [
        // =========================
        // AUTHENTICATION
        // =========================
        "authModal",
        "closeAuthModal",
        "authModalTitle",
        "authModalDescription",
        "registerForm",
        "loginForm",
        "registerInitialFields",
        "registerTelegramStep",
        "registerAvatar",
        "registerAvatarPreview",
        "registerOtp",
        "telegramBotLink",
        "forgotPasswordForm",
        "forgotUsername",
        "forgotInitialFields",
        "forgotResetFields",
        "forgotCode",
        "forgotNewPassword",
        "forgotConfirmPassword",
        "authSubmitButton",
        "authSwitchText",
        "switchAuthMode",
        "authActions",
        "authUser",
        "authUserName",
        "openLoginButton",
        "openRegisterButton",
        "logoutButton",

        // =========================
        // SIDEBAR
        // =========================
        "myAvatar",
        "myName",
        "globalSearch",
        "clearSearch",

        // Sidebar tabs
        "peopleTab",
        "blockedTab",

        // Sidebar panels
        "peoplePanel",
        "blockedPanel",

        // Blocked users
        "blockedList",
        "blockedCount",

        // People list
        "peopleCount",
        "onlineCount",
        "onlineUsers",
        "peopleList",

        // Chats list
        "totalUnreadCount",
        

        // Sidebar actions
        "filterButton",
        "myProfileButton",
        "settingsButton",
        "privacyButton",

        // =========================
        // FILTERS
        // =========================
        "filterModal",
        "closeFilterModal",
        "filterForm",
        "filterGender",
        "filterAgeMin",
        "filterAgeMax",
        "filterRegion",
        "filterDistrict",
        "filterMaritalStatus",
        "filterIntention",
        "filterLanguage",
        "resetFilters",

        // =========================
        // CHAT
        // =========================
        "chatMain",
        "chatHeader",
        "chatUserAvatar",
        "chatUserName",
        "chatUserStatus",
        "chatOnlineIndicator",
        "mobileBackButton",
        "searchMessagesButton",
        "messageSearchBar",
        "messageSearchInput",
        "closeMessageSearch",
        "messagesContainer",
        "messagesList",
        "welcomeScreen",
        "messageComposer",
        "messageInput",
        "messageLength",
        "sendMessageButton",
        "typingIndicator",
        "attachImageButton",
        "imageUploadInput",
        "emojiButton",
        "chatMoreButton",
        "openProfilePanelButton",
        "callButton",

        // LIVE VIDEO CALL
        "videoCallModal",
        "videoCallTitle",
        "videoCallStatus",
        "videoCallCloseButton",
        "videoCallRemoteVideo",
        "videoCallLocalVideo",
        "videoCallPlaceholder",
        "videoCallAcceptButton",
        "videoCallMicButton",
        "videoCallCameraButton",
        "videoCallEndButton",
        "videoCallDeclineButton",

        // Face-to-Chat
        "faceVideoButton",
        "faceVideoModal",
        "faceVideoCloseButton",
        "faceVideoLive",
        "faceVideoPreview",
        "faceVideoPlaceholder",
        "faceVideoTimer",
        "faceVideoStatus",
        "faceVideoStartButton",
        "faceVideoStopButton",
        "faceVideoRetakeButton",

        "faceVideoConfirmButton",

        // Face-to-Chat stage
        "faceChatStage",
        "faceChatExpiry",
        "faceChatMyVideo",
        "faceChatMyPlayButton",
        "faceChatMyStatus",
        "faceChatTheirVideo",
        "faceChatTheirPlayButton",
        "faceChatTheirStatus",
        "faceChatInstruction",
        "faceChatConsentButton",
        "faceChatRecordButton",
        "faceChatDeclineButton",
        "faceChatRestartButton",

        // Message selection
        "messageSelectionBar",
        "selectedMessageCount",
        "deleteSelectedMessagesButton",
        "cancelMessageSelectionButton",

        // =========================
        // OWN PROFILE EDITOR
        // =========================
        "editProfileModal",
        "closeEditProfileModal",
        "editProfileForm",
        "editProfileName",
        "editProfileAge",
        "editProfileGender",
        "editProfileRegion",
        "editProfileDistrict",
        "editProfileMaritalStatus",
        "editProfileChildrenCountGroup",
        "editProfileChildrenCount",
        "editProfileBio",
        "editProfileInterests",
        "editProfileLanguages",
        "editProfileIntention",
        "editProfileAvatar",
        "saveProfileButton",

        // =========================
        // USER PROFILE PANEL
        // =========================
        "profilePanel",
        "closeProfilePanel",
        "profileContent",
        "profileEmptyState",
        "profileMainPhoto",
        "profileOnlineStatus",
        "profileName",
        "profileAgeLocation",
        "profileMoreButton",
        "profileBio",
        "profileLocation",
        "profileInterests",
        "profileLanguages",
        "profileIntention",
        "blockUserButton",
"emojiPicker",
"emojiCategories",
"emojiGrid",
        // =========================
        // NOTIFICATIONS
        // =========================
        "notificationContainer"
    ];

    ids.forEach(id => {
        DOM[id] = document.getElementById(id);
    });

    if (DOM.registerOtp) {
        DOM.registerOtp.required = false;
    }
}


/* =========================================================
   6. GENERAL HELPERS
========================================================= */

function escapeHTML(value = "") {
    return String(value).replace(/[&<>"']/g, character => {
        const entities = {
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        };

        return entities[character];
    });
}


function createId(prefix = "id") {
    if (window.crypto?.randomUUID) {
        return `${prefix}-${window.crypto.randomUUID()}`;
    }

    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}


function getUser(userId) {
    return state.users.find(user => user.id === userId);
}


function getSelectedUser() {
    return getUser(state.selectedUserId);
}


function getUserInitials(name = "") {
    return name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map(part => part[0] || "")
        .join("")
        .toUpperCase();
}


function calculateAge(birthDate) {
    if (!birthDate) return null;

    const birth = new Date(birthDate);

    if (Number.isNaN(birth.getTime())) return null;

    const today = new Date();

    let age = today.getFullYear() - birth.getFullYear();

    const monthDifference = today.getMonth() - birth.getMonth();

    if (
        monthDifference < 0 ||
        (monthDifference === 0 && today.getDate() < birth.getDate())
    ) {
        age--;
    }

    return age;
}


function formatTime(date) {
    return new Intl.DateTimeFormat("uz-UZ", {
        hour: "2-digit",
        minute: "2-digit"
    }).format(new Date(date));
}


function formatDate(date) {
    return new Intl.DateTimeFormat("uz-UZ", {
        day: "numeric",
        month: "long",
        year: "numeric"
    }).format(new Date(date));
}


function showNotification(message, type = "success") {
    if (!DOM.notificationContainer) {
        console.log(message);
        return;
    }

    const notification = document.createElement("div");
    notification.className = `notification ${type}`;

    const icon = document.createElement("i");
    icon.className = type === "error"
        ? "fa-solid fa-circle-exclamation"
        : "fa-solid fa-circle-check";

    const text = document.createElement("span");
    text.textContent = message;

    notification.append(icon, text);
    DOM.notificationContainer.appendChild(notification);

    window.setTimeout(() => notification.remove(), 3500);
}


function setButtonLoading(button, loading, loadingText = "Kuting...") {
    if (!button) return;

    if (loading) {
        button.dataset.originalText = button.textContent.trim();
        button.disabled = true;
        button.textContent = loadingText;
    } else {
        button.disabled = false;

        if (button.dataset.originalText) {
            button.textContent = button.dataset.originalText;
            delete button.dataset.originalText;
        }
    }
}


/* =========================================================
   7. API HELPER
========================================================= */

async function apiRequest(endpoint, options = {}) {
    const config = {
        method: options.method || "GET",
        credentials: "include",
        headers: {
            ...(options.headers || {})
        }
    };

    if (options.body instanceof FormData) {
        config.body = options.body;
    } else if (options.body !== undefined) {
        config.headers["Content-Type"] = "application/json";
        config.body = JSON.stringify(options.body);
    }

    let response;

    try {
        response = await fetch(
            `${APP_CONFIG.apiBaseUrl}${endpoint}`,
            config
        );
    } catch (error) {
        console.error("API FETCH ORIGINAL ERROR:", JSON.stringify({
            endpoint,
            url: `${APP_CONFIG.apiBaseUrl}${endpoint}`,
            name: error?.name,
            message: error?.message,
            stack: error?.stack,
            cause: error?.cause ? String(error.cause) : null
        }));

        const networkError = new Error(
            "Server bilan bog'lanib bo'lmadi. Backend ishga tushganini tekshiring."
        );

        networkError.isNetworkError = true;
        throw networkError;
    }

    const contentType = response.headers.get("content-type") || "";

    let result = {};

    if (contentType.includes("application/json")) {
        result = await response.json();
    } else {
        const text = await response.text();

        if (text) {
            result = { message: text };
        }
    }

    if (!response.ok) {
        const error = new Error(
            result.message ||
            result.error ||
            `Server xatosi: ${response.status}`
        );

        error.status = response.status;
        error.data = result;

        throw error;
    }

    return result;
}

function normalizeUserResponse(result) {
    const user =
        result?.user ||
        result?.data?.user ||
        result?.data ||
        result;

    if (!user || typeof user !== "object") {
        throw new Error(
            "Server foydalanuvchi ma'lumotini qaytarmadi."
        );
    }

    const avatarPath =
        user.avatarUrl ||
        user.avatar ||
        user.profileImage ||
        "";

    let avatar = APP_CONFIG.defaultAvatar;

    if (avatarPath) {
        if (
            typeof avatarPath === "string" &&
            avatarPath.startsWith("http")
        ) {
            avatar = avatarPath;
        } else if (typeof avatarPath === "string") {
            avatar = `${APP_CONFIG.apiBaseUrl.replace(/\/$/, "")}/${avatarPath.replace(/^\//, "")}`;
        }
    }

    return {
        id: String(user.id || user._id || ""),
        name: user.name || user.fullName || user.username || "Foydalanuvchi",
        username: user.username || "",
        age: user.age !== undefined && user.age !== null && user.age !== ""
            ? Number(user.age)
            : "",
        gender: user.gender || "",
        region: user.region || "",
        district: user.district || user.city || "",
        city: user.district || user.city || "",
        maritalStatus: user.maritalStatus || "",
        childrenCount: user.childrenCount || "",
        avatar,
        hasAvatar: typeof user.hasAvatar === "boolean"
            ? user.hasAvatar
            : Boolean(user.avatarUrl || user.avatar || user.profileImage),
        online: Boolean(user.online || user.isOnline),
        bio: user.bio || "",
        interests: Array.isArray(user.interests)
            ? user.interests
            : [],
        languages: Array.isArray(user.languages)
            ? user.languages
            : ["O'zbek"],
       intention: user.intention || "communication",
        lastSeen: user.lastSeen || null
    };
}



/* =========================================================
   LOAD REAL USERS FROM MONGODB
========================================================= */


async function loadUsersFromServer() {
    if (!state.isAuthenticated || !state.currentUser) {
        state.users = [];
        state.blockedUsers = [];

        renderPeople();
        renderOnlineUsers();
        renderChats();
        renderBlockedUsers();
        return;
    }

    try {
        // Oddiy foydalanuvchilarni yuklash
        const result = await apiRequest("/api/users?limit=50");

        const users = Array.isArray(result.users)
            ? result.users
            : Array.isArray(result.data?.users)
                ? result.data.users
                : Array.isArray(result.data)
                    ? result.data
                    : [];

        // API foydalanuvchilarini mavjud Socket.IO ro'yxati bilan birlashtirish
        const serverUsers = users
            .map(normalizeUserResponse)
            .filter(user => String(user.id) !== String(state.currentUser.id));

        const mergedUsers = new Map();

        state.users.forEach(user => {
            if (user?.id) mergedUsers.set(String(user.id), user);
        });

        serverUsers.forEach(user => {
            const id = String(user.id);
            const existing = mergedUsers.get(id);
            mergedUsers.set(id, existing ? { ...existing, ...user } : user);
        });

        state.users = Array.from(mergedUsers.values())
            .filter(user => String(user.id) !== String(state.currentUser.id));

        // MongoDB'dan bloklangan foydalanuvchilarni yuklash
        const blockedResult = await apiRequest("/api/blocked-users");

        const blockedUsers = Array.isArray(blockedResult.users)
            ? blockedResult.users
            : Array.isArray(blockedResult.data?.users)
                ? blockedResult.data.users
                : [];

        // Bloklangan foydalanuvchilar ID'larini saqlash
        state.blockedUsers = blockedUsers.map(user => {
            return String(user._id || user.id);
        });

        // Interfeysni yangilash
        renderPeople();
        renderOnlineUsers();
        renderChats();
        renderBlockedUsers();

        saveState();

        console.log(
            "MongoDB foydalanuvchilari yuklandi:",
            state.users.length
        );

        console.log(
            "Bloklangan foydalanuvchilar yuklandi:",
            state.blockedUsers.length
        );

    } catch (error) {
        console.error("Ma'lumotlarni yuklash xatosi:", error);

        showNotification(
            "Ma'lumotlarni serverdan yuklab bo'lmadi: " + error.message,
            "error"
        );
    }
}
  


async function loadConversationsFromServer() {
    if (!state.isAuthenticated || !state.currentUser) {
        state.conversations = [];
        renderChats();
        return;
    }

    try {
        const result = await apiRequest("/api/conversations");

        const conversations = Array.isArray(result.conversations)
            ? result.conversations
            : Array.isArray(result.data?.conversations)
                ? result.data.conversations
                : [];

        state.conversations = conversations.map(item => {
            const participantIds = (item.participants || [])
                .map(user => String(user.id || user._id))
                .filter(Boolean);

            return {
                id: String(item.id || item._id),
                serverId: String(item.id || item._id),
                participantIds,
                lastMessage: item.lastMessageText || "",
                unreadCount: Number(item.unreadCount) || 0,
                createdAt: item.lastMessageAt || new Date().toISOString(),
                updatedAt: item.lastMessageAt || new Date().toISOString(),
                faceChat: item.faceChat || { required: false, status: "not_required" }
            };
        });

        renderChats();
        saveState();

        console.log("MongoDB suhbatlari yuklandi:", state.conversations.length);

    } catch (error) {
        console.error("Suhbatlarni yuklash xatosi:", error);
    }
}


function openAuthModal(mode = "register") {
    if (!DOM.authModal) return;
    DOM.authModal.hidden = false;
    setAuthMode(mode);
    if (mode === "register" && pendingRegistrationNonce) {
        showPendingRegistrationStep();
    }
}


function closeAuthModal() {
    if (!DOM.authModal) return;

    DOM.authModal.hidden = true;
}

function setAuthMode(mode) {
    const isRegister = mode === "register";

    const registerForm = document.getElementById("registerForm");
    const loginForm = document.getElementById("loginForm");
    const forgotForm = document.getElementById("forgotPasswordForm");
    const switchArea = document.querySelector(".auth-switch");

    registerForm.hidden = !isRegister;
    loginForm.hidden = isRegister;
    forgotForm.hidden = true;

    if (switchArea) switchArea.hidden = false;

    DOM.authModalTitle.textContent = isRegister
        ? "Ro'yxatdan o'tish"
        : "Hisobga kirish";

    DOM.authModalDescription.textContent = isRegister
        ? "ChatMe hisobini yaratish uchun ma'lumotlarni kiriting."
        : "ChatMe hisobingizga kirish uchun login va parolni kiriting.";

    DOM.authSwitchText.textContent = isRegister
        ? "Hisobingiz bormi?"
        : "Hisobingiz yo'qmi?";

    DOM.switchAuthMode.textContent = isRegister
        ? "Kirish"
        : "Ro'yxatdan o'tish";

    const forgotButton = document.getElementById("forgotPasswordButton");
    if (forgotButton) forgotButton.hidden = isRegister;
}

function updateAuthInterface() {
    const loggedIn = Boolean(state.isAuthenticated && state.currentUser);

    DOM.authActions.hidden = loggedIn;
    DOM.authUser.hidden = !loggedIn;

    if (loggedIn) {
        DOM.authUserName.textContent =
            state.currentUser.name ||
            state.currentUser.username ||
            "Foydalanuvchi";

        DOM.myName.textContent =
            state.currentUser.name || "Mening profilim";

        DOM.myAvatar.src =
            state.currentUser.avatar || APP_CONFIG.defaultAvatar;

        DOM.myAvatar.alt =
            state.currentUser.name || "Mening profilim";
    } else {
        DOM.authUserName.textContent = "";
        DOM.myName.textContent = "Mening profilim";
        DOM.myAvatar.src = APP_CONFIG.defaultAvatar;
        DOM.myAvatar.alt = "Mening profilim";
    }
}


/* =========================================================
   9. REGISTER
========================================================= */

let pendingRegistrationNonce = "";
let normalizedRegisterAvatarFile = null;

const PENDING_REGISTRATION_KEY = "chatme_pending_registration_v1";

function savePendingRegistrationState() {
    try {
        if (!pendingRegistrationNonce || !DOM.telegramBotLink?.href) return;
        localStorage.setItem(PENDING_REGISTRATION_KEY, JSON.stringify({
            nonce: pendingRegistrationNonce,
            telegramUrl: DOM.telegramBotLink.href,
            expiresAt: Date.now() + 30 * 60 * 1000
        }));
    } catch (error) {
        console.warn("Registration state save error:", error);
    }
}

function clearPendingRegistrationState() {
    pendingRegistrationNonce = "";
    try {
        localStorage.removeItem(PENDING_REGISTRATION_KEY);
    } catch (error) {
        console.warn("Registration state clear error:", error);
    }
}

function showPendingRegistrationStep() {
    if (!DOM.registerInitialFields || !DOM.registerTelegramStep) return;
    DOM.registerInitialFields.querySelectorAll("[required]")
        .forEach(input => input.required = false);
    DOM.registerInitialFields.hidden = true;
    DOM.registerTelegramStep.hidden = false;
    if (DOM.registerOtp) DOM.registerOtp.required = true;
}

function restorePendingRegistrationState() {
    try {
        const raw = localStorage.getItem(PENDING_REGISTRATION_KEY);
        if (!raw) return false;
        const saved = JSON.parse(raw);

        if (
            !saved?.nonce ||
            !saved?.telegramUrl ||
            !Number.isFinite(saved.expiresAt) ||
            saved.expiresAt <= Date.now() ||
            !saved.telegramUrl.startsWith("https://t.me/")
        ) {
            clearPendingRegistrationState();
            return false;
        }

        pendingRegistrationNonce = saved.nonce;
        DOM.telegramBotLink.href = saved.telegramUrl;
        setAuthMode("register");
        showPendingRegistrationStep();
        DOM.authModal.hidden = false;
        showNotification("Telegramdan kelgan 6 xonali kodni kiriting.");
        return true;
    } catch (error) {
        console.warn("Registration state restore error:", error);
        clearPendingRegistrationState();
        return false;
    }
}

async function startTelegramRegistration() {
    const form = DOM.registerForm;
    const formData = new FormData(form);
    if (normalizedRegisterAvatarFile) {
        formData.set(
            "avatar",
            normalizedRegisterAvatarFile,
            normalizedRegisterAvatarFile.name
        );
    }

    const name = String(formData.get("name") || "").trim();
    const username = String(formData.get("username") || "").trim().toLowerCase();
    const password = String(formData.get("password") || "");

    if (!name) {
        showNotification("Ismingizni kiriting.", "error");
        return;
    }

    if (!/^[a-z0-9_]{3,30}$/.test(username)) {
        showNotification(
            "Login 3–30 belgi bo'lsin. Faqat ingliz harflari, raqam va _ ishlating.",
            "error"
        );
        return;
    }

    if (password.length < 8 || password.length > 128) {
        showNotification("Parol 8–128 belgi bo'lishi kerak.", "error");
        return;
    }

    const button = document.getElementById("requestTelegramCode");
    setButtonLoading(button, true, "Tayyorlanmoqda...");

    try {
        formData.set("name", name);
        formData.set("username", username);
        formData.set("password", password);

        const result = await apiRequest(
            APP_CONFIG.endpoints.registerStart,
            {
                method: "POST",
                body: formData
            }
        );

        if (!result.telegramUrl || !result.nonce) {
            throw new Error("Telegram havolasi yaratilmadi. Qayta urinib ko'ring.");
        }

        pendingRegistrationNonce = result.nonce;

        document.getElementById("telegramBotLink").href = result.telegramUrl;
        savePendingRegistrationState();
        showPendingRegistrationStep();
        const otpInput = document.getElementById("registerOtp");
        otpInput.focus();

        showNotification(
            "Endi Telegram botni ochib Start tugmasini bosing."
        );

    } catch (error) {
        console.error("Registration start error:", error);
        showNotification(
            error.message || "Telegram tasdiqlashini boshlashda xatolik.",
            "error"
        );
    } finally {
        setButtonLoading(button, false);
    }
}

async function handleRegister(event) {
    event.preventDefault();

    const code = String(
        document.getElementById("registerOtp").value || ""
    ).trim();

    if (!pendingRegistrationNonce) {
        showNotification("Avval Telegram orqali kod oling.", "error");
        return;
    }

    if (!/^\d{6}$/.test(code)) {
        showNotification("6 xonali tasdiqlash kodini kiriting.", "error");
        return;
    }

    const submitButton = document.getElementById("authSubmitButton");
    setButtonLoading(submitButton, true, "Tekshirilmoqda...");

    try {
        const result = await apiRequest(
            APP_CONFIG.endpoints.registerComplete,
            {
                method: "POST",
                body: {
                    nonce: pendingRegistrationNonce,
                    code
                }
            }
        );

        clearPendingRegistrationState();
        if (result.user) {
            state.currentUser = normalizeUserResponse(result.user);
            state.isAuthenticated = true;
        } else {
            await restoreSession();
        }

        if (!state.isAuthenticated) {
            throw new Error("Hisob yaratildi, ammo sessiyani tiklab bo'lmadi. Qayta kiring.");
        }

        updateAuthInterface();
        closeAuthModal();
        DOM.registerForm.reset();

        document.getElementById("registerInitialFields").hidden = false;
        document.getElementById("registerInitialFields")
            .querySelectorAll("input")
            .forEach(input => {
                if (input.type !== "file") input.required = true;
            });

        document.getElementById("registerTelegramStep").hidden = true;
        document.getElementById("registerOtp").required = false;
        document.getElementById("registerAvatarPreview").src =
            "https://placehold.co/120x120/e9e5ff/7357f5?text=+";

        showNotification("ChatMe hisobingiz muvaffaqiyatli yaratildi!");

        initializeSocketConnection();
        initializePushNotifications();
        await loadUsersFromServer();

    } catch (error) {
        console.error("Registration complete error:", error);
        showNotification(
            error.message || "Tasdiqlashda xatolik yuz berdi.",
            "error"
        );
    } finally {
        setButtonLoading(submitButton, false);
    }
}

let passwordResetToken = "";

async function requestPasswordResetCode() {
    const usernameInput = document.getElementById("forgotUsername");
    const username = String(usernameInput.value || "").trim().toLowerCase();

    if (!username) {
        showNotification("Loginingizni kiriting.", "error");
        usernameInput.focus();
        return;
    }

    const button = document.getElementById("forgotRequestCode");
    setButtonLoading(button, true, "Yuborilmoqda...");

    try {
        const result = await apiRequest(
            APP_CONFIG.endpoints.passwordForgot,
            {
                method: "POST",
                body: { username }
            }
        );

        if (!result.resetToken) {
            throw new Error("Tiklash tokeni olinmadi.");
        }

        passwordResetToken = result.resetToken;

        document.getElementById("forgotResetFields").hidden = false;
        document.getElementById("forgotCode").required = true;
        document.getElementById("forgotNewPassword").required = true;
        document.getElementById("forgotConfirmPassword").required = true;

        document.getElementById("forgotCode").focus();

        showNotification(
            result.message || "Telegramga tasdiqlash kodi yuborildi."
        );

    } catch (error) {
        console.error("Password reset request error:", error);
        showNotification(
            error.message || "Kod yuborilmadi. Login va Telegram bog'langanini tekshiring.",
            "error"
        );
    } finally {
        setButtonLoading(button, false);
    }
}

async function handlePasswordReset(event) {
    event.preventDefault();

    if (!passwordResetToken) {
        showNotification("Avval Telegramdan tiklash kodini oling.", "error");
        return;
    }

    const code = document.getElementById("forgotCode").value.trim();
    const password = document.getElementById("forgotNewPassword").value;
    const confirmPassword = document.getElementById("forgotConfirmPassword").value;

    if (!/^\d{6}$/.test(code)) {
        showNotification("6 xonali kodni kiriting.", "error");
        return;
    }

    if (password.length < 8 || password.length > 128) {
        showNotification("Yangi parol 8–128 belgi bo'lishi kerak.", "error");
        return;
    }

    if (password !== confirmPassword) {
        showNotification("Parollar bir xil emas.", "error");
        return;
    }

    const button = document.getElementById("forgotResetButton");
    setButtonLoading(button, true, "Yangilanmoqda...");

    try {
        const result = await apiRequest(
            APP_CONFIG.endpoints.passwordReset,
            {
                method: "POST",
                body: {
                    resetToken: passwordResetToken,
                    code,
                    password
                }
            }
        );

        passwordResetToken = "";

        const loginForm = DOM.loginForm;
        loginForm.querySelector('[name="username"]').value =
            document.getElementById("forgotUsername").value.trim();

        document.getElementById("forgotPasswordForm").reset();
        document.getElementById("forgotResetFields").hidden = true;
        document.getElementById("forgotCode").required = false;
        document.getElementById("forgotNewPassword").required = false;
        document.getElementById("forgotConfirmPassword").required = false;

        setAuthMode("login");

        showNotification(
            result.message || "Parolingiz yangilandi. Endi yangi parol bilan kiring."
        );

    } catch (error) {
        console.error("Password reset error:", error);
        showNotification(
            error.message || "Parolni yangilashda xatolik.",
            "error"
        );
    } finally {
        setButtonLoading(button, false);
    }
}

/* =========================================================
   10. LOGIN
========================================================= */

async function handleLogin(event) {
    event.preventDefault();

    const formData = new FormData(DOM.loginForm);

    const username = String(formData.get("username") || "").trim();
    const password = String(formData.get("password") || "");

    if (!username || !password) {
        showNotification("Login va parolni kiriting.", "error");
        return;
    }

    const submitButton = DOM.loginForm.querySelector(
        'button[type="submit"]'
    );

    setButtonLoading(submitButton, true, "Kirilmoqda...");

    try {
        await apiRequest(APP_CONFIG.endpoints.login, {
            method: "POST",
            body: { username, password }
        });

        await restoreSession();

        if (!state.isAuthenticated) {
            throw new Error("Sessiyani tiklab bo'lmadi. Qayta urinib ko'ring.");
        }

      updateAuthInterface();
closeAuthModal();
DOM.loginForm.reset();

showNotification("Hisobingizga muvaffaqiyatli kirdingiz!");

initializeSocketConnection();
initializePushNotifications();
await loadUsersFromServer();


    } catch (error) {
        console.error("Login error:", error);

        showNotification(
            error.message || "Login yoki parol noto'g'ri.",
            "error"
        );
    } finally {
        setButtonLoading(submitButton, false);
    }
}


/* =========================================================
   11. RESTORE SESSION
========================================================= */

async function restoreSession() {
    try {
        const result = await apiRequest(APP_CONFIG.endpoints.me);

        state.currentUser = normalizeUserResponse(result);
        state.isAuthenticated = true;

        updateAuthInterface();

        return state.currentUser;

    } catch (error) {
        if (error.status !== 401 && error.status !== 403) {
            console.warn("Session tekshiruvi:", error.message);
        }

        state.currentUser = null;
        state.isAuthenticated = false;

        updateAuthInterface();

        return null;
    }
}


/* =========================================================
   12. LOGOUT
========================================================= */

async function handleLogout() {
  

    try {
        await apiRequest(APP_CONFIG.endpoints.logout, {
            method: "POST"
        });
    } catch (error) {
        console.warn("Logout server xabari:", error.message);
    }
    // Socket.IO ulanishini uzamiz
    if (muloqSocket) {
        muloqSocket.disconnect();
        muloqSocket = null;
    }

    state.currentUser = null;
state.isAuthenticated = false;
state.selectedUserId = null;
state.users = [];

    closeAuthModal();
    closeMobileChat();
    closeMobileProfile();

    DOM.chatHeader.hidden = true;
    DOM.messagesContainer.hidden = true;
    DOM.messageComposer.hidden = true;
    DOM.welcomeScreen.hidden = false;

    DOM.profileContent.hidden = true;
    DOM.profileEmptyState.hidden = false;

    updateAuthInterface();

    showNotification("Hisobingizdan chiqdingiz.");
}


/* =========================================================
   13. LOCAL STORAGE
========================================================= */

function saveState() {
    const data = {
        conversations: state.conversations,
        messages: state.messages,
        blockedUsers: state.blockedUsers,
        reportedUsers: state.reportedUsers
    };

    try {
        localStorage.setItem(
            APP_CONFIG.storageKey,
            JSON.stringify(data)
        );
    } catch (error) {
        console.error("LocalStorage saqlash xatosi:", error);

        showNotification(
            "Saqlash joyi to'lib qolgan. Katta rasmlarni o'chirib ko'ring.",
            "error"
        );
    }
}


function loadState() {
    try {
        const saved = localStorage.getItem(APP_CONFIG.storageKey);

        if (!saved) return;

        const data = JSON.parse(saved);

        state.conversations = Array.isArray(data.conversations)
            ? data.conversations
            : [];

        state.messages = data.messages && typeof data.messages === "object"
            ? data.messages
            : {};

        state.blockedUsers = Array.isArray(data.blockedUsers)
            ? data.blockedUsers
            : [];

        state.reportedUsers = Array.isArray(data.reportedUsers)
            ? data.reportedUsers
            : [];

    } catch (error) {
        console.error("Saqlangan ma'lumotlarni o'qish xatosi:", error);
    }
}


/* =========================================================
   14. CONVERSATIONS
========================================================= */


function getConversation(userId) {
    const targetUserId = String(userId || "");

    const currentUserId = String(state.currentUser?.id || "");

    return state.conversations.find(conversation => {
        const participantIds = (conversation.participantIds || [])
            .map(id => String(id));

        return participantIds.includes(targetUserId) &&
            participantIds.includes(currentUserId);
    });
}



function getConversationMessages(userId) {
    return state.messages[userId] || [];
}


function getLastMessage(userId) {
    const messages = getConversationMessages(userId);

    return messages.length
        ? messages[messages.length - 1]
        : null;
}


function createConversation(userId) {
    let conversation = getConversation(userId);

    if (conversation) return conversation;

    const currentId = state.currentUser?.id || "guest-user";

    conversation = {
        id: createId("conversation"),
        participantIds: [currentId, userId],
        lastMessage: null,
        unreadCount: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
    };

    state.conversations.push(conversation);
    saveState();

    return conversation;
}


function updateConversation(userId) {
    const conversation = getConversation(userId);

    if (!conversation) return;

    const lastMessage = getLastMessage(userId);

    conversation.lastMessage = lastMessage
        ? lastMessage.content
        : "";

    conversation.updatedAt = lastMessage
        ? lastMessage.createdAt
        : new Date().toISOString();

    saveState();
}


/* =========================================================
   15. PEOPLE FILTERING
========================================================= */

function matchesIntention(userIntention, selectedIntention) {
    if (!selectedIntention) return true;

    const value = String(userIntention || "").toLocaleLowerCase("uz");

    const intentionMap = {
        friendship: ["do'st", "dost", "friend"],
        communication: ["suhbat", "muloqot", "communication"],
        serious: ["jiddiy", "serious"]
    };

    const keywords = intentionMap[selectedIntention] || [selectedIntention];

    return keywords.some(keyword => value.includes(keyword));
}


function matchesLanguage(userLanguages, selectedLanguage) {
    if (!selectedLanguage) return true;

    const languageMap = {
        uz: ["o'zbek", "uzbek", "uz"],
        ru: ["rus", "russian", "ru"],
        en: ["ingliz", "english", "en"]
    };

    const accepted = languageMap[selectedLanguage] || [selectedLanguage];

    return (userLanguages || []).some(language => {
        const normalized = String(language).toLocaleLowerCase("uz");

        return accepted.some(item => normalized.includes(item));
    });
}


function getFilteredUsers() {
    const query = state.searchQuery.trim().toLocaleLowerCase("uz");

    return state.users.filter(user => {
        if (state.currentUser && user.id === state.currentUser.id) {
            return false;
        }

        if (state.blockedUsers.includes(user.id)) {
            return false;
        }

        const filters = state.filters;

        if (filters.gender && user.gender !== filters.gender) {
            return false;
        }

        if (filters.ageMin && Number(user.age) < Number(filters.ageMin)) {
            return false;
        }

        if (filters.ageMax && Number(user.age) > Number(filters.ageMax)) {
            return false;
        }

        if (filters.region && user.region !== filters.region) {
            return false;
        }

        if (filters.district && user.district !== filters.district) {
            return false;
        }

        if (filters.maritalStatus && user.maritalStatus !== filters.maritalStatus) {
            return false;
        }

        if (!matchesIntention(user.intention, filters.intention)) {
            return false;
        }

        if (!matchesLanguage(user.languages, filters.language)) {
            return false;
        }

        if (query) {
            const searchable = [
                user.name,
                user.region,
                user.district,
                user.bio,
                user.intention,
                ...(user.interests || []),
                ...(user.languages || [])
            ].join(" ").toLocaleLowerCase("uz");

            if (!searchable.includes(query)) {
                return false;
            }
        }

        return true;
    });
}


/* =========================================================
   16. RENDER PEOPLE
========================================================= */


function renderUnifiedList() {
    const currentId = String(state.currentUser?.id || "guest-user");

    // Foydalanuvchilarni olish
    const users = getFilteredUsers().filter(user => {
        const userId = String(user.id || user._id || "");

        return userId &&
            userId !== currentId &&
            !state.blockedUsers.map(String).includes(userId);
    });

    // Har bir foydalanuvchiga tegishli mavjud suhbatni topish
    const items = users.map(user => {
        const userId = String(user.id || user._id);

        const conversation = state.conversations.find(item => {
            const participantIds = (item.participantIds || []).map(String);

            return participantIds.includes(currentId) &&
                participantIds.includes(userId);
        }) || null;

        const lastMessage = getLastMessage(userId);

        let preview = `${user.region || ""}`;

        if (user.district) {
            preview += preview
                ? ` · ${user.district}`
                : user.district;
        }

        // Oxirgi xabar matnini aniqlash
        if (lastMessage) {
            preview = lastMessage.type === "image"
                ? "Rasm yuborildi"
                : lastMessage.content || lastMessage.text || "Xabar yuborildi";
        } else if (conversation?.lastMessageText) {
            preview = conversation.lastMessageText;
        } else if (
            typeof conversation?.lastMessage === "string" &&
            conversation.lastMessage
        ) {
            preview = conversation.lastMessage;
        }

        const unreadCount = Number(conversation?.unreadCount) || 0;

        const messageDate = lastMessage?.createdAt ||
            conversation?.lastMessageAt ||
            conversation?.updatedAt;

        const time = lastMessage || conversation?.lastMessageAt
            ? (messageDate ? formatTime(messageDate) : "")
            : "";

        return {
            user,
            userId,
            conversation,
            preview: preview || "Hudud ko'rsatilmagan",
            unreadCount,
            time,
            sortDate: conversation
                ? new Date(conversation.updatedAt || conversation.lastMessageAt || 0).getTime()
                : 0
        };
    });

    // Avval suhbatlari borlar, keyin oxirgi faollik bo'yicha saralash
    items.sort((a, b) => {
        if (a.conversation && !b.conversation) return -1;
        if (!a.conversation && b.conversation) return 1;

        if (a.conversation && b.conversation) {
            return b.sortDate - a.sortDate;
        }

        return String(a.user.name || "").localeCompare(
            String(b.user.name || ""),
            "uz"
        );
    });

    // Umumiy o'qilmagan xabarlar soni
    const totalUnread = items.reduce((total, item) => {
        return total + item.unreadCount;
    }, 0);

    if (DOM.totalUnreadCount) {
        DOM.totalUnreadCount.textContent = totalUnread;
        DOM.totalUnreadCount.hidden = totalUnread === 0;
    }

    if (DOM.peopleCount) {
        DOM.peopleCount.textContent = items.length;
    }

    // Bo'sh ro'yxat
   if (!items.length) {
    const emptyHTML = `
        <div class="list-placeholder">
            <i class="fa-solid fa-magnifying-glass"></i>
            <h3>Foydalanuvchi topilmadi</h3>
            <p>Qidiruv yoki filtr shartlarini o'zgartirib ko'ring.</p>
        </div>
    `;

    if (DOM.peopleList) {
        DOM.peopleList.innerHTML = emptyHTML;
    }

    return;
}

    // Yagona ro'yxat HTML
    const html = items.map(item => {
        const { user, userId, preview, unreadCount, time } = item;

        return `
            <article
                class="chat-list-item ${state.selectedUserId === userId ? "active" : ""}"
                data-user-id="${escapeHTML(userId)}"
                tabindex="0"
                role="button"
                aria-label="${escapeHTML(user.name)} bilan suhbatni ochish"
            >
                <div class="user-avatar">
                    <img
                        src="${escapeHTML(user.avatar || APP_CONFIG.defaultAvatar)}"
                        alt="${escapeHTML(user.name)}"
                        loading="lazy"
                    >

                    ${user.online
                        ? '<span class="online-indicator"></span>'
                        : ""
                    }
                </div>

                <div class="chat-list-info">
                    <h3>
                        ${escapeHTML(user.name)}
                        ${user.age ? `, ${Number(user.age)}` : ""}
                    </h3>

                    <p>${escapeHTML(preview)}</p>
                </div>

                <div class="chat-list-meta">
                    <span>${escapeHTML(time)}</span>

                    ${unreadCount > 0
                        ? `
                            <span class="chat-unread-badge">
                                ${unreadCount}
                            </span>
                        `
                        : ""
                    }
                </div>
            </article>
        `;
    }).join("");

    // Hozircha ikkala eski panelda ham bir xil ro'yxat
    if (DOM.peopleList) {
        DOM.peopleList.innerHTML = html;
    }

    if (DOM.chatList) {
        DOM.chatList.innerHTML = html;
    }
}

// Eski funksiyalarni saqlaymiz.
// Chunki loyihaning boshqa joylarida ular chaqirilayotgan bo'lishi mumkin.
function renderPeople() {
    renderUnifiedList();
}

function renderChats() {
    renderUnifiedList();
}




function renderOnlineUsers() {
    const currentId = String(state.currentUser?.id || "");

    const blockedIds = (state.blockedUsers || []).map(id =>
        String(id)
    );

    const onlineUsers = (state.users || []).filter(user => {
        const userId = String(user.id || user._id || "");

        return (
            userId &&
            userId !== currentId &&
            !blockedIds.includes(userId) &&
            user.online === true
        );
    });

    if (DOM.onlineCount) {
        DOM.onlineCount.textContent = onlineUsers.length;
    }
}


/* =========================================================
   17. RENDER CHATS
========================================================= */




function renderBlockedUsers() {
    const blockedIds = state.blockedUsers;

    DOM.blockedCount.textContent = blockedIds.length;
    DOM.blockedCount.hidden = blockedIds.length === 0;

    if (!blockedIds.length) {
        DOM.blockedList.innerHTML = `
            <div class="list-placeholder">
                <i class="fa-solid fa-user-lock"></i>
                <h3>Bloklanganlar yo'q</h3>
                <p>
                    Siz bloklagan foydalanuvchilar shu yerda ko'rinadi.
                </p>
            </div>
        `;
        return;
    }

    DOM.blockedList.innerHTML = blockedIds.map(userId => {
        const user = getUser(userId);

        if (!user) {
            return `
                <article class="blocked-user-card">
                    <div class="blocked-user-info">
                        <h3>Foydalanuvchi</h3>
                        <span>Bloklangan</span>
                    </div>

                    <button
                        class="unblock-user-button"
                        data-unblock-user-id="${escapeHTML(userId)}"
                    >
                        Blokdan chiqarish
                    </button>
                </article>
            `;
        }

        return `
            <article class="blocked-user-card">
                <img
                    src="${escapeHTML(user.avatar || APP_CONFIG.defaultAvatar)}"
                    alt="${escapeHTML(user.name)}"
                >

                <div class="blocked-user-info">
                    <h3>${escapeHTML(user.name)}</h3>
                    <span>Bloklangan</span>
                </div>

                <button
                    class="unblock-user-button"
                    data-unblock-user-id="${escapeHTML(user.id)}"
                >
                    Blokdan chiqarish
                </button>
            </article>
        `;
    }).join("");
}



async function unblockUser(userId) {
    try {
        const result = await apiRequest(
            `/api/users/${encodeURIComponent(userId)}/block`,
            {
                method: "DELETE"
            }
        );

        if (result.success === false) {
            throw new Error(result.message || "Blokdan chiqarish amalga oshmadi.");
        }

        state.blockedUsers = state.blockedUsers.filter(
            id => String(id) !== String(userId)
        );

        saveState();

        renderBlockedUsers();
        renderPeople();
        renderChats();

        showNotification("Foydalanuvchi blokdan chiqarildi.");

    } catch (error) {
        console.error("Blokdan chiqarish xatosi:", error);
        showNotification(error.message || "Blokdan chiqarishda xatolik yuz berdi.", "error");
    }
}






/* =========================================================
   18. OPEN CHAT
========================================================= */


function clearFaceChatVideoElements() {
    for (const element of [
        DOM.faceChatMyVideo,
        DOM.faceChatTheirVideo
    ]) {
        if (!element) continue;

        element.pause();
        element.onended = null;
        element.ontimeupdate = null;
        element.onloadeddata = null;
        element.onplay = null;
        element.onpause = null;
        element.removeAttribute("src");
        element.load();
        element.hidden = true;
        element.dataset.faceChatOwner = "";

        const playButton = document.getElementById(
            element.id === "faceChatMyVideo"
                ? "faceChatMyPlayButton"
                : "faceChatTheirPlayButton"
        );
        if (playButton) playButton.hidden = true;
    }
}

async function refreshFaceChatPanel(userId) {
    if (!state.isAuthenticated || !state.currentUser) {
        DOM.faceChatStage.hidden = true;
        DOM.messagesContainer.hidden = false;
        DOM.messageComposer.hidden = false;
        return;
    }

    try {
        const conversation = await ensureServerConversation(userId);

        // FACE-TO-CHAT: ochilgan suhbatdagi video bildirishnomasini o'qilgan deb belgilash
        if (String(state.selectedUserId) === String(userId)) {
            await apiRequest(
                `/api/conversations/${encodeURIComponent(conversation.serverId)}/read`,
                { method: "PATCH" }
            );

            if (String(state.selectedUserId) === String(userId)) {
                const localConversation = getConversation(userId);
                if (localConversation) localConversation.unreadCount = 0;
                renderChats();
            }
        }

        const result = await apiRequest(
            `/api/face-chat/${encodeURIComponent(conversation.serverId)}/status`
        );

        if (String(state.selectedUserId) !== String(userId)) return;

        const faceChat = result.faceChat;

        if (!faceChat) {
            throw new Error("Face-to-Chat holati serverdan olinmadi.");
        }

        conversation.faceChat = {
            required: true,
            status: faceChat.status
        };

        if (faceChat.status === "unlocked") {
            clearFaceChatVideoElements();

            DOM.faceChatStage.hidden = true;
            DOM.messagesContainer.hidden = false;
            DOM.messageComposer.hidden = false;

            await loadServerMessages(userId);
            return;
        }

        DOM.messagesContainer.hidden = true;
        DOM.messageComposer.hidden = true;
        DOM.faceChatStage.hidden = false;

        const currentId = String(state.currentUser.id);
        const otherId = String(userId);

        const expiry = faceChat.expiresAt
            ? new Date(faceChat.expiresAt)
            : null;

        DOM.faceChatExpiry.textContent = expiry && !Number.isNaN(expiry.getTime())
            ? "Taklif muddati: " + expiry.toLocaleString("uz-UZ")
            : "";

        const isPending = faceChat.status === "pending";
        const canRestart = ["expired", "declined"].includes(faceChat.status);

        DOM.faceChatRestartButton.hidden = !canRestart;
        DOM.faceChatRestartButton.disabled = !canRestart;

        DOM.faceChatRecordButton.disabled =
            !isPending || faceChat.mine.videoUploaded;

        DOM.faceChatDeclineButton.hidden = !(
            isPending && faceChat.mine.videoUploaded
        );
        DOM.faceChatDeclineButton.disabled = !(
            isPending && faceChat.mine.videoUploaded
        );

        const canApprove = Boolean(faceChat.isInitiator);

        DOM.faceChatConsentButton.hidden = !canApprove;
        DOM.faceChatConsentButton.disabled = !(
            isPending &&
            canApprove &&
            faceChat.mine.videoUploaded &&
            faceChat.theirs.videoUploaded &&
            faceChat.mine.viewedTheirVideo
        );

        if (faceChat.status === "expired") {
            DOM.faceChatInstruction.textContent =
                "Tanishuv taklifining 24 soatlik muddati tugadi.";
        } else if (faceChat.status === "declined") {
            DOM.faceChatInstruction.textContent =
                "Bu tanishuv taklifi rad etilgan.";
        } else if (faceChat.status !== "pending") {
            DOM.faceChatInstruction.textContent =
                "Tanishuv hozircha davom ettirilmaydi.";
        } else if (!faceChat.mine.videoUploaded) {
            DOM.faceChatInstruction.textContent =
                "Tanishuvni boshlash uchun avval o'z video salomingizni yuboring.";
        } else if (!faceChat.theirs.videoUploaded) {
            DOM.faceChatInstruction.textContent =
                "Videongiz yuborildi. Endi suhbatdoshingiz videosini kuting.";
        } else if (!faceChat.isInitiator) {
            DOM.faceChatInstruction.textContent =
                "Videongiz yuborildi. Tanishuvni boshlash qarorini birinchi video yuborgan foydalanuvchi beradi.";
        } else if (!faceChat.mine.viewedTheirVideo) {
            DOM.faceChatInstruction.textContent =
                "Suhbatdoshingiz videosini tomosha qiling. Keyin tanishuvni boshlashga qaror qilishingiz mumkin.";
        } else {
            DOM.faceChatInstruction.textContent =
                "Ikkala video ham tayyor. Tanishuvni boshlash uchun tugmani bosing.";
        }

        DOM.faceChatMyStatus.textContent = faceChat.mine.videoUploaded
            ? "Videongiz yuborilgan"
            : "Video yuborilmagan";

        DOM.faceChatTheirStatus.textContent = faceChat.theirs.videoUploaded
            ? (faceChat.theirs.viewedTheirVideo
                ? "Suhbatdoshingiz sizning videongizni ko'rgan"
                : "Video yuborilgan")
            : "Video kutilmoqda";

        async function loadPrivateVideo(element, ownerId, uploaded, statusElement, emptyText, isOther) {
            if (!isPending) {
                element.pause();
                element.removeAttribute("src");
                element.load();
                element.hidden = true;
                element.dataset.faceChatOwner = "";
                statusElement.textContent = faceChat.status === "expired"
                    ? "Taklif muddati tugagan"
                    : faceChat.status === "declined"
                        ? "Taklif rad etilgan"
                        : emptyText;
                return;
            }

            if (!uploaded) {
                element.pause();
                element.removeAttribute("src");
                element.load();
                element.hidden = true;
                element.dataset.faceChatOwner = "";
                statusElement.textContent = emptyText;
                return;
            }

            if (
                element.dataset.faceChatOwner === ownerId &&
                element.src &&
                !element.paused
            ) {
                return;
            }

            try {
                const videoResult = await apiRequest(
                    `/api/face-chat/${encodeURIComponent(conversation.serverId)}/video/${encodeURIComponent(ownerId)}`
                );

                if (String(state.selectedUserId) !== String(userId)) return;

                if (!videoResult.videoUrl) {
                    throw new Error("Video havolasi topilmadi.");
                }

                element.autoplay = false;
                element.loop = false;
                element.muted = false;
                element.volume = 1;
                element.controls = false;
                element.playsInline = true;
                element.preload = "auto";

                element.crossOrigin = "anonymous";
                element.src = videoResult.videoUrl;
                element.dataset.faceChatOwner = ownerId;
                element.hidden = false;

                const playButton = document.getElementById(
                    element.id === "faceChatMyVideo"
                        ? "faceChatMyPlayButton"
                        : "faceChatTheirPlayButton"
                );

                if (playButton) playButton.hidden = false;
                statusElement.textContent = "Ko'rish uchun Play tugmasini bosing";

                // Video birinchi kadrini poster sifatida tayyorlash.
                element.onloadeddata = () => {
                    try {
                        const canvas = document.createElement("canvas");
                        canvas.width = element.videoWidth;
                        canvas.height = element.videoHeight;

                        const context = canvas.getContext("2d");
                        if (!context || !canvas.width || !canvas.height) return;

                        context.drawImage(element, 0, 0, canvas.width, canvas.height);
                        element.poster = canvas.toDataURL("image/jpeg", 0.82);
                    } catch (error) {
                        console.warn("Video posterini tayyorlab bo'lmadi:", error);
                    }
                };

                element.onplay = async () => {
                    if (playButton) playButton.hidden = true;

                    if (!isOther || element.dataset.faceChatViewed === "true") {
                        return;
                    }

                    element.dataset.faceChatViewed = "true";

                    try {
                        await apiRequest(
                            `/api/face-chat/${encodeURIComponent(conversation.serverId)}/viewed`,
                            { method: "POST", body: {} }
                        );

                        await refreshFaceChatPanel(userId);
                    } catch (error) {
                        element.dataset.faceChatViewed = "false";
                        console.error("Video ko'rilganini qayd etish xatosi:", error);
                    }
                };

                element.onpause = () => {
                    if (playButton && !element.ended) {
                        playButton.hidden = false;
                    }
                };

                element.onended = () => {
                    element.currentTime = 0;
                    if (playButton) playButton.hidden = false;
                };

                // Video faqat foydalanuvchi Play tugmasini bosganda boshlanadi.
            } catch (error) {
                console.error("Face-to-Chat video olish xatosi:", error);
                statusElement.textContent = "Videoni yuklab bo'lmadi. Qayta urinib ko'ring.";
            }
        }

        await Promise.all([
            loadPrivateVideo(
                DOM.faceChatMyVideo,
                currentId,
                faceChat.mine.videoUploaded,
                DOM.faceChatMyStatus,
                "Video yuborilmagan",
                false
            ),
            loadPrivateVideo(
                DOM.faceChatTheirVideo,
                otherId,
                faceChat.theirs.videoUploaded,
                DOM.faceChatTheirStatus,
                "Suhbatdoshingiz videosi kutilmoqda",
                true
            )
        ]);

    } catch (error) {
        if (error.status === 404) {
            DOM.faceChatStage.hidden = true;
            DOM.messagesContainer.hidden = false;
            DOM.messageComposer.hidden = false;
            await loadServerMessages(userId);
            return;
        }

        console.error("Face-to-Chat holatini olish xatosi:", error);

        if (String(state.selectedUserId) === String(userId)) {
            DOM.faceChatStage.hidden = false;
            DOM.messagesContainer.hidden = true;
            DOM.messageComposer.hidden = true;
            DOM.faceChatInstruction.textContent =
                "Tanishuv holatini serverdan olib bo'lmadi. Internetni tekshirib, qayta urinib ko'ring.";
        }
    }
}


function isProfileComplete(user) {
    const age = Number(user?.age);

    return Boolean(
        user &&
        Number.isInteger(age) &&
        age >= 18 &&
        age <= 100 &&
        ["male", "female", "other"].includes(user.gender) &&
        String(user.region || "").trim() &&
        String(user.district || "").trim() &&
        ["single", "divorced"].includes(user.maritalStatus) &&
        (
            user.maritalStatus !== "divorced" ||
            ["none", "1", "2", "3", "4", "5+"].includes(user.childrenCount)
        ) &&
        Boolean(user.hasAvatar)
    );
}


function openChat(userId) {
    const user = getUser(userId);

    if (!user) return;

    if (state.blockedUsers.includes(userId)) {
        showNotification("Bu foydalanuvchi bloklangan.", "error");
        return;
    }

    if (state.isAuthenticated && !isProfileComplete(state.currentUser)) {
        state.pendingChatUserId = userId;
        state.requireProfileCompletion = true;
        openMyProfileEditor();
        showNotification("Chatni boshlashdan oldin profilingizni to'ldiring.", "error");
        return;
    }

    state.selectedMessageIds = [];
    state.selectedUserId = userId;

    createConversation(userId);

    const conversation = getConversation(userId);

    if (conversation) {
        conversation.unreadCount = 0;
    }

    DOM.welcomeScreen.hidden = true;
    DOM.chatHeader.hidden = false;

    // Face-to-Chat tekshirilguncha oddiy chat yopiq turadi.
    DOM.faceChatStage.hidden = true;
    DOM.messagesContainer.hidden = state.isAuthenticated;
    DOM.messageComposer.hidden = state.isAuthenticated;

    DOM.chatUserName.textContent = `${user.name}, ${user.age}`;
    DOM.chatUserAvatar.src = user.avatar || APP_CONFIG.defaultAvatar;
    DOM.chatUserAvatar.alt = user.name;

    DOM.chatUserStatus.textContent = user.online ? "Online" : "Offline";
    DOM.chatOnlineIndicator.hidden = !user.online;

    DOM.profileEmptyState.hidden = true;
    DOM.profileContent.hidden = false;

   renderMessages();

if (state.isAuthenticated) {
    refreshFaceChatPanel(userId);
} else {
    DOM.faceChatStage.hidden = true;
    DOM.messagesContainer.hidden = false;
    DOM.messageComposer.hidden = false;
}
    renderProfile(user);
    renderPeople();
    renderChats();

    if (window.innerWidth <= 650) {
        document.querySelector(".app-container")
            ?.classList.add("mobile-chat-open");
    }

    saveState();
}


/* =========================================================
   19. PROFILE
========================================================= */

function renderProfile(user) {
    if (!user) return;

    DOM.profileMainPhoto.src = user.avatar || APP_CONFIG.defaultAvatar;
    DOM.profileMainPhoto.alt = user.name;

    DOM.profileName.textContent = user.name;

    DOM.profileAgeLocation.textContent =
        `${user.age || "?"} yosh · ${user.region || "Hudud ko'rsatilmagan"}`;

    DOM.profileLocation.textContent =
        `${user.region || ""}${user.district ? " · " + user.district : ""}`;

    DOM.profileBio.textContent =
        user.bio || "Foydalanuvchi hali o'zi haqida ma'lumot kiritmagan.";

    DOM.profileLanguages.textContent =
        (user.languages || []).join(", ") || "Ko'rsatilmagan";

    DOM.profileIntention.textContent =
        user.intention || "Ko'rsatilmagan";

    DOM.profileOnlineStatus.hidden = !user.online;

    DOM.profileInterests.innerHTML = (user.interests || []).map(interest => `
        <span class="interest-tag">${escapeHTML(interest)}</span>
    `).join("");
}


function openProfile(userId) {
    const user = getUser(userId);

    if (!user) return;

    if (window.innerWidth <= 650) {
        DOM.profilePanel.classList.add("mobile-profile-open");
    }

    renderProfile(user);

    DOM.profileEmptyState.hidden = true;
    DOM.profileContent.hidden = false;
}


/* =========================================================
   20. SEND MESSAGE — LOCAL DEMO
========================================================= */

/* =========================================================
   20. SEND MESSAGE — MONGODB
========================================================= */



async function sendMessage(content, type = "text") {
    const user = getSelectedUser();

    if (!state.isAuthenticated || !state.currentUser) {
        showNotification("Xabar yuborish uchun hisobingizga kiring.", "error");
        return;
    }

    if (!user) {
        showNotification("Avval suhbatdoshni tanlang.", "error");
        return;
    }

    if (state.blockedUsers.includes(user.id)) {
        showNotification("Bu foydalanuvchiga xabar yuborib bo'lmaydi.", "error");
        return;
    }

    const isImage = type === "image";
    const imageFile = isImage ? selectedImageFile : null;
    const normalizedContent = String(content || "").trim();

    if (isImage && !imageFile) return;
    if (!isImage && !normalizedContent) return;

    if (!isImage && normalizedContent.length > APP_CONFIG.maxMessageLength) {
        showNotification("Xabar juda uzun.", "error");
        return;
    }

    const userId = String(user.id);
    const currentUserId = String(state.currentUser.id);

    const tempId = `temp-${currentUserId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const tempMessage = {
        id: tempId,
        _id: tempId,
        conversationId: null,
        senderId: currentUserId,
        receiverId: userId,
        content: isImage ? selectedImagePreviewUrl : normalizedContent,
        imageUrl: isImage ? selectedImagePreviewUrl : null,
        type: isImage ? "image" : "text",
        isRead: false,
        status: "sending",
        createdAt: new Date().toISOString()
    };

    state.messages[userId] ||= [];
    state.messages[userId].push(tempMessage);

    if (!isImage) {
        DOM.messageInput.value = "";
    } else {
        clearSelectedImage();
    }

    updateComposerState();
    updateConversation(userId);
    renderMessages();
    renderChats();
    saveState();

    try {
        const conversation = await ensureServerConversation(userId);

        if (!conversation?.serverId) {
            throw new Error("Suhbat serverda yaratilmadi.");
        }

        tempMessage.conversationId = String(conversation.serverId);

        const formData = new FormData();

        formData.append("conversationId", conversation.serverId);

        if (isImage) {
            formData.append("image", imageFile);
        } else {
            formData.append("text", normalizedContent);
        }

        const result = await apiRequest("/api/messages", {
            method: "POST",
            body: formData
        });

        const savedMessage = result.message || result.data?.message;

        if (!savedMessage) {
            throw new Error("Server xabar ma'lumotlarini qaytarmadi.");
        }

        const message = normalizeServerMessage(savedMessage);
        const messages = state.messages[userId] || [];

        const tempIndex = messages.findIndex(
            item => String(item.id || item._id) === tempId
        );

        const duplicateIndex = messages.findIndex(
            item => String(item.id || item._id) === String(message.id)
        );

        if (tempIndex !== -1) {
            if (duplicateIndex !== -1 && duplicateIndex !== tempIndex) {
                messages.splice(tempIndex, 1);
            } else {
                messages[tempIndex] = message;
            }
        } else if (duplicateIndex === -1) {
            messages.push(message);
        }

        state.messages[userId] = messages.sort(
            (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
        );

        updateConversation(userId);
        renderMessages();
        renderChats();
        saveState();

    } catch (error) {
        console.error("Xabar yuborish xatosi:", error);

        const messages = state.messages[userId] || [];

        const failedMessage = messages.find(
            item => String(item.id || item._id) === tempId
        );

        if (failedMessage) {
            failedMessage.status = "failed";
            failedMessage.sendError = error.message;
        }

        renderMessages();
        saveState();

        showNotification(
            "Xabar yuborilmadi: " + error.message,
            "error"
        );
    }
}






/* =========================================================
   21. RENDER MESSAGES
========================================================= */
function toggleMessageSelection(messageId) {
    const id = String(messageId);

    if (!id) return;

    const selected = state.selectedMessageIds;
    const index = selected.indexOf(id);

    if (index >= 0) {
        selected.splice(index, 1);
    } else {
        selected.push(id);
    }

    renderMessages();
    renderMessageSelectionBar();
}


function clearMessageSelection() {
    state.selectedMessageIds = [];

    renderMessages();
    renderMessageSelectionBar();
}


function renderMessageSelectionBar() {
    const bar = DOM.messageSelectionBar;
    const count = DOM.selectedMessageCount;

    if (!bar || !count) return;

    const total = state.selectedMessageIds.length;

    bar.hidden = total === 0;
    count.textContent = String(total);
}

async function deleteSelectedMessages() {
    const user = getSelectedUser();
    const messageIds = [...state.selectedMessageIds];

    if (!user || !messageIds.length) {
        showNotification("Avval o'chiriladigan xabarlarni tanlang.", "error");
        return;
    }

    if (state.isDeletingMessages) return;

   state.isDeletingMessages = true;
    
    const button = DOM.deleteSelectedMessagesButton;
    setButtonLoading(button, true, "O'chirilmoqda...");

    try {
        const conversation = await ensureServerConversation(user.id);

        const result = await apiRequest(
            `/api/conversations/${encodeURIComponent(conversation.serverId)}/messages`,
            {
                method: "DELETE",
                body: {
                    messageIds
                }
            }
        );

        if (result.success === false) {
            throw new Error(result.message || "Xabarlarni o'chirib bo'lmadi.");
        }

        const deletedIds = new Set(
            (result.deletedIds || messageIds).map(String)
        );

       state.messages[user.id] =
    (state.messages[user.id] || []).filter(message => {
        const id = String(message.id || message._id || "");
        return !deletedIds.has(id);
    });

        state.selectedMessageIds = [];

        updateConversation(user.id);
        renderMessages();
        renderChats();
        saveState();

        showNotification("Tanlangan xabarlar o'chirildi.");

    } catch (error) {
        console.error("Xabarlarni o'chirish xatosi:", error);

        showNotification(
            "Xabarlarni o'chirib bo'lmadi: " + error.message,
            "error"
        );

    } finally {
        state.isDeletingMessages = false;
        setButtonLoading(button, false);
    }
}


function renderMessages() {
    const user = getSelectedUser();

    if (!user) return;

    const messages = getConversationMessages(user.id);

    if (!Array.isArray(state.selectedMessageIds)) {
        state.selectedMessageIds = [];
    }

    if (!messages.length) {
        DOM.messagesList.innerHTML = `
            <div class="list-placeholder">
                <i class="fa-regular fa-message"></i>
                <h3>Suhbatni boshlang</h3>
                <p>
                    ${escapeHTML(user.name)} bilan birinchi xabaringizni yuboring.
                </p>
            </div>
        `;

        renderMessageSelectionBar();
        return;
    }

    let previousDate = "";

    DOM.messagesList.innerHTML = messages.map(message => {
        const messageDate = formatDate(message.createdAt);

        let dateDivider = "";

        if (messageDate !== previousDate) {
            previousDate = messageDate;

            dateDivider = `
                <div class="message-date">
                    ${escapeHTML(messageDate)}
                </div>
            `;
        }

        const currentId = String(state.currentUser?.id || "");

        const outgoing =
            String(message.senderId) === currentId;

        const isSelected = state.selectedMessageIds.includes(
            String(message.id)
        );

       let content;

        if (message.type === "video-call") {
            const callData = message.callData || {};
            const callStatus = callData.status || "failed";
            const duration = Math.max(0, Number(callData.durationSeconds) || 0);
            const minutes = Math.floor(duration / 60);
            const seconds = duration % 60;
            const durationText = minutes > 0
                ? minutes + " daqiqa " + seconds + " soniya"
                : seconds + " soniya";

            const labels = {
                completed: "Video qo'ng'iroq yakunlandi",
                missed: "O'tkazib yuborilgan qo'ng'iroq",
                declined: "Qo'ng'iroq rad etildi",
                failed: "Qo'ng'iroq amalga oshmadi",
                cancelled: "Qo'ng'iroq bekor qilindi"
            };

            const icons = {
                completed: "fa-check-circle",
                missed: "fa-phone-slash",
                declined: "fa-phone-slash",
                failed: "fa-circle-exclamation",
                cancelled: "fa-phone-slash"
            };

            content = '<div class="video-call-card ' + escapeHTML(callStatus) + '">' +
                '<div class="video-call-icon"><i class="fa-solid ' +
                escapeHTML(icons[callStatus] || "fa-video") + '"></i></div>' +
                '<div class="video-call-details"><strong>' +
                escapeHTML(labels[callStatus] || "Video qo'ng'iroq") + '</strong>' +
                (callStatus === "completed"
                    ? '<span>Davomiyligi: ' + escapeHTML(durationText) + '</span>'
                    : "") +
                '</div></div>';
        } else if (message.type === "image") {
            content = '<img class="message-image" src="' +
                escapeHTML(message.imageUrl || message.content || "") +
                '" alt="Yuborilgan rasm" loading="lazy">';
        } else {
            content = '<span>' + escapeHTML(message.content || "") + '</span>';
        }

       const statusIcon = outgoing && message.type !== "video-call"
    ? (
        message.isRead
            ? '<i class="fa-solid fa-check-double message-status read"></i>'
            : '<i class="fa-solid fa-check message-status"></i>'
    )
    : "";

        return `
            ${dateDivider}

            <div
                class="message-row
                ${outgoing ? "outgoing" : "incoming"}
                ${message.type === "video-call" ? "video-call-row" : ""}
                ${isSelected ? "message-selected" : ""}"
                data-message-id="${escapeHTML(message.id)}"
            >
                <div class="message-bubble">
                    <div class="message-content">
                        ${content}
                    </div>

                    <div class="message-meta">
                        <span class="message-time">
                            ${escapeHTML(formatTime(message.createdAt))}
                        </span>
                        ${statusIcon}
                    </div>
                </div>
            </div>
        `;
    }).join("");

    renderMessageSelectionBar();

    DOM.messagesContainer.scrollTop =
        DOM.messagesContainer.scrollHeight;
}



/* =========================================================
   22. MESSAGE COMPOSER
========================================================= */

function updateComposerState() {
    const value = DOM.messageInput.value;

    DOM.messageLength.textContent =
        `${value.length}/${APP_CONFIG.maxMessageLength}`;

DOM.sendMessageButton.disabled =
    !value.trim() && !selectedImageFile;

    DOM.messageInput.style.height = "auto";

    DOM.messageInput.style.height =
        `${Math.min(DOM.messageInput.scrollHeight, 130)}px`;
}


/* =========================================================
   23. GLOBAL SEARCH
========================================================= */

function handleSearch() {
    state.searchQuery = DOM.globalSearch.value;

    DOM.clearSearch.hidden = !state.searchQuery;

    renderPeople();
    renderOnlineUsers();
}


function searchMessages() {
    const query = DOM.messageSearchInput.value
        .trim()
        .toLocaleLowerCase("uz");

    if (!query) {
        renderMessages();
        return;
    }

    const user = getSelectedUser();

    if (!user) return;

    const messages = getConversationMessages(user.id);

    const filtered = messages.filter(message => {
        return String(message.content)
            .toLocaleLowerCase("uz")
            .includes(query);
    });

    if (!filtered.length) {
        DOM.messagesList.innerHTML = `
            <div class="list-placeholder">
                <i class="fa-solid fa-magnifying-glass"></i>
                <h3>Xabar topilmadi</h3>
                <p>Boshqa so'z bilan qidirib ko'ring.</p>
            </div>
        `;

        return;
    }

    const currentId = state.currentUser?.id || "guest-user";

    DOM.messagesList.innerHTML = filtered.map(message => {
        const outgoing = message.senderId === currentId;

        const content = message.type === "image"
            ? `<img class="message-image" src="${escapeHTML(message.content)}" alt="Rasm">`
            : `<span>${escapeHTML(message.content)}</span>`;

        return `
            <div class="message-row ${outgoing ? "outgoing" : "incoming"}">
                <div class="message-bubble">
                    ${content}
                    <span class="message-time">
                        ${formatTime(message.createdAt)}
                    </span>
                </div>
            </div>
        `;
    }).join("");
}




async function handleIncomingSocketMessage(payload) {
    try {
        const rawMessage =
            payload?.message ||
            payload?.data?.message ||
            payload?.data ||
            payload;

        const message = normalizeServerMessage(rawMessage);

        const currentId = String(state.currentUser?.id || "");
        const senderId = String(message.senderId || "");
        const receiverId = String(message.receiverId || "");

        if (!message.id || !senderId || !receiverId) {
            console.warn("Kelgan xabar ma'lumotlari noto'g'ri:", payload);
            return;
        }

        const isIncoming = receiverId === currentId;

        const chatUserId = isIncoming
            ? senderId
            : receiverId;

        const conversation = state.conversations.find(item =>
            String(item.serverId || item.id) ===
            String(message.conversationId)
        );

        if (conversation) {
            conversation.lastMessage = message.content;
            conversation.updatedAt = message.createdAt;
        }

        const selectedUser = getSelectedUser();

        const activeChatUserId = String(
            selectedUser?.id || selectedUser?._id || ""
        );

        const isActiveChat =
            activeChatUserId === chatUserId &&
            !DOM.messagesContainer.hidden &&
            document.visibilityState === "visible";

        // Xabarni tegishli suhbatga joylashtiramiz.
        state.messages[chatUserId] ||= [];

        const alreadyExists = state.messages[chatUserId].some(item =>
            String(item.id || item._id) === String(message.id)
        );

        if (!alreadyExists) {
            state.messages[chatUserId].push(message);
        }

// Yangi kiruvchi xabar uchun ovoz
// Faqat takrorlanmagan va faol chatdan tashqaridagi xabar.
if (isIncoming && !alreadyExists && !isActiveChat) {
    playMessageNotificationSound();
}

// Faqat yangi kelgan xabar uchun unread hisoblagichni oshiramiz
if (isIncoming && !alreadyExists && !isActiveChat && conversation) {
    conversation.unreadCount =
        (Number(conversation.unreadCount) || 0) + 1;
}
        if (isActiveChat) {
            renderMessages();

            // Faol chatda kelgan xabarni o'qilgan deb belgilaymiz.
            if (isIncoming) {
                try {
                    await apiRequest(
                        `/api/conversations/${encodeURIComponent(message.conversationId)}/read`,
                        {
                            method: "PATCH"
                        }
                    );

                    if (conversation) {
                        conversation.unreadCount = 0;
                    }

                } catch (readError) {
                    console.error(
                        "Xabarni o'qilgan deb belgilash xatosi:",
                        readError
                    );
                }
            }
        }

        renderChats();
        saveState();

    } catch (error) {
        console.error(
            "Kelgan xabarni ko'rsatishda xato:",
            error
        );
    }
}



function openFilterModal() {
    DOM.filterModal.hidden = false;
}


function closeFilterModal() {
    DOM.filterModal.hidden = true;
}


function populateDistrictSelect(select, region, options = {}) {
    if (!select) return;

    const placeholder = options.placeholder || "Tumanni tanlang";
    const selectedValue = String(options.selectedValue || "").trim();
    const districts = [...(REGION_DISTRICTS[region] || [])];

    if (selectedValue && !districts.includes(selectedValue)) {
        districts.push(selectedValue);
    }

    select.innerHTML = `
        <option value="">${escapeHTML(placeholder)}</option>
        ${districts.map(district => `
            <option value="${escapeHTML(district)}">
                ${escapeHTML(district)}
            </option>
        `).join("")}
    `;

    select.disabled = !region;

    if (selectedValue) {
        select.value = selectedValue;
    }
}

function updateDistrictOptions() {
    populateDistrictSelect(
        DOM.filterDistrict,
        DOM.filterRegion.value,
        { placeholder: "Barcha tumanlar" }
    );
}

function updateEditDistrictOptions() {
    populateDistrictSelect(
        DOM.editProfileDistrict,
        DOM.editProfileRegion.value
    );
}


function applyFilters(event) {
    event.preventDefault();

    const nextFilters = {
        gender: DOM.filterGender.value,
        ageMin: DOM.filterAgeMin.value,
        ageMax: DOM.filterAgeMax.value,
        region: DOM.filterRegion.value,
        district: DOM.filterDistrict.value,
        maritalStatus: DOM.filterMaritalStatus.value,
        intention: DOM.filterIntention.value,
        language: DOM.filterLanguage.value
    };

    if (
        nextFilters.ageMin &&
        Number(nextFilters.ageMin) < 18
    ) {
        showNotification("Yosh chegarasi 18 dan boshlanadi.", "error");
        return;
    }

    if (
        nextFilters.ageMax &&
        Number(nextFilters.ageMax) < 18
    ) {
        showNotification("Yosh chegarasi 18 dan boshlanadi.", "error");
        return;
    }

    if (
        nextFilters.ageMin &&
        nextFilters.ageMax &&
        Number(nextFilters.ageMin) > Number(nextFilters.ageMax)
    ) {
        showNotification("Yosh oralig'i noto'g'ri kiritilgan.", "error");
        return;
    }

    state.filters = nextFilters;

    renderPeople();
    renderOnlineUsers();

    closeFilterModal();

    showNotification("Filtrlar qo'llanildi.");
}


function resetFilters() {
    state.filters = {
        gender: "",
        ageMin: "",
        ageMax: "",
        region: "",
        district: "",
        maritalStatus: "",
        intention: "",
        language: ""
    };

    DOM.filterForm.reset();

    updateDistrictOptions();
    renderPeople();
    renderOnlineUsers();
}


/* =========================================================
   25. TABS
========================================================= */



function switchTab(tabName) {
    state.activeTab = tabName;

    const tabs = {
        people: {
            button: DOM.peopleTab,
            panel: DOM.peoplePanel
        },
        blocked: {
            button: DOM.blockedTab,
            panel: DOM.blockedPanel
        }
    };

    Object.entries(tabs).forEach(([name, elements]) => {
        const isActive = name === tabName;

        elements.button.classList.toggle("active", isActive);
        elements.button.setAttribute(
            "aria-selected",
            String(isActive)
        );

        elements.panel.classList.toggle("active", isActive);
        elements.panel.hidden = !isActive;
    });

    if (tabName === "people") {
        renderUnifiedList();
    }

    if (tabName === "blocked") {
        renderBlockedUsers();
    }
}




/* =========================================================
   26. IMAGE UPLOAD — LOCAL DEMO
========================================================= */


let selectedImageFile = null;
let selectedImagePreviewUrl = null;

function handleImageUpload(event) {
    const file = event.target.files?.[0];

    if (!file) return;

    const allowedTypes = [
        "image/jpeg",
        "image/png",
        "image/webp"
    ];

    if (!allowedTypes.includes(file.type)) {
        showNotification(
            "Faqat JPG, PNG yoki WebP rasmlar qabul qilinadi.",
            "error"
        );
        event.target.value = "";
        return;
    }

    if (file.size > APP_CONFIG.maxImageSize) {
        showNotification(
            "Rasm hajmi 5 MB dan oshmasligi kerak.",
            "error"
        );
        event.target.value = "";
        return;
    }

    if (!state.selectedUserId) {
        showNotification("Avval suhbatdoshni tanlang.", "error");
        event.target.value = "";
        return;
    }

    selectedImageFile = file;

    if (selectedImagePreviewUrl) {
        URL.revokeObjectURL(selectedImagePreviewUrl);
    }

    selectedImagePreviewUrl = URL.createObjectURL(file);

    let preview = document.getElementById("imagePreview");

    if (!preview) {
        preview = document.createElement("div");
        preview.id = "imagePreview";
        preview.className = "image-preview";

        DOM.messageComposer.prepend(preview);
    }

    preview.innerHTML = `
        <img src="${selectedImagePreviewUrl}" alt="Tanlangan rasm">

        <button
            type="button"
            id="removeSelectedImage"
            aria-label="Rasmni bekor qilish"
        >
            <i class="fa-solid fa-xmark"></i>
        </button>
    `;

    preview.hidden = false;

    document
        .getElementById("removeSelectedImage")
        .addEventListener("click", clearSelectedImage);

    updateComposerState();

    event.target.value = "";
}

function clearSelectedImage() {
    selectedImageFile = null;

    if (selectedImagePreviewUrl) {
        URL.revokeObjectURL(selectedImagePreviewUrl);
        selectedImagePreviewUrl = null;
    }

    document.getElementById("imagePreview")?.remove();

    if (DOM.imageUploadInput) {
        DOM.imageUploadInput.value = "";
    }

    updateComposerState();
}



/* =========================================================
   27. EMOJI
========================================================= */

function insertEmoji() {
    const emojis = [
        "😊", "😂", "❤️", "😍",
        "👍", "🔥", "🥰", "😉",
        "😎", "🤗", "😘", "👏"
    ];

    const emoji = emojis[Math.floor(Math.random() * emojis.length)];

    const input = DOM.messageInput;
    const start = input.selectionStart;
    const end = input.selectionEnd;

    input.value =
        input.value.slice(0, start) +
        emoji +
        input.value.slice(end);

    input.focus();

    const cursor = start + emoji.length;
    input.setSelectionRange(cursor, cursor);

    updateComposerState();
}


/* =========================================================
   28. VOICE MESSAGE PLACEHOLDER
========================================================= */

function handleVoiceButton() {
    showNotification(
        "Ovozli xabar funksiyasi keyingi bosqichda ulanadi."
    );
}


/* =========================================================
   29. BLOCK USER
========================================================= */



async function blockSelectedUser() {
    const user = getSelectedUser();

    if (!user) return;

    try {
        const result = await apiRequest(
            `/api/users/${encodeURIComponent(user.id)}/block`,
            {
                method: "POST"
            }
        );

        if (result.success === false) {
            throw new Error(result.message || "Bloklash amalga oshmadi.");
        }

        if (!state.blockedUsers.some(id => String(id) === String(user.id))) {
            state.blockedUsers.push(String(user.id));
        }

        state.selectedUserId = null;

        DOM.chatHeader.hidden = true;
        DOM.messagesContainer.hidden = true;
        DOM.messageComposer.hidden = true;
        DOM.welcomeScreen.hidden = false;

        DOM.profileContent.hidden = true;
        DOM.profileEmptyState.hidden = false;

        closeMobileChat();
        closeMobileProfile();

        renderPeople();
        renderOnlineUsers();
        renderChats();
        renderBlockedUsers();

        saveState();

        showNotification("Foydalanuvchi bloklandi.");

    } catch (error) {
        console.error("Bloklash xatosi:", error);
        showNotification(error.message || "Bloklashda xatolik yuz berdi.", "error");
    }
}




/* =========================================================
   30. REPORT USER
========================================================= */

function reportSelectedUser() {
    const user = getSelectedUser();

    if (!user) return;

    const reason = window.prompt(
        `${user.name} haqida shikoyat sababini yozing:`
    );

    if (!reason || !reason.trim()) return;

    state.reportedUsers.push({
        id: createId("report"),
        userId: user.id,
        reason: reason.trim(),
        createdAt: new Date().toISOString()
    });

    saveState();

    showNotification("Shikoyat demo rejimida saqlandi.");
}


/* =========================================================
   31. MOBILE NAVIGATION
========================================================= */

function closeMobileChat() {
    document.querySelector(".app-container")
        ?.classList.remove("mobile-chat-open");
}


function closeMobileProfile() {
    DOM.profilePanel.classList.remove("mobile-profile-open");
}


/* =========================================================
   32. AUTH EVENTS
========================================================= */


function bindAuthEvents() {
    const requiredElements = [
        "openLoginButton",
        "openRegisterButton",
        "closeAuthModal",
        "authModal",
        "switchAuthMode",
        "registerForm",
        "loginForm",
        "logoutButton"
    ];

    for (const id of requiredElements) {
        if (!DOM[id]) {
            console.error(`HTML element topilmadi: #${id}`);
        }
    }

    DOM.openLoginButton?.addEventListener("click", () => {
        openAuthModal("login");
    });

    DOM.openRegisterButton?.addEventListener("click", () => {
        openAuthModal("register");
    });

    DOM.closeAuthModal?.addEventListener("click", closeAuthModal);

    DOM.authModal?.addEventListener("click", event => {
        if (event.target === DOM.authModal) {
            closeAuthModal();
        }
    });

    DOM.switchAuthMode?.addEventListener("click", () => {
        const isRegister = !DOM.registerForm.hidden;
        setAuthMode(isRegister ? "login" : "register");
    });

    DOM.registerForm?.addEventListener("submit", handleRegister);

    document.getElementById("requestTelegramCode")
        ?.addEventListener("click", startTelegramRegistration);

    document.getElementById("forgotPasswordForm")
        ?.addEventListener("submit", handlePasswordReset);

    document.getElementById("forgotRequestCode")
        ?.addEventListener("click", requestPasswordResetCode);

    document.getElementById("forgotPasswordButton")
        ?.addEventListener("click", () => {
            DOM.registerForm.hidden = true;
            DOM.loginForm.hidden = true;
            document.getElementById("forgotPasswordForm").hidden = false;

            document.querySelector(".auth-switch").hidden = true;
            DOM.authModalTitle.textContent = "Parolni tiklash";
            DOM.authModalDescription.textContent =
                "Telegram akkauntingizga yuborilgan kod orqali yangi parol o'rnating.";
        });

    document.getElementById("forgotBackButton")
        ?.addEventListener("click", () => {
            passwordResetToken = "";
            document.getElementById("forgotPasswordForm").reset();
            document.getElementById("forgotResetFields").hidden = true;
            document.getElementById("forgotCode").required = false;
            document.getElementById("forgotNewPassword").required = false;
            document.getElementById("forgotConfirmPassword").required = false;
            setAuthMode("login");
        });

    document.getElementById("registerAvatar")
        ?.addEventListener("change", event => {
            const file = event.target.files?.[0];
            normalizedRegisterAvatarFile = null;
            if (!file) return;

            if (!file.type.startsWith("image/")) {
                showNotification("Faqat rasm faylini tanlang.", "error");
                event.target.value = "";
                return;
            }

            if (file.size > 4 * 1024 * 1024) {
                showNotification("Rasm hajmi 4 MB dan oshmasin.", "error");
                event.target.value = "";
                return;
            }

            const preview = document.getElementById("registerAvatarPreview");
            const originalUrl = URL.createObjectURL(file);

            preview.onerror = async () => {
                preview.onerror = null;

                try {
                    const formData = new FormData();
                    formData.append("avatar", file);

                    const response = await fetch(
                        `${APP_CONFIG.apiBaseUrl}/api/avatar/preview`,
                        {
                            method: "POST",
                            credentials: "include",
                            body: formData
                        }
                    );

                    if (!response.ok) {
                        throw new Error("Rasmni qayta ishlash amalga oshmadi.");
                    }

                    const normalizedBlob = await response.blob();
                    normalizedRegisterAvatarFile = new File(
                        [normalizedBlob],
                        (file.name.replace(/\.[^.]+$/, "") || "avatar") + ".jpg",
                        { type: "image/jpeg", lastModified: Date.now() }
                    );
                    const normalizedUrl = URL.createObjectURL(normalizedBlob);

                    preview.onload = () => URL.revokeObjectURL(normalizedUrl);
                    preview.src = normalizedUrl;
                    URL.revokeObjectURL(originalUrl);
                } catch (error) {
                    console.error("Avatar preview fallback error:", error);
                    URL.revokeObjectURL(originalUrl);
                    showNotification(
                        "Rasmni ko'rsatib bo'lmadi. Boshqa rasm tanlang.",
                        "error"
                    );
                }
            };

            preview.onload = () => URL.revokeObjectURL(originalUrl);
            preview.src = originalUrl;
        });

    DOM.loginForm?.addEventListener("submit", handleLogin);

    [DOM.registerForm, DOM.loginForm, document.getElementById("forgotPasswordForm")].forEach(form => {
        form?.addEventListener("click", event => {
            const toggle = event.target.closest("[data-password-toggle]");
            if (!toggle) return;

            const input = document.getElementById(toggle.dataset.passwordToggle);
            if (!input) return;

            const visible = input.type === "password";
            input.type = visible ? "text" : "password";
            toggle.textContent = visible ? "🙈" : "👁";
            toggle.setAttribute(
                "aria-label",
                visible ? "Parolni yashirish" : "Parolni ko'rsatish"
            );
        });
    });

    DOM.logoutButton?.addEventListener("click", handleLogout);
}



/* =========================================================
   33. MAIN EVENTS
========================================================= */





// =====================================================
// FACE-TO-CHAT — LOCAL VIDEO GREETING
// =====================================================

let faceVideoStream = null;
let faceVideoRecorder = null;
let faceVideoChunks = [];
let faceVideoBlob = null;
let faceVideoUrl = null;
let faceVideoTimerInterval = null;
let faceVideoStartedAt = 0;
let faceVideoSession = 0;

function faceVideoSetStatus(message) {
    if (DOM.faceVideoStatus) {
        DOM.faceVideoStatus.textContent = message;
    }
}

function faceVideoStopTracks() {
    if (faceVideoStream) {
        faceVideoStream.getTracks().forEach(track => track.stop());
        faceVideoStream = null;
    }

    if (DOM.faceVideoLive) {
        DOM.faceVideoLive.srcObject = null;
    }
}

function faceVideoClearTimer() {
    if (faceVideoTimerInterval) {
        clearInterval(faceVideoTimerInterval);
        faceVideoTimerInterval = null;
    }
}

function faceVideoFormatTime(seconds) {
    const value = Math.max(0, Math.floor(seconds));
    return "00:" + String(value).padStart(2, "0");
}

function faceVideoUpdateTimer() {
    const elapsed = (Date.now() - faceVideoStartedAt) / 1000;

    if (DOM.faceVideoTimer) {
        DOM.faceVideoTimer.textContent =
            faceVideoFormatTime(Math.min(elapsed, 3)) + " / 00:03";
    }

    if (elapsed >= 3) {
        faceVideoFinishRecording(true);
    }
}

function faceVideoResetPreview() {
    if (faceVideoUrl) {
        URL.revokeObjectURL(faceVideoUrl);
        faceVideoUrl = null;
    }

    faceVideoBlob = null;
    faceVideoChunks = [];

    if (DOM.faceVideoPreview) {
        DOM.faceVideoPreview.pause();
        DOM.faceVideoPreview.removeAttribute("src");
        DOM.faceVideoPreview.load();
        DOM.faceVideoPreview.hidden = true;
    }

    if (DOM.faceVideoLive) {
        DOM.faceVideoLive.hidden = false;
    }

    if (DOM.faceVideoPlaceholder) {
        DOM.faceVideoPlaceholder.hidden = false;
    }

    if (DOM.faceVideoStartButton) {
        DOM.faceVideoStartButton.hidden = true;
        DOM.faceVideoStartButton.disabled = false;
    }

    if (DOM.faceVideoStopButton) {
        DOM.faceVideoStopButton.disabled = true;
    }

    if (DOM.faceVideoRetakeButton) {
        DOM.faceVideoRetakeButton.hidden = true;
    }

    if (DOM.faceVideoConfirmButton) {
        DOM.faceVideoConfirmButton.disabled = true;
    }

    if (DOM.faceVideoTimer) {
        DOM.faceVideoTimer.textContent = "00:00 / 00:05";
    }
}

function faceVideoOpenModal() {
    if (!state.selectedUserId) {
        showNotification("Avval suhbatdoshni tanlang.", "error");
        return;
    }

    faceVideoSession++;
    faceVideoClearTimer();
    faceVideoStopTracks();

    if (faceVideoRecorder && faceVideoRecorder.state !== "inactive") {
        try {
            faceVideoRecorder.stop();
        } catch (error) {}
    }

    faceVideoRecorder = null;
    faceVideoResetPreview();

    DOM.faceVideoModal.hidden = false;
    faceVideoSetStatus("Kamera ochilmoqda. Video avtomatik yoziladi...");
    faceVideoStartRecording();
}

function faceVideoCloseModal() {
    faceVideoSession++;
    faceVideoClearTimer();

    const recorder = faceVideoRecorder;
    faceVideoRecorder = null;

    if (recorder && recorder.state !== "inactive") {
        try {
            recorder.stop();
        } catch (error) {}
    }

    faceVideoStopTracks();
    faceVideoResetPreview();

    if (DOM.faceVideoModal) {
        DOM.faceVideoModal.hidden = true;
    }
}

async function faceVideoStartRecording() {
    if (!navigator.mediaDevices?.getUserMedia) {
        faceVideoSetStatus("Kamera ishlashi uchun HTTPS yoki localhost kerak.");
        return;
    }

    if (typeof MediaRecorder === "undefined") {
        faceVideoSetStatus("Bu brauzer video yozishni qo‘llab-quvvatlamaydi.");
        return;
    }

    const session = ++faceVideoSession;

    try {
        faceVideoSetStatus("Kamera ochilmoqda...");

        faceVideoStream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: {
                facingMode: "user",
                width: { ideal: 640 },
                height: { ideal: 640 },
                frameRate: { ideal: 24, max: 30 }
            }
        });

        if (session !== faceVideoSession) {
            faceVideoStopTracks();
            return;
        }

        DOM.faceVideoLive.srcObject = faceVideoStream;
        DOM.faceVideoLive.hidden = false;
        DOM.faceVideoPlaceholder.hidden = true;
        DOM.faceVideoPreview.hidden = true;

        await DOM.faceVideoLive.play();

        let mimeType = "";

        const mimeOptions = [
            "video/webm;codecs=vp8,opus",
            "video/webm;codecs=vp9,opus",
            "video/webm"
        ];

        for (const type of mimeOptions) {
            if (MediaRecorder.isTypeSupported(type)) {
                mimeType = type;
                break;
            }
        }

        faceVideoRecorder = mimeType
            ? new MediaRecorder(faceVideoStream, { mimeType })
            : new MediaRecorder(faceVideoStream);

        faceVideoChunks = [];
        faceVideoStartedAt = Date.now();

        const recorder = faceVideoRecorder;

        recorder.ondataavailable = event => {
            if (event.data && event.data.size > 0) {
                faceVideoChunks.push(event.data);
            }
        };

        recorder.onerror = () => {
            faceVideoSetStatus("Video yozishda xatolik yuz berdi.");
            faceVideoClearTimer();
            faceVideoStopTracks();

            if (DOM.faceVideoStartButton) {
                DOM.faceVideoStartButton.disabled = false;
            }

            if (DOM.faceVideoStopButton) {
                DOM.faceVideoStopButton.disabled = true;
            }
        };

        recorder.onstop = () => {
            if (session !== faceVideoSession) return;

            faceVideoClearTimer();
            faceVideoStopTracks();

            faceVideoBlob = new Blob(faceVideoChunks, {
                type: recorder.mimeType || "video/webm"
            });

            faceVideoRecorder = null;

            if (!faceVideoBlob.size) {
                faceVideoSetStatus("Video yozilmadi. Qayta urinib ko‘ring.");
                return;
            }

            faceVideoUrl = URL.createObjectURL(faceVideoBlob);

            DOM.faceVideoPreview.src = faceVideoUrl;
            DOM.faceVideoPreview.hidden = false;
            DOM.faceVideoLive.hidden = true;
            DOM.faceVideoPlaceholder.hidden = true;

            DOM.faceVideoStartButton.hidden = true;
            DOM.faceVideoStopButton.disabled = true;
            DOM.faceVideoRetakeButton.hidden = false;
            DOM.faceVideoConfirmButton.disabled = false;

            faceVideoSetStatus("Video tayyor. Ko‘rib chiqing yoki qayta yozing.");
        };

        recorder.start(250);

        DOM.faceVideoStartButton.disabled = true;
        DOM.faceVideoStopButton.disabled = false;

        faceVideoSetStatus("Video yozilmoqda... Maksimal 3 soniya.");

        faceVideoTimerInterval = setInterval(faceVideoUpdateTimer, 200);

    } catch (error) {
        faceVideoStopTracks();

        if (session === faceVideoSession) {
            faceVideoSetStatus(
                "Kameraga ruxsat berilmadi yoki kamera ochilmadi. Ruxsatlarni tekshiring."
            );

            DOM.faceVideoStartButton.disabled = false;
            DOM.faceVideoStopButton.disabled = true;
        }

        console.error("Face-to-Chat kamera xatosi:", error);
    }
}

function faceVideoFinishRecording(force = false) {
    if (!faceVideoRecorder || faceVideoRecorder.state === "inactive") {
        return;
    }

    const elapsed = (Date.now() - faceVideoStartedAt) / 1000;

    faceVideoClearTimer();

    if (DOM.faceVideoStopButton) {
        DOM.faceVideoStopButton.disabled = true;
    }

    faceVideoSetStatus("Video tayyorlanmoqda...");

    try {
        faceVideoRecorder.stop();
    } catch (error) {
        console.error("Video to‘xtatish xatosi:", error);
        faceVideoSetStatus("Videoni to‘xtatishda xatolik yuz berdi.");
    }
}

function faceVideoRetake() {
    faceVideoSession++;
    faceVideoClearTimer();

    const oldRecorder = faceVideoRecorder;
    faceVideoRecorder = null;

    if (oldRecorder && oldRecorder.state !== "inactive") {
        try {
            oldRecorder.stop();
        } catch (error) {}
    }

    faceVideoStopTracks();
    faceVideoResetPreview();

    faceVideoSetStatus("Qayta video yozilmoqda...");
    faceVideoStartRecording();
}

async function faceVideoConfirm() {
    if (!faceVideoBlob || !faceVideoBlob.size) {
        faceVideoSetStatus("Avval video yozing.");
        return;
    }

    if (!state.isAuthenticated || !state.currentUser) {
        faceVideoSetStatus("Avval hisobingizga kiring.");
        return;
    }

    if (faceVideoBlob.size > 15 * 1024 * 1024) {
        faceVideoSetStatus("Video hajmi 15 MB dan oshmasligi kerak.");
        return;
    }

    const targetUserId = String(state.selectedUserId || "");

    if (!targetUserId) {
        faceVideoSetStatus("Avval suhbatdoshni tanlang.");
        return;
    }

    const button = DOM.faceVideoConfirmButton;
    if (button?.disabled) return;

    if (button) button.disabled = true;

    try {
        faceVideoSetStatus("Suhbat ma'lumotlari tekshirilmoqda...");

        const conversation = await ensureServerConversation(targetUserId);

        if (!conversation?.serverId) {
            throw new Error("Server suhbat ID si topilmadi.");
        }

        const contentType = String(faceVideoBlob.type || "video/webm")
            .split(";")[0]
            .trim()
            .toLowerCase();

        if (!["video/webm", "video/mp4"].includes(contentType)) {
            throw new Error("Video formati qo'llab-quvvatlanmaydi.");
        }

        faceVideoSetStatus("Xavfsiz yuklash manzili olinmoqda...");

        const uploadInfo = await apiRequest(
            `/api/face-chat/${encodeURIComponent(conversation.serverId)}/video/upload-url`,
            {
                method: "POST",
                body: { contentType }
            }
        );

        if (!uploadInfo?.uploadUrl || !uploadInfo?.headers) {
            throw new Error("Server yuklash manzilini qaytarmadi.");
        }

        faceVideoSetStatus("Video maxfiy R2 omboriga yuklanmoqda...");

        const uploadResponse = await fetch(uploadInfo.uploadUrl, {
            method: "PUT",
            headers: uploadInfo.headers,
            body: faceVideoBlob
        });

        if (!uploadResponse.ok) {
            throw new Error("R2 yuklash xatosi: HTTP " + uploadResponse.status);
        }

        faceVideoSetStatus("Video serverda tekshirilmoqda...");

        await apiRequest(
            `/api/face-chat/${encodeURIComponent(conversation.serverId)}/video/confirm`,
            {
                method: "POST",
                body: {}
            }
        );

        faceVideoSetStatus("Video muvaffaqiyatli yuklandi va tasdiqlandi.");

        await refreshFaceChatPanel(targetUserId);
        faceVideoCloseModal();

        showNotification("Video Face-to-Chat uchun muvaffaqiyatli yuborildi.");

        console.log("Face-to-Chat video R2 ga yuklandi:", {
            conversationId: conversation.serverId,
            size: faceVideoBlob.size,
            type: contentType
        });

    } catch (error) {
        console.error("Face-to-Chat video yuklash xatosi:", error);

        faceVideoSetStatus(
            error.message || "Video yuborishda xatolik yuz berdi."
        );

        showNotification(error.message || "Videoni yuborib bo'lmadi.");

    } finally {
        if (button) button.disabled = false;
    }
}



const faceChatUnlockAnimations = new Map();

async function playFaceChatUnlockAnimation(userId, conversationId) {
    const key = String(conversationId);

    if (faceChatUnlockAnimations.has(key)) {
        return faceChatUnlockAnimations.get(key);
    }

    const conversation = getConversation(userId);

    if (
        !conversation ||
        String(conversation.serverId) !== key ||
        String(state.selectedUserId) !== String(userId)
    ) {
        return false;
    }

    const stage = DOM.faceChatStage;

    if (!stage || stage.hidden) {
        await refreshFaceChatPanel(userId);
        return false;
    }

    const animationPromise = (async () => {
        stage.classList.add("is-unlocking");

        await new Promise(resolve => window.setTimeout(resolve, 1700));

        stage.classList.remove("is-unlocking");

        await refreshFaceChatPanel(userId);

        showNotification(
            "Tabriklaymiz! Maroqli suhbat! ❤️",
            "success"
        );

        return true;
    })();

    faceChatUnlockAnimations.set(key, animationPromise);

    try {
        return await animationPromise;
    } finally {
        faceChatUnlockAnimations.delete(key);
    }
}


async function faceChatGiveConsent() {
    const userId = state.selectedUserId;

    if (!userId || !state.isAuthenticated) return;

    try {
        const conversation = await ensureServerConversation(userId);

        const result = await apiRequest(
            `/api/face-chat/${encodeURIComponent(conversation.serverId)}/consent`,
            { method: "POST", body: {} }
        );

        if (result.unlocked || result.status === "unlocked") {
            await playFaceChatUnlockAnimation(
                userId,
                conversation.serverId
            );
        } else {
            await refreshFaceChatPanel(userId);

            showNotification(
                "Roziligingiz yuborildi. Suhbatdoshingiz javobi kutilmoqda.",
                "success"
            );
        }
    } catch (error) {
        console.error("Face-to-Chat rozilik xatosi:", error);
        showNotification(
            error.message || "Rozilik yuborilmadi.",
            "error"
        );
    }
}


async function faceChatDecline() {
    const userId = state.selectedUserId;

    if (!userId || !state.isAuthenticated) return;

    const confirmed = window.confirm(
        "Tanishuv taklifini rad etmoqchimisiz? Yuklangan videolar o'chiriladi."
    );

    if (!confirmed) return;

    try {
        const conversation = await ensureServerConversation(userId);

        await apiRequest(
            `/api/face-chat/${encodeURIComponent(conversation.serverId)}/decline`,
            { method: "POST", body: {} }
        );

        await refreshFaceChatPanel(userId);

        showNotification(
            "Tanishuv taklifi rad etildi.",
            "success"
        );
    } catch (error) {
        console.error("Face-to-Chat rad etish xatosi:", error);
        showNotification(
            error.message || "Taklifni rad etib bo'lmadi.",
            "error"
        );
    }
}


async function faceChatRestart() {
    const userId = state.selectedUserId;
    if (!userId || !state.isAuthenticated) return;

    if (!window.confirm("Yangi Face-to-Chat taklifini yubormoqchimisiz? Taklif 24 soat amal qiladi.")) return;

    const button = DOM.faceChatRestartButton;
    if (button) button.disabled = true;

    try {
        const conversation = await ensureServerConversation(userId);
        await apiRequest(
            `/api/face-chat/${encodeURIComponent(conversation.serverId)}/restart`,
            { method: "POST", body: {} }
        );

        await refreshFaceChatPanel(userId);
        showNotification("Yangi Face-to-Chat taklifi yuborildi.", "success");
    } catch (error) {
        console.error("Face-to-Chat qayta taklif xatosi:", error);
        showNotification(error.message || "Yangi taklif yuborilmadi.", "error");
        if (button) button.disabled = false;
    }
}


function bindEvents() {
    // Authentication
    bindAuthEvents();

    // DOM tekshiruvi
    console.log("DOM elementlarini tekshirish boshlandi:");

    Object.entries(DOM).forEach(([key, element]) => {
        if (element === null) {
            console.error("TOPILMAGAN HTML ELEMENT:", key);
        }
    });

    // Tabs
    DOM.peopleTab?.addEventListener("click", () => {
        switchTab("people");
    });

   

    DOM.blockedTab?.addEventListener("click", () => {
        switchTab("blocked");
    });

    // Global search
    DOM.globalSearch?.addEventListener("input", handleSearch);

    DOM.clearSearch?.addEventListener("click", () => {
        DOM.globalSearch.value = "";
        handleSearch();
        DOM.globalSearch.focus();
    });

    // People list
    DOM.peopleList?.addEventListener("click", event => {
        const card = event.target.closest("[data-user-id]");
        if (card) openChat(card.dataset.userId);
    });

    DOM.peopleList?.addEventListener("keydown", event => {
        if (event.key !== "Enter" && event.key !== " ") return;

        const card = event.target.closest("[data-user-id]");
        if (!card) return;

        event.preventDefault();
        openChat(card.dataset.userId);
    });

    // Chat list
    DOM.chatList?.addEventListener("click", event => {
        const item = event.target.closest("[data-user-id]");
        if (item) openChat(item.dataset.userId);
    });

    DOM.chatList?.addEventListener("keydown", event => {
        if (event.key !== "Enter" && event.key !== " ") return;

        const item = event.target.closest("[data-user-id]");
        if (!item) return;

        event.preventDefault();
        openChat(item.dataset.userId);
    });

    // Blocked users
    DOM.blockedList?.addEventListener("click", event => {
        const button = event.target.closest("[data-unblock-user-id]");
        if (!button) return;

        unblockUser(button.dataset.unblockUserId);
    });

    // Message selection
    DOM.messagesList?.addEventListener("click", event => {
        const row = event.target.closest("[data-message-id]");
        if (!row) return;

        toggleMessageSelection(row.dataset.messageId);
    });

    DOM.cancelMessageSelectionButton?.addEventListener("click", () => {
        clearMessageSelection();
    });

    DOM.deleteSelectedMessagesButton?.addEventListener("click", () => {
        deleteSelectedMessages();
    });

    // Send message
  DOM.sendMessageButton?.addEventListener("click", () => {
    if (selectedImageFile) {
        sendMessage("", "image");
        return;
    }

    sendMessage(DOM.messageInput.value, "text");
});

    DOM.messageInput?.addEventListener("input", updateComposerState);

    DOM.messageInput?.addEventListener("keydown", event => {
        if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.isComposing
        ) {
            event.preventDefault();

            if (!DOM.sendMessageButton.disabled) {
                sendMessage(DOM.messageInput.value);
            }
        }
    });

    // Filters
    DOM.filterButton?.addEventListener("click", openFilterModal);
    DOM.closeFilterModal?.addEventListener("click", closeFilterModal);

    DOM.filterModal?.addEventListener("click", event => {
        if (event.target === DOM.filterModal) {
            closeFilterModal();
        }
    });

    DOM.filterForm?.addEventListener("submit", applyFilters);

    DOM.filterForm?.addEventListener("reset", () => {
        window.setTimeout(resetFilters, 0);
    });

    DOM.filterRegion?.addEventListener("change", updateDistrictOptions);
    DOM.editProfileRegion?.addEventListener("change", updateEditDistrictOptions);
    DOM.editProfileMaritalStatus?.addEventListener("change", updateChildrenCountVisibility);

    // Image upload
    DOM.attachImageButton?.addEventListener("click", () => {
        if (!state.selectedUserId) {
            showNotification("Avval suhbatdoshni tanlang.", "error");
            return;
        }

        DOM.imageUploadInput.click();
    });

    DOM.imageUploadInput?.addEventListener("change", handleImageUpload);

    // Emoji and voice
   // Emoji picker
DOM.emojiButton?.addEventListener("click", toggleEmojiPicker);

DOM.emojiCategories?.addEventListener("click", event => {
    const button = event.target.closest("[data-category]");
    if (!button) return;

    renderEmojiCategory(button.dataset.category);
});

DOM.emojiGrid?.addEventListener("click", event => {
    const button = event.target.closest("[data-emoji]");
    if (!button) return;

    insertSelectedEmoji(button.dataset.emoji);
});

// Emoji panelini tashqariga bosganda yopish
document.addEventListener("click", event => {
    if (
        !DOM.emojiPicker ||
        DOM.emojiPicker.hidden
    ) return;

    if (
        DOM.emojiPicker.contains(event.target) ||
        DOM.emojiButton?.contains(event.target)
    ) return;

    DOM.emojiPicker.hidden = true;
});
    // Face-to-Chat video greeting
    // LIVE VIDEO CALL — boshqaruv tugmalari
    DOM.faceVideoButton?.addEventListener("click", videoCallStart);
    DOM.videoCallAcceptButton?.addEventListener("click", videoCallAcceptIncoming);
    DOM.videoCallDeclineButton?.addEventListener("click", videoCallDeclineIncoming);
    DOM.videoCallEndButton?.addEventListener("click", () => videoCallEnd(true));

    DOM.videoCallCloseButton?.addEventListener("click", () => {
        if (videoCallPendingIncoming && !videoCallConversationId) {
            videoCallDeclineIncoming();
        } else {
            videoCallEnd(true);
        }
    });

    DOM.videoCallMicButton?.addEventListener("click", () => {
        if (!videoCallLocalStream) return;

        videoCallMicEnabled = !videoCallMicEnabled;

        videoCallLocalStream.getAudioTracks().forEach(track => {
            track.enabled = videoCallMicEnabled;
        });

        DOM.videoCallMicButton.innerHTML = videoCallMicEnabled
            ? '<i class="fa-solid fa-microphone"></i> Mikrofon'
            : '<i class="fa-solid fa-microphone-slash"></i> Ovoz o‘chiq';
    });

    DOM.videoCallCameraButton?.addEventListener("click", () => {
        if (!videoCallLocalStream) return;

        videoCallCameraEnabled = !videoCallCameraEnabled;

        videoCallLocalStream.getVideoTracks().forEach(track => {
            track.enabled = videoCallCameraEnabled;
        });

        DOM.videoCallCameraButton.innerHTML = videoCallCameraEnabled
            ? '<i class="fa-solid fa-video"></i> Kamera'
            : '<i class="fa-solid fa-video-slash"></i> Kamera o‘chiq';
    });

    DOM.videoCallModal?.addEventListener("click", event => {
        if (event.target !== DOM.videoCallModal) return;

        if (videoCallPendingIncoming && !videoCallConversationId) {
            videoCallDeclineIncoming();
        } else {
            videoCallEnd(true);
        }
    });

    // Face-to-Chat video greeting — avvalgidek qoladi

    DOM.faceChatRecordButton?.addEventListener("click", faceVideoOpenModal);
    DOM.faceVideoCloseButton?.addEventListener("click", faceVideoCloseModal);
    DOM.faceVideoStartButton?.addEventListener("click", faceVideoStartRecording);
    DOM.faceVideoStopButton?.addEventListener("click", () => faceVideoFinishRecording(false));
    DOM.faceVideoRetakeButton?.addEventListener("click", faceVideoRetake);
    DOM.faceVideoConfirmButton?.addEventListener("click", faceVideoConfirm);
    DOM.faceChatConsentButton?.addEventListener("click", faceChatGiveConsent);
    DOM.faceChatDeclineButton?.addEventListener("click", faceChatDecline);
    DOM.faceChatRestartButton?.addEventListener("click", faceChatRestart);

    DOM.faceChatMyPlayButton?.addEventListener("click", async () => {
        try {
            DOM.faceChatMyVideo.muted = false;
            DOM.faceChatMyVideo.volume = 1;
            await DOM.faceChatMyVideo.play();
        } catch (error) {
            console.error("O'z videosini ijro etish xatosi:", error);
            showNotification("Videoni ijro etib bo'lmadi.", "error");
        }
    });

    DOM.faceChatTheirPlayButton?.addEventListener("click", async () => {
        try {
            DOM.faceChatTheirVideo.muted = false;
            DOM.faceChatTheirVideo.volume = 1;
            await DOM.faceChatTheirVideo.play();
        } catch (error) {
            console.error("Suhbatdosh videosini ijro etish xatosi:", error);
            showNotification("Videoni ijro etib bo'lmadi.", "error");
        }
    });

    DOM.faceVideoModal?.addEventListener("click", event => {
        if (event.target === DOM.faceVideoModal) {
            faceVideoCloseModal();
        }
    });

    // Profile
    // Mobil telefonda suhbatdosh profilini ochish
DOM.openProfilePanelButton?.addEventListener("click", () => {
    if (!state.selectedUserId) return;

    DOM.profilePanel?.classList.add("mobile-profile-open");
});
    DOM.profileMessageButton?.addEventListener("click", () => {
        const user = getSelectedUser();

        if (user) {
            closeMobileProfile();
            openChat(user.id);
        }
    });

    DOM.closeProfilePanel?.addEventListener("click", closeMobileProfile);
    DOM.reportUserButton?.addEventListener("click", reportSelectedUser);
    DOM.blockUserButton?.addEventListener("click", blockSelectedUser);

    DOM.profileMoreButton?.addEventListener("click", () => {
        openProfile(state.selectedUserId);
    });

    // Message search
    DOM.searchMessagesButton?.addEventListener("click", () => {
        DOM.messageSearchBar.hidden = !DOM.messageSearchBar.hidden;

        if (!DOM.messageSearchBar.hidden) {
            DOM.messageSearchInput.focus();
        } else {
            DOM.messageSearchInput.value = "";
            renderMessages();
        }
    });

    DOM.closeMessageSearch?.addEventListener("click", () => {
        DOM.messageSearchBar.hidden = true;
        DOM.messageSearchInput.value = "";
        renderMessages();
    });

    DOM.messageSearchInput?.addEventListener("input", searchMessages);

    // Mobile back
    DOM.mobileBackButton?.addEventListener("click", closeMobileChat);

  

    // My profile
    DOM.myProfileButton?.addEventListener("click", () => {
        if (state.currentUser) {
            openMyProfileEditor();
        } else {
            openAuthModal("login");
        }
    });

    // Close profile editor
    DOM.closeEditProfileModal?.addEventListener("click", closeMyProfileEditor);

    DOM.editProfileModal?.addEventListener("click", event => {
        if (event.target === DOM.editProfileModal) {
            closeMyProfileEditor();
        }
    });

    // Save profile
    DOM.editProfileForm?.addEventListener("submit", saveMyProfile);

    // Settings
    DOM.settingsButton?.addEventListener("click", () => {
        showNotification("Sozlamalar bo'limi keyingi bosqichda yaratiladi.");
    });

    // Privacy
    DOM.privacyButton?.addEventListener("click", () => {
        showNotification("Maxfiylik sozlamalari keyingi bosqichda yaratiladi.");
    });

    // Chat actions
    DOM.chatMoreButton?.addEventListener("click", () => {
        openProfile(state.selectedUserId);
    });

    DOM.callButton?.addEventListener("click", () => {
        showNotification("Qo'ng'iroq funksiyasi keyingi bosqichda qo'shiladi.");
    });

    // Escape
    document.addEventListener("keydown", event => {
        if (event.key !== "Escape") return;

        closeAuthModal();
        closeFilterModal();
        closeMobileProfile();
        closeMobileChat();
        closeMyProfileEditor();
    });
}


function updateChildrenCountVisibility() {
    const isDivorced = DOM.editProfileMaritalStatus.value === "divorced";

    DOM.editProfileChildrenCountGroup.hidden = !isDivorced;
    DOM.editProfileChildrenCount.required = isDivorced;

    if (!isDivorced) {
        DOM.editProfileChildrenCount.value = "";
    }
}


async function openMyProfileEditor() {
    try {
        const result = await apiRequest("/api/profile");

        const user = normalizeUserResponse(result);
state.currentUser = user;
updateAuthInterface();

        if (!user || !user.id) {
            showNotification("Profil ma'lumotlarini olishda xatolik.", "error");
            return;
        }

        // Formani joriy ma'lumotlar bilan to'ldirish
        DOM.editProfileName.value = user.name || "";
        DOM.editProfileAge.value = user.age || "";
        DOM.editProfileGender.value = user.gender || "male";
        DOM.editProfileRegion.value = user.region || "";
        populateDistrictSelect(
            DOM.editProfileDistrict,
            DOM.editProfileRegion.value,
            {
                selectedValue: user.district || "",
                placeholder: "Tumanni tanlang"
            }
        );

        DOM.editProfileMaritalStatus.value = user.maritalStatus || "";
        DOM.editProfileChildrenCount.value = user.childrenCount || "";
        updateChildrenCountVisibility();

        DOM.editProfileBio.value = user.bio || "";

        DOM.editProfileInterests.value = Array.isArray(user.interests)
            ? user.interests.join(", ")
            : "";

        DOM.editProfileLanguages.value = Array.isArray(user.languages)
            ? user.languages.join(", ")
            : "";

        DOM.editProfileIntention.value = user.intention || "communication";

        // Eski tanlangan avatar faylini tozalash
        DOM.editProfileAvatar.value = "";
        DOM.editProfileAvatar.required = !user.hasAvatar;

        DOM.editProfileModal.hidden = false;

    } catch (error) {
        console.error("Profilni ochishda xatolik:", error);

        showNotification(
            error.message || "Profilni yuklab bo'lmadi.",
            "error"
        );
    }
}


function closeMyProfileEditor() {
    if (!DOM.editProfileModal) return;

    if (state.requireProfileCompletion) {
        showNotification("Avval profilingizni to'liq to'ldiring.", "error");
        return;
    }

    DOM.editProfileModal.hidden = true;
}


async function saveMyProfile(event) {
    event.preventDefault();

    const button = DOM.saveProfileButton;

    if (button.disabled) return;

    const formData = new FormData();

    formData.append("name", DOM.editProfileName.value.trim());
    formData.append("age", DOM.editProfileAge.value);
    formData.append("gender", DOM.editProfileGender.value);
    formData.append("region", DOM.editProfileRegion.value);
    formData.append("district", DOM.editProfileDistrict.value.trim());
    formData.append("maritalStatus", DOM.editProfileMaritalStatus.value);
    formData.append("childrenCount", DOM.editProfileChildrenCount.value);
    formData.append("bio", DOM.editProfileBio.value.trim());

    const interests = DOM.editProfileInterests.value
        .split(",")
        .map(item => item.trim())
        .filter(Boolean);

    const languages = DOM.editProfileLanguages.value
        .split(",")
        .map(item => item.trim())
        .filter(Boolean);

    formData.append("interests", JSON.stringify(interests));
    formData.append("languages", JSON.stringify(languages));
    formData.append("intention", DOM.editProfileIntention.value);

    const avatarFile = DOM.editProfileAvatar.files[0];

    if (avatarFile) {
        formData.append("avatar", avatarFile);
    }

    try {
        button.disabled = true;
        button.textContent = "Saqlanmoqda...";

        const result = await apiRequest("/api/profile", {
            method: "PUT",
            body: formData
        });

        if (!result.user) {
            throw new Error("Server yangilangan profilni qaytarmadi.");
        }

        // Joriy foydalanuvchi ma'lumotlarini yangilash
        state.currentUser = normalizeUserResponse(result.user);

        // Majburiy profil to'liq to'ldirilganini tekshirish
        if (
            state.requireProfileCompletion &&
            !isProfileComplete(state.currentUser)
        ) {
            throw new Error("Profilni to'liq to'ldiring.");
        }

        // Sidebar'dagi ism va avatarni yangilash
        updateAuthInterface();

        const pendingChatUserId = state.pendingChatUserId;

        state.requireProfileCompletion = false;
        state.pendingChatUserId = null;

        closeMyProfileEditor();

        showNotification(
            result.message || "Profil muvaffaqiyatli yangilandi."
        );

        // Profil to'ldirilgach, tanlangan suhbatni ochish
        if (pendingChatUserId) {
            openChat(pendingChatUserId);
        }

    } catch (error) {
        console.error("Profilni saqlashda xatolik:", error);

        showNotification(
            error.message || "Profilni saqlashda xatolik yuz berdi.",
            "error"
        );

    } finally {
        button.disabled = false;
        button.textContent = "Saqlash";
    }
}



/* =========================================================
   34. INITIALIZATION
========================================================= */

async function initializeApp() {
    cacheDOM();

    loadState();

    bindEvents();

    updateDistrictOptions();
    updateComposerState();

    switchTab("people");

    // Avval demo interfeysni ko'rsatamiz.
    updateAuthInterface();

    renderPeople();
    renderOnlineUsers();
    renderChats();

    // Keyin backend sessiyasini tekshiramiz.
    // Backend sessiyasini tekshiramiz.
await restoreSession();
if (!state.isAuthenticated) {
    restorePendingRegistrationState();
}
if (state.isAuthenticated) {
    initializeSocketConnection();
}
    initializePushNotifications();

await loadUsersFromServer();

// Interfeysni yangilaymiz.
updateAuthInterface();

renderPeople();
renderOnlineUsers();
renderChats();

console.log("Muloq frontend ishga tushdi.");
}


document.addEventListener("DOMContentLoaded", initializeApp);
