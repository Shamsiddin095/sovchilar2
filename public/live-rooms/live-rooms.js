(() => {
    "use strict";

    const API_BASE =
        window.location.protocol === "capacitor:" ||
        (window.location.protocol === "https:" &&
         window.location.hostname === "localhost")
            ? "https://chatme-bice.vercel.app"
            : window.location.hostname === "127.0.0.1" ||
              window.location.hostname === "localhost"
                ? "http://127.0.0.1:5000"
                : window.location.origin;

    const API = `${API_BASE}/api/live-rooms`;
    const state = {
        loaded: false,
        currentRoomId: null,
        currentUserId: null,
        isParticipant: false,
        subscribedRoomId: null,
        pendingRoomId: null,
        roomSocket: null,
        roomSocketHandlersBound: false,
        roomRefreshInProgress: false,
        ownedRoomIds: new Set(),
        toastTimer: null,
        liveKitRoom: null,
        liveKitRoomId: null,
        liveKitAudioElements: new Map()
    };

    const root = document.getElementById("liveRoomsView");
    const mount = document.getElementById("liveRoomsMount");
    const nav = document.getElementById("liveRoomsNav");

    if (!root || !mount || !nav) {
        console.error("[LIVE ROOMS UI] Mount element topilmadi.");
        return;
    }

    const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);

    async function api(path = "", options = {}) {
        const response = await fetch(`${API}${path}`, {
            credentials: "include",
            ...options,
            headers: {
                ...(options.body ? { "Content-Type": "application/json" } : {}),
                ...(options.headers || {})
            }
        });

        let data;
        try { data = await response.json(); }
        catch { throw new Error(`Server javobi noto'g'ri (${response.status}).`); }

        if (!response.ok || data.success === false) {
            throw new Error(data.message || `So'rov bajarilmadi (${response.status}).`);
        }
        return data;
    }

    function toast(message, isError = false) {
        const element = document.getElementById("lrToast");
        if (!element) return;
        element.textContent = message;
        element.classList.toggle("error", isError);
        element.classList.add("show");
        clearTimeout(state.toastTimer);
        state.toastTimer = setTimeout(() => element.classList.remove("show"), 3200);
    }

    function roomId(room) {
        return String(room?._id || room?.id || "");
    }

    function userName(user) {
        if (!user) return "Foydalanuvchi";
        if (typeof user === "string") return "Foydalanuvchi";
        return user.name || user.username || "Foydalanuvchi";
    }

    function isOwner(room, participants = []) {
        const ownerId = String(room?.ownerId?._id || room?.ownerId || "");
        return state.ownedRoomIds.has(roomId(room)) ||
            (ownerId && state.currentUserId && ownerId === state.currentUserId) ||
            participants.some(p =>
                p.role === "owner" &&
                String(p.userId?._id || p.userId || "") === state.currentUserId
            );
    }

    async function loadCurrentUser() {
        try {
            const result = await fetch(`${API_BASE}/api/profile`, { credentials: "include" });
            if (!result.ok) return;
            const data = await result.json();
            const user = data.user || data.profile || data;
            state.currentUserId = String(user?._id || user?.id || "");
        } catch (error) {
            console.warn("[LIVE ROOMS UI] Profil ID olinmadi:", error.message);
        }
    }

    async function openPage() {
        root.hidden = false;
        document.body.classList.add("live-rooms-open");

        if (window.innerWidth <= 650) {
            document.querySelector(".app-container")
                ?.classList.add("mobile-chat-open");
        }

        if (!state.loaded) {
            try {
                const response = await fetch("./live-rooms/live-rooms.html");
                if (!response.ok) throw new Error("Live Rooms HTML yuklanmadi.");
                mount.innerHTML = await response.text();
                state.loaded = true;
                bindPageEvents();
                await loadCurrentUser();
            } catch (error) {
                mount.innerHTML = `<div class="lr-page"><p>${escapeHTML(error.message)}</p><button id="lrRetry">Qayta urinish</button></div>`;
                document.getElementById("lrRetry")?.addEventListener("click", () => {
                    state.loaded = false;
                    openPage();
                });
                return;
            }
        }
        await loadRooms();
    }

    function closePage() {
        root.hidden = true;
        document.body.classList.remove("live-rooms-open");

        if (window.innerWidth <= 650) {
            document.querySelector(".app-container")
                ?.classList.remove("mobile-chat-open");
        }
    }

    function bindPageEvents() {
        mount.addEventListener("click", async event => {
            const button = event.target.closest("[data-action]");
            if (!button) return;
            const action = button.dataset.action;

            try {
                if (action === "close") closePage();
                if (action === "show-create") {
                    document.getElementById("lrCreatePanel").hidden = false;
                    document.getElementById("lrCreatePanel").scrollIntoView({ behavior: "smooth", block: "start" });
                }
                if (action === "hide-create") document.getElementById("lrCreatePanel").hidden = true;
                if (action === "refresh") { if (state.currentRoomId) await openRoom(state.currentRoomId); else await loadRooms(); }
                if (action === "back") {
                    unsubscribeRoomSocket();
                    await cleanupLiveKit();
                    state.currentRoomId = null;
                    state.isParticipant = false;
                    document.getElementById("lrDetailSection").hidden = true;
                    document.getElementById("lrListSection").hidden = false;
                    await loadRooms();
                }
                if (action === "open-room") await openRoom(button.dataset.id);
                if (action === "join-room") await joinRoom(button.dataset.id, button.dataset.role || "speaker");
                if (action === "approve") await handleRequest(button.dataset.room, button.dataset.request, "approve");
                if (action === "reject") await handleRequest(button.dataset.room, button.dataset.request, "reject");
                if (action === "leave") await leaveRoom();
                if (action === "end") await endRoom();
                if (action === "kick") await kickUser(button.dataset.user);
            } catch (error) {
                toast(error.message, true);
            }
        });

        mount.addEventListener("submit", async event => {
            if (event.target.id !== "lrCreateForm") return;
            event.preventDefault();
            const form = event.target;
            const submit = document.getElementById("lrCreateSubmit");
            const values = new FormData(form);
            const payload = {
                title: String(values.get("title") || "").trim(),
                description: String(values.get("description") || "").trim(),
                maxVideoParticipants: Number(values.get("maxVideoParticipants")),
                maxViewers: Number(values.get("maxViewers")),
                isPrivate: values.get("isPrivate") === "on"
            };

            submit.disabled = true;
            submit.textContent = "Yaratilmoqda...";
            try {
                const result = await api("", { method: "POST", body: JSON.stringify(payload) });
                const id = roomId(result.room);
                if (!id) throw new Error("Server xona ID sini qaytarmadi.");
                state.ownedRoomIds.add(id);
                form.reset();
                document.getElementById("lrCreatePanel").hidden = true;
                toast("Xona muvaffaqiyatli yaratildi!");
                await openRoom(id);
            } catch (error) {
                toast(error.message, true);
            } finally {
                submit.disabled = false;
                submit.textContent = "Xona yaratish";
            }
        });
    }

    async function loadRooms() {
        const list = document.getElementById("lrRoomsList");
        if (!list) return;
        list.innerHTML = '<div class="lr-loading"><i class="fa-solid fa-spinner fa-spin"></i> Yuklanmoqda...</div>';

        try {
            const result = await api("?page=1&limit=30");
            const rooms = result.rooms || [];
            if (!rooms.length) {
                list.innerHTML = '<div class="lr-empty"><i class="fa-solid fa-tower-broadcast"></i><strong>Hozircha faol xona yo‘q</strong><p>Birinchi bo‘lib xona yarating!</p></div>';
                return;
            }

            list.innerHTML = rooms.map(room => {
                const id = roomId(room);
                const owner = room.ownerId?.name || room.ownerId?.username || "Xona egasi";
                const mode = room.isPrivate ? "🔒 Qulflangan xona" : "🔓 Ochiq xona";
                return `
                    <article class="lr-room-card">
                        <div class="lr-room-top">
                            <div class="lr-room-avatar"><i class="fa-solid fa-users"></i></div>
                            <div><h3>${escapeHTML(room.title)}</h3><p class="lr-room-owner">${escapeHTML(owner)}</p></div>
                        </div>
                        <p class="lr-room-description">${escapeHTML(room.description || "Jonli suhbat xonasi")}</p>
                        <div class="lr-room-meta">
                            <span class="lr-chip live"><i class="fa-solid fa-circle"></i> Faol</span>
                            <span class="lr-chip"><i class="fa-solid fa-video"></i> ${Number(room.maxVideoParticipants || 6)} video joy</span>
                            <span class="lr-chip">${escapeHTML(mode)}</span>
                        </div>
                        <div class="lr-room-actions">
                            <button class="lr-primary-btn" data-action="open-room" data-id="${escapeHTML(id)}">Xonani ochish</button>
                        </div>
                    </article>`;
            }).join("");
        } catch (error) {
            list.innerHTML = `<div class="lr-empty"><i class="fa-solid fa-triangle-exclamation"></i><strong>${escapeHTML(error.message)}</strong><p>Login holatini va serverni tekshiring.</p><button class="lr-secondary-btn" data-action="refresh">Qayta urinish</button></div>`;
        }
    }

    function findVideoElement(identity) {
        return [...document.querySelectorAll("[data-livekit-video]")]
            .find(element => element.dataset.livekitVideo === String(identity));
    }

    function attachLiveKitTrack(track, participant, isLocal = false) {
        if (!track || !participant) return;

        if (track.kind === "video") {
            const video = findVideoElement(participant.identity);
            if (!video) return;

            track.attach(video);
            video.autoplay = true;
            video.playsInline = true;
            video.muted = isLocal;
            video.play().catch(() => {});
            video.closest(".lr-seat")?.classList.add("has-video");
            return;
        }

        if (track.kind === "audio") {
            const key = String(track.sid || track.mediaStreamTrack?.id || participant.identity);
            if (state.liveKitAudioElements.has(key)) return;

            const audio = track.attach();
            audio.autoplay = true;
            audio.playsInline = true;
            audio.dataset.livekitAudio = key;
            document.body.appendChild(audio);
            state.liveKitAudioElements.set(key, audio);
            audio.play().catch(() => {
                console.warn("[LIVE ROOMS] Audio autoplay brauzer tomonidan cheklangan.");
            });
        }
    }

    function syncLiveKitTracks() {
        const room = state.liveKitRoom;
        if (!room) return;

        const local = room.localParticipant;
        for (const publication of local.trackPublications.values()) {
            if (publication.track) {
                attachLiveKitTrack(publication.track, local, true);
            }
        }

        for (const participant of room.remoteParticipants.values()) {
            for (const publication of participant.trackPublications.values()) {
                if (publication.track) {
                    attachLiveKitTrack(publication.track, participant, false);
                }
            }
        }
    }

    async function cleanupLiveKit() {
        const room = state.liveKitRoom;
        state.liveKitRoom = null;
        state.liveKitRoomId = null;

        for (const audio of state.liveKitAudioElements.values()) {
            audio.remove();
        }
        state.liveKitAudioElements.clear();

        if (room) {
            try {
                await room.disconnect();
            } catch (error) {
                console.warn("[LIVE ROOMS] LiveKit uzilishida xato:", error);
            }
        }

        document.querySelectorAll(".lr-seat video").forEach(video => {
            video.srcObject = null;
        });
        document.querySelectorAll(".lr-seat.has-video").forEach(seat => {
            seat.classList.remove("has-video");
        });
    }

    async function connectLiveKit(id, result) {
        if (!result.isParticipant || result.canViewLive === false) {
            await cleanupLiveKit();
            return;
        }

        if (state.liveKitRoom && state.liveKitRoomId === String(id)) {
            syncLiveKitTracks();
            return;
        }

        await cleanupLiveKit();

        const sdk = window.ChatMeLiveKit;
        if (!sdk?.Room || !sdk.RoomEvent) {
            throw new Error("LiveKit kutubxonasi yuklanmagan. Sahifani yangilang.");
        }

        const tokenData = await api(`/${encodeURIComponent(id)}/token`, {
            method: "POST"
        });

        if (!tokenData.serverUrl || !tokenData.token) {
            throw new Error("LiveKit server manzili yoki token olinmadi.");
        }

        const liveRoom = new sdk.Room({
            adaptiveStream: true,
            dynacast: true
        });

        state.liveKitRoom = liveRoom;
        state.liveKitRoomId = String(id);

        liveRoom.on(sdk.RoomEvent.TrackSubscribed, (track, publication, participant) => {
            attachLiveKitTrack(track, participant, false);
        });

        liveRoom.on(sdk.RoomEvent.TrackUnsubscribed, (track) => {
            track.detach();
            const key = String(track.sid || track.mediaStreamTrack?.id || "");
            const audio = state.liveKitAudioElements.get(key);
            if (audio) {
                audio.remove();
                state.liveKitAudioElements.delete(key);
            }
        });

        liveRoom.on(sdk.RoomEvent.LocalTrackPublished, (publication) => {
            if (publication.track) {
                attachLiveKitTrack(publication.track, liveRoom.localParticipant, true);
            }
        });

        try {
            await liveRoom.connect(tokenData.serverUrl, tokenData.token);

            if (tokenData.canPublish) {
                await liveRoom.localParticipant.setCameraEnabled(true);
                await liveRoom.localParticipant.setMicrophoneEnabled(true);
            }

            syncLiveKitTracks();

            toast(
                tokenData.canPublish
                    ? "LiveKit ulandi. Kamera va mikrofon ishga tushdi."
                    : "Jonli xonaga tomoshabin sifatida ulandingiz."
            );
        } catch (error) {
            await cleanupLiveKit();
            throw new Error(
                error.name === "NotAllowedError"
                    ? "Kamera yoki mikrofonga ruxsat berilmadi. Brauzer sozlamalaridan ruxsat bering."
                    : `LiveKit ulanish xatosi: ${error.message}`
            );
        }
    }

    function unsubscribeRoomSocket(roomId = state.subscribedRoomId) {
        const socket = window.getMuloqSocket?.();

        if (socket && roomId) {
            socket.emit("live-room:unsubscribe", { roomId: String(roomId) });
        }

        if (!roomId || state.subscribedRoomId === String(roomId)) {
            state.subscribedRoomId = null;
        }

        if (!roomId || state.pendingRoomId === String(roomId)) {
            state.pendingRoomId = null;
        }
    }

    function subscribeRoomSocket(roomId) {
        const socket = ensureRoomSocketListeners();

        if (!socket || !socket.connected || !roomId || !state.isParticipant) {
            return;
        }

        const id = String(roomId);

        if (
            state.subscribedRoomId === id ||
            state.pendingRoomId === id
        ) {
            return;
        }

        if (state.subscribedRoomId) {
            unsubscribeRoomSocket(state.subscribedRoomId);
        }

        if (state.pendingRoomId && state.pendingRoomId !== id) {
            unsubscribeRoomSocket(state.pendingRoomId);
        }

        state.pendingRoomId = id;
        console.log("[LIVE ROOMS] Xonaga obuna so'ralmoqda:", id);

        socket.emit("live-room:subscribe", { roomId: id });
    }

    function leaveRoomScreen(message) {
        const roomId = state.currentRoomId;

        unsubscribeRoomSocket(roomId);

        state.currentRoomId = null;
        state.isParticipant = false;

        cleanupLiveKit().catch(error => {
            console.warn("[LIVE ROOMS] Cleanup:", error);
        });

        const detail = document.getElementById("lrDetailSection");
        const list = document.getElementById("lrListSection");

        if (detail) detail.hidden = true;
        if (list) list.hidden = false;

        if (message) toast(message);

        loadRooms().catch(error => toast(error.message, true));
    }

    async function refreshRoomFromSocket(roomId, payload = {}) {
        if (String(state.currentRoomId || "") !== String(roomId)) return;
        if (state.roomRefreshInProgress) return;

        if (
            payload.userId &&
            String(payload.userId) === String(state.currentUserId)
        ) {
            leaveRoomScreen("Siz xona admini tomonidan chiqarildingiz.");
            return;
        }

        state.roomRefreshInProgress = true;

        try {
            const result = await api("/" + encodeURIComponent(roomId));

            if (String(state.currentRoomId || "") !== String(roomId)) return;

            state.isParticipant = Boolean(result.isParticipant);

            if (!state.isParticipant) {
                leaveRoomScreen("Siz endi ushbu xona qatnashchisi emassiz.");
                return;
            }

            renderRoom(result);
            subscribeRoomSocket(roomId);

            if (state.liveKitRoom && state.liveKitRoomId === String(roomId)) {
                syncLiveKitTracks();
            } else {
                await connectLiveKit(roomId, result);
            }
        } catch (error) {
            console.warn("[LIVE ROOMS] Realtime yangilash xatosi:", error);
        } finally {
            state.roomRefreshInProgress = false;
        }
    }

    let roomSocketReadyListenerBound = false;

    function ensureRoomSocketListeners() {
        const socket = window.getMuloqSocket?.();

        if (!socket) {
            if (!roomSocketReadyListenerBound) {
                roomSocketReadyListenerBound = true;

                window.addEventListener("muloq-socket-ready", () => {
                    roomSocketReadyListenerBound = false;

                    const readySocket = ensureRoomSocketListeners();

                    if (
                        readySocket?.connected &&
                        state.currentRoomId &&
                        state.isParticipant
                    ) {
                        subscribeRoomSocket(state.currentRoomId);
                    }
                }, { once: true });
            }

            return null;
        }

        if (state.roomSocket !== socket) {
            state.roomSocket = socket;
            state.roomSocketHandlersBound = false;
        }

        if (!state.roomSocketHandlersBound) {
            console.log("[LIVE ROOMS] Socket listenerlar ulanmoqda:", {
                socketId: socket.id,
                connected: socket.connected,
                currentRoomId: state.currentRoomId,
                currentUserId: state.currentUserId
            });

            if (typeof socket.onAny === "function") {
                socket.onAny((eventName, ...args) => {
                    console.log("[SOCKET EVENT RECEIVED]", eventName, args);
                });
            }

            socket.on("connect", () => {
                state.subscribedRoomId = null;
                state.pendingRoomId = null;

                if (state.currentRoomId && state.isParticipant) {
                    subscribeRoomSocket(state.currentRoomId);
                }
            });

            socket.on("disconnect", () => {
                state.subscribedRoomId = null;
                state.pendingRoomId = null;
            });

            socket.on("live-room:subscribed", payload => {
                const id = String(payload?.roomId || "");

                if (id && id === state.pendingRoomId) {
                    state.pendingRoomId = null;

                    if (
                        id === String(state.currentRoomId) &&
                        state.isParticipant
                    ) {
                        state.subscribedRoomId = id;
                        console.log("[LIVE ROOMS] Xona obunasi tasdiqlandi:", id);
                    } else {
                        socket.emit("live-room:unsubscribe", { roomId: id });
                    }
                }
            });

            socket.on("live-room:error", payload => {
                state.pendingRoomId = null;
                console.error("[LIVE ROOMS] Socket xatosi:", payload?.message || payload);
            });

            socket.on("live-room:participants-updated", payload => {
                if (payload?.roomId) {
                    refreshRoomFromSocket(payload.roomId, payload);
                }
            });

            socket.on("live-room:participant-removed", payload => {
                if (
                    payload?.roomId &&
                    String(payload.userId) === String(state.currentUserId) &&
                    String(payload.roomId) === String(state.currentRoomId)
                ) {
                    leaveRoomScreen("Siz xona admini tomonidan chiqarildingiz.");
                }
            });

            socket.on("live-room:ended", payload => {
                console.log("[LIVE ROOM END RECEIVED]", {
                    payload,
                    currentRoomId: state.currentRoomId,
                    currentUserId: state.currentUserId,
                    socketConnected: socket.connected
                });

                if (
                    payload?.roomId &&
                    String(payload.roomId) === String(state.currentRoomId)
                ) {
                    leaveRoomScreen("Xona admin tomonidan tugatildi.");
                }
            });

            state.roomSocketHandlersBound = true;
        }

        return socket;
    }

    async function openRoom(id) {
        const previousRoomId = state.currentRoomId;

        if (previousRoomId && String(previousRoomId) !== String(id)) {
            unsubscribeRoomSocket(previousRoomId);
        }

        const result = await api(`/${encodeURIComponent(id)}`);

        state.currentRoomId = String(id);
        state.isParticipant = Boolean(result.isParticipant);

        ensureRoomSocketListeners();

        document.getElementById("lrListSection").hidden = true;
        document.getElementById("lrCreatePanel").hidden = true;
        document.getElementById("lrDetailSection").hidden = false;

        renderRoom(result);

        document.getElementById("lrDetailSection")
            .scrollIntoView({ behavior: "smooth" });

        if (state.isParticipant) {
            subscribeRoomSocket(id);
        } else {
            unsubscribeRoomSocket(id);
        }

        await connectLiveKit(id, result);
    }

    function renderRoom(result) {
        const room = result.room;
        const participants = result.participants || [];
        const requests = result.requests || [];
        const myRequest = result.myRequest;
        const isParticipant = Boolean(result.isParticipant);
        const canViewLive = result.canViewLive !== false;
        const owner = isOwner(room, participants);
        const id = roomId(room);

        const activeSpeakers = participants.filter(
            p => p.isVideoParticipant || ["owner", "speaker", "moderator"].includes(p.role)
        );
        const viewers = participants.filter(p => p.role === "viewer");
        const maxVideoParticipants = Math.min(
            6,
            Math.max(2, Number(room.maxVideoParticipants) || 6)
        );

        const seats = Array.from({ length: maxVideoParticipants }, (_, index) => {
            const member = activeSpeakers.find(p => Number(p.seatNumber) === index);
            const uid = member
                ? String(member.userId?._id || member.userId || "")
                : "";
            return `<div class="lr-seat ${member ? "occupied" : ""}">
                ${member ? `<video class="lr-seat-video" data-livekit-video="${escapeHTML(uid)}" autoplay playsinline></video>` : ""}
                <div class="lr-seat-label">
                    <i class="fa-solid ${member ? "fa-user" : "fa-user-plus"}"></i>
                    <strong>${member ? escapeHTML(userName(member.userId)) : `Video joy ${index + 1}`}</strong>
                    <span>${member ? escapeHTML(member.role) : "Bo‘sh joy"}</span>
                </div>
            </div>`;
        }).join("");

        const participantRows = participants.map(p => {
            const uid = String(p.userId?._id || p.userId || "");
            const canKick = owner && p.role !== "owner";
            return `<div class="lr-person">
                <span><strong>${escapeHTML(userName(p.userId))}</strong><br><small>${escapeHTML(p.role)}</small></span>
                ${canKick ? `<button class="lr-mini-actions reject" data-action="kick" data-user="${escapeHTML(uid)}">Chiqarish</button>` : ""}
            </div>`;
        }).join("") || "<p>Hozircha qatnashchilar yo‘q.</p>";

        const requestRows = requests.map(request => `
            <div class="lr-request">
                <span><strong>${escapeHTML(userName(request.userId))}</strong><br><small>${escapeHTML(request.requestedRole === "viewer" ? "Tomoshabin" : "Video qatnashchi")}</small></span>
                <span class="lr-mini-actions">
                    <button class="approve" data-action="approve" data-room="${escapeHTML(id)}" data-request="${escapeHTML(request._id)}" aria-label="Tasdiqlash"><i class="fa-solid fa-check"></i></button>
                    <button class="reject" data-action="reject" data-room="${escapeHTML(id)}" data-request="${escapeHTML(request._id)}" aria-label="Rad etish"><i class="fa-solid fa-xmark"></i></button>
                </span>
            </div>`).join("");

        let accessActions = "";

        if (owner) {
            accessActions = `
                <button class="lr-secondary-btn" data-action="refresh">Yangilash</button>
                <button class="lr-primary-btn lr-danger" data-action="end">Xonani tugatish</button>`;
        } else if (isParticipant) {
            accessActions = `
                <button class="lr-secondary-btn lr-danger" data-action="leave">Xonadan chiqish</button>`;
        } else if (room.isPrivate && myRequest?.status === "pending") {
            accessActions = `<p class="lr-access-pending">⏳ Kirish so‘rovingiz yuborilgan. Admin javobini kuting.</p>`;
        } else if (room.isPrivate) {
            accessActions = `
                <button class="lr-primary-btn" data-action="join-room" data-id="${escapeHTML(id)}" data-role="speaker">Video uchun ruxsat so‘rash</button>
                <button class="lr-secondary-btn" data-action="join-room" data-id="${escapeHTML(id)}" data-role="viewer">Tomosha qilish uchun ruxsat so‘rash</button>`;
        } else {
            accessActions = `
                <button class="lr-primary-btn" data-action="join-room" data-id="${escapeHTML(id)}" data-role="speaker">Video qatnashchi bo‘lish</button>
                <button class="lr-secondary-btn" data-action="join-room" data-id="${escapeHTML(id)}" data-role="viewer">Tomoshabin bo‘lish</button>`;
        }

        const liveContent = canViewLive ? `
            <div class="lr-room-meta">
                <span class="lr-chip">Video: ${activeSpeakers.length}/${maxVideoParticipants}</span>
                <span class="lr-chip">Tomoshabin: ${viewers.length}/${Number(room.maxViewers ?? 100)}</span>
            </div>
            <h3 class="lr-seat-heading">Video sahnasi — ${maxVideoParticipants} ta joy</h3>
            <div class="lr-seat-grid">${seats}</div>
            <div class="lr-detail-columns">
                <div class="lr-subpanel">
                    <h3>Qatnashchilar (${participants.length})</h3>
                    ${participantRows}
                </div>
                ${owner ? `
                    <div class="lr-subpanel">
                        <h3>Kirish so‘rovlari (${requests.length})</h3>
                        ${requestRows || "<p>Yangi so‘rovlar yo‘q.</p>"}
                    </div>` : `
                    <div class="lr-subpanel">
                        <h3>Tomoshabinlar (${viewers.length})</h3>
                        <p>Tomoshabinlar video joylarini egallamaydi.</p>
                    </div>`}
            </div>` : `
            <p class="lr-access-pending">🔒 Bu xona qulflangan. Jonli video, audio va qatnashchilar faqat admin ruxsat bergan foydalanuvchilarga ko‘rinadi.</p>`;

        document.getElementById("lrRoomDetail").innerHTML = `
            <div class="lr-detail-card">
                <div class="lr-detail-top">
                    <div>
                        <span class="lr-chip live">● LIVE</span>
                        <h2>${escapeHTML(room.title)}</h2>
                        <p class="lr-detail-description">${escapeHTML(room.description || "Jonli suhbat xonasi")}</p>
                    </div>
                    <span class="lr-chip">${room.isPrivate ? "🔒 Qulflangan xona" : "🔓 Ochiq xona"}</span>
                </div>
                ${liveContent}
                <div class="lr-detail-actions">${accessActions}</div>
            </div>`;
    }
    async function joinRoom(id, role) {
        const result = await api(`/${encodeURIComponent(id)}/join`, {
            method: "POST",
            body: JSON.stringify({ requestedRole: role })
        });
        if (result.status === "pending") toast("Kirish so‘rovi xona egasiga yuborildi.");
        else if (result.status === "joined" || result.status === "already_joined") toast("Xonaga muvaffaqiyatli qo‘shildingiz.");
        await openRoom(id);
    }

    async function handleRequest(room, request, action) {
        await api(`/${encodeURIComponent(room)}/requests/${encodeURIComponent(request)}/${action}`, { method: "POST" });
        toast(action === "approve" ? "So‘rov tasdiqlandi." : "So‘rov rad etildi.");
        await openRoom(room);
    }

    async function leaveRoom() {
        if (!state.currentRoomId || !confirm("Xonadan chiqmoqchimisiz?")) return;

        const roomId = state.currentRoomId;

        await api(`/${encodeURIComponent(roomId)}/leave`, {
            method: "POST"
        });

        unsubscribeRoomSocket(roomId);
        await cleanupLiveKit();

        toast("Xonadan chiqdingiz.");

        state.currentRoomId = null;
        state.isParticipant = false;

        document.getElementById("lrDetailSection").hidden = true;
        document.getElementById("lrListSection").hidden = false;

        await loadRooms();
    }

    async function endRoom() {
        if (!state.currentRoomId ||
            !confirm("Xonani barcha qatnashchilar uchun tugatmoqchimisiz?")) {
            return;
        }

        const roomId = state.currentRoomId;

        await api(`/${encodeURIComponent(roomId)}/end`, {
            method: "POST"
        });

        unsubscribeRoomSocket(roomId);
        await cleanupLiveKit();

        toast("Xona tugatildi.");

        state.ownedRoomIds.delete(roomId);
        state.currentRoomId = null;
        state.isParticipant = false;

        document.getElementById("lrDetailSection").hidden = true;
        document.getElementById("lrListSection").hidden = false;

        await loadRooms();
    }

    async function kickUser(userId) {
        if (!state.currentRoomId || !confirm("Bu qatnashchini xonadan chiqarmoqchimisiz?")) return;
        await api(`/${encodeURIComponent(state.currentRoomId)}/kick/${encodeURIComponent(userId)}`, { method: "POST" });
        toast("Qatnashchi chiqarildi.");
        await openRoom(state.currentRoomId);
    }

    nav.addEventListener("click", openPage);
    window.addEventListener("keydown", event => {
        if (event.key === "Escape" && !root.hidden) closePage();
    });
})();
