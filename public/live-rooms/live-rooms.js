(() => {
    "use strict";

    const API_BASE =
        window.location.protocol === "capacitor:" ||
        (window.location.protocol === "https:" &&
         window.location.hostname === "localhost")
            ? "https://sovchilaruz.vercel.app"
            : window.location.hostname === "127.0.0.1" ||
              window.location.hostname === "localhost"
                ? "http://127.0.0.1:5000"
                : window.location.origin;

    const API = `${API_BASE}/api/live-rooms`;
    const state = {
        loaded: false,
        rooms: [],
        roomSearchTerm: "",
        currentRoomId: null,
        currentUserId: null,
        isParticipant: false,
        subscribedRoomId: null,
        pendingRoomId: null,
        roomSocket: null,
        roomSocketHandlersBound: false,
        roomRefreshInProgress: false,
        roomRefreshQueued: false,
        roomsRequestId: 0,
        ownedRoomIds: new Set(),
        toastTimer: null,
        liveKitRoom: null,
        liveKitRoomId: null,
        liveKitAudioElements: new Map(),
        mediaPermissionRequested: false,
        mediaPermissionStatus: null,
        mediaPermissionStream: null,
        roomHeartbeatInterval: null,
        cameraEnabled: false,
        microphoneEnabled: false,
        doorAudio: { open: null, close: null }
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

    function liveRoomAvatarUrl(user) {
        const raw = user?.avatarUrl || user?.avatar || user?.profileImage || "";

        if (typeof raw !== "string" || !raw.trim()) return "";

        const path = raw.trim();

        if (/^(https?:|data:|blob:)/i.test(path)) return path;

        return `${API_BASE.replace(/\/$/, "")}/${path.replace(/^\/+/, "")}`;
    }

    async function api(path = "", options = {}) {
        const response = await fetch(`${API}${path}`, {
            credentials: "include",
            ...options,
            cache: "no-store",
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

    function liveRoomAsset(name) {
        const isCapacitorLocal = window.location.protocol === "capacitor:" ||
            (window.location.protocol === "https:" && window.location.hostname === "localhost");
        const assetBase = isCapacitorLocal ? window.location.origin : API_BASE;
        return `${assetBase.replace(/\/$/, "")}/live-rooms/assets/${encodeURIComponent(name)}`;
    }

    function playDoorSound(kind = "open") {
        try {
            const key = kind === "close" ? "close" : "open";
            let audio = state.doorAudio[key];
            if (!audio) {
                audio = new Audio(liveRoomAsset(key === "open" ? "door-open.wav" : "door-close.wav"));
                audio.preload = "auto";
                audio.volume = 0.32;
                state.doorAudio[key] = audio;
            }
            audio.currentTime = 0;
            audio.play().catch(() => {});
        } catch (_) {}
    }

    function sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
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
        nav.classList.add("is-active");
        nav.setAttribute("aria-expanded", "true");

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
                ensureRoomSocketListeners();
            } catch (error) {
                mount.innerHTML = `<div class="lr-page"><p>${escapeHTML(error.message)}</p><button id="lrRetry">Qayta urinish</button></div>`;
                document.getElementById("lrRetry")?.addEventListener("click", () => {
                    state.loaded = false;
                    openPage();
                });
                return;
            }
        }
        ensureRoomSocketListeners();
        await loadRooms();
    }

    async function closePage() {
        if (state.currentRoomId) {
            const id = String(state.currentRoomId);
            playDoorSound("close");
            // Catalog broadcast kelganda eski detailni qayta ochib yubormaslik uchun
            // UI state API so'rovidan oldin tozalanadi.
            state.currentRoomId = null;
            state.isParticipant = false;
            try {
                await api(`/${encodeURIComponent(id)}/leave`, { method: "POST" });
            } catch (error) {
                console.warn("[LIVE ROOMS] Yopishda xonadan chiqish:", error.message);
            }
            unsubscribeRoomSocket(id);
            await cleanupLiveKit();
        }

        root.hidden = true;
        document.body.classList.remove("live-rooms-open");
        nav.classList.remove("is-active");
        nav.setAttribute("aria-expanded", "false");

        if (window.innerWidth <= 650) {
            document.querySelector(".app-container")
                ?.classList.remove("mobile-chat-open");
        }
    }

    function showRoomDialog(options = {}) {
        return new Promise(resolve => {
            const overlay = document.createElement("div");
            overlay.className = "lr-dialog-overlay";
            overlay.innerHTML = `
                <div class="lr-dialog" role="dialog" aria-modal="true">
                    <h3 class="lr-dialog-title"></h3>
                    <p class="lr-dialog-message"></p>
                    <input class="lr-dialog-input" type="text" autocomplete="off">
                    <div class="lr-dialog-actions">
                        <button type="button" class="lr-dialog-cancel">Bekor qilish</button>
                        <button type="button" class="lr-dialog-confirm">Tasdiqlash</button>
                    </div>
                </div>
            `;

            const title = overlay.querySelector(".lr-dialog-title");
            const message = overlay.querySelector(".lr-dialog-message");
            const input = overlay.querySelector(".lr-dialog-input");
            const cancel = overlay.querySelector(".lr-dialog-cancel");
            const confirm = overlay.querySelector(".lr-dialog-confirm");

            title.textContent = options.title || "Tasdiqlash";
            message.textContent = options.message || "";
            cancel.textContent = options.cancelText || "Bekor qilish";
            confirm.textContent = options.confirmText || "Tasdiqlash";

            input.hidden = !options.input;
            input.placeholder = options.placeholder || "";
            input.maxLength = 100;

            let finished = false;

            function finish(value) {
                if (finished) return;
                finished = true;
                document.removeEventListener("keydown", onKeydown);
                overlay.remove();
                resolve(value);
            }

            function accept() {
                if (options.input) {
                    const value = input.value.trim();
                    if (!value) {
                        input.focus();
                        return;
                    }
                    finish(value);
                } else {
                    finish(true);
                }
            }

            function onKeydown(event) {
                if (event.key === "Escape") finish(null);
                if (event.key === "Enter" && options.input) accept();
            }

            cancel.addEventListener("click", () => finish(null));
            confirm.addEventListener("click", accept);

            overlay.addEventListener("click", event => {
                if (event.target === overlay) finish(null);
            });

            document.addEventListener("keydown", onKeydown);
            mount.appendChild(overlay);

            if (options.input) input.focus();
            else confirm.focus();
        });
    }

    function bindPageEvents() {
        mount.addEventListener("click", async event => {
            const button = event.target.closest("[data-action]");
            if (!button) return;

            const action = button.dataset.action;
            try {
                if (action === "close") await closePage();
                if (action === "refresh") await loadRooms();
                if (action === "visit-room") await visitRoom(button);
                if (action === "leave") await leaveRoom();
                if (action === "toggle-microphone") await toggleRoomMicrophone(button);
                if (action === "toggle-camera") await toggleRoomCamera(button);
            } catch (error) {
                toast(error.message, true);
            }
        });

        mount.addEventListener("input", event => {
            if (event.target.id !== "lrRoomSearch") return;
            state.roomSearchTerm = event.target.value || "";
            renderRoomList(state.rooms);
        });

        mount.addEventListener("error", event => {
            const image = event.target;
            if (!(image instanceof HTMLImageElement) || !image.classList.contains("lr-door-avatar")) return;
            const fallback = document.createElement("span");
            fallback.className = "lr-door-avatar lr-door-avatar-fallback";
            fallback.setAttribute("aria-label", image.alt || "Qatnashchi");
            fallback.textContent = "•";
            image.replaceWith(fallback);
        }, true);
    }

    function renderRoomList(rooms) {
        const list = document.getElementById("lrRoomsList");
        if (!list) return;

        const term = String(state.roomSearchTerm || "").trim().toLocaleLowerCase();
        const filtered = (rooms || []).filter(room => {
            const searchable = [room.title, room.description, room.roomNumber,
                `${room.maxVideoParticipants} kishilik`].join(" ").toLocaleLowerCase();
            return !term || searchable.includes(term);
        });

        if (!filtered.length) {
            list.innerHTML = `
                <div class="lr-empty lr-fixed-empty">
                    <i class="fa-solid fa-door-closed"></i>
                    <strong>${term ? "Mos xona topilmadi" : "Xonalar hozircha yuklanmadi"}</strong>
                    <p>${term ? "Boshqa xona nomi bilan qidirib ko‘ring." : "Internet aloqasini tekshirib, yangilang."}</p>
                </div>`;
            return;
        }

        const groups = [
            { capacity: 2, title: "2 kishilik xonalar", subtitle: "Yaqin va sokin suhbat", fee: 3 },
            { capacity: 4, title: "4 kishilik xonalar", subtitle: "Kichik davrada tanishuv", fee: 2 },
            { capacity: 6, title: "6 kishilik xonalar", subtitle: "Katta davrada jonli muloqot", fee: 1 }
        ];

        list.innerHTML = groups.map(group => {
            const groupRooms = filtered
                .filter(room => Number(room.maxVideoParticipants) === group.capacity)
                .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
            if (!groupRooms.length) return "";

            const cards = groupRooms.map(room => {
                const id = roomId(room);
                const capacity = Number(room.maxVideoParticipants) || group.capacity;
                const occupied = Number(room.activeVideoCount || 0);
                const free = Math.max(0, capacity - occupied);
                const isParticipant = Boolean(room.isParticipant);
                const inAnotherRoom = Boolean(room.isInAnotherRoom);
                const full = !isParticipant && !inAnotherRoom && (room.status === "full" || free <= 0);
                const fee = Number(room.entryFee || room.visitorEntryFee || room.openEntryFee || group.fee);
                const status = inAnotherRoom ? "BOSHQA XONADASIZ" : full ? "TO‘LGAN" : isParticipant ? "SIZ SHU YERDASIZ" : "BO‘SH JOY BOR";
                const buttonText = isParticipant ? "Suhbatga qaytish" : inAnotherRoom ? "Avval xonadan chiqing" : full ? "Xona band" : "Tashrif buyurish";
                const buttonDisabled = full || inAnotherRoom ? "disabled" : "";
                const visualName = escapeHTML(room.title || "Live xona");
                const availableDoorDesign = capacity === 2
                    ? "04"
                    : capacity === 4
                        ? "02"
                        : "03";
                const closedDoorUrl = `/images/room-doors/new-${availableDoorDesign}-closed.png`;
                const openDoorUrl = `/images/room-doors/new-${availableDoorDesign}-open.png`;
                const occupants = (room.previewParticipants || []).slice(0, capacity);
                const renderOccupant = participant => {
                    const avatarUrl = liveRoomAvatarUrl(participant);
                    const name = userName(participant);
                    return avatarUrl
                        ? `<img class="lr-door-avatar" src="${escapeHTML(avatarUrl)}" alt="${escapeHTML(name)}" title="${escapeHTML(name)}" loading="lazy">`
                        : `<span class="lr-door-avatar lr-door-avatar-fallback" role="img" aria-label="${escapeHTML(name)}" title="${escapeHTML(name)}"><i class="fa-solid fa-user"></i></span>`;
                };
                const leftOccupants = occupants.filter((_, index) => index % 2 === 0).map(renderOccupant).join("");
                const rightOccupants = occupants.filter((_, index) => index % 2 === 1).map(renderOccupant).join("");

                return `
                    <article class="lr-room-card lr-fixed-room-card ${full ? "is-full" : ""}" data-room-id="${escapeHTML(id)}">
                        <div class="lr-room-door-stage lr-png-door" data-door-stage
                            data-closed-door="${closedDoorUrl}" data-open-door="${openDoorUrl}"
                            aria-label="${visualName}, ${occupied} ta qatnashchi, ${free} ta bo‘sh joy">
                            <img class="lr-door-png lr-door-png-closed" src="${closedDoorUrl}" alt="" loading="lazy" draggable="false">
                            <img class="lr-door-png lr-door-png-open" src="${openDoorUrl}" alt="" loading="lazy" draggable="false">
                            <div class="lr-door-open-glow"></div>
                            ${leftOccupants ? `<div class="lr-door-occupants lr-door-occupants-left" aria-label="Chap tomondagi qatnashchilar">${leftOccupants}</div>` : ""}
                            ${rightOccupants ? `<div class="lr-door-occupants lr-door-occupants-right" aria-label="O‘ng tomondagi qatnashchilar">${rightOccupants}</div>` : ""}
                            <span class="lr-room-capacity-pill"><i class="fa-solid fa-users"></i> ${capacity} kishilik</span>
                            <span class="lr-door-status ${full ? "is-full" : inAnotherRoom ? "is-other" : "is-open"}">${status}</span>
                        </div>
                        <div class="lr-fixed-card-body">
                            <div class="lr-fixed-card-title-row">
                                <div>
                                    <h3>${visualName}</h3>
                                    <small>${escapeHTML(room.roomNumber || "LIVE ROOM")}</small>
                                </div>
                                <span class="lr-fixed-room-fee"><i class="fa-solid fa-gem"></i> ${fee}</span>
                            </div>
                            <p class="lr-room-description">${escapeHTML(room.description || "Jonli suhbat xonasi.")}</p>
                            <div class="lr-fixed-room-stats">
                                <span><i class="fa-solid fa-video"></i> ${occupied}/${capacity} band</span>
                                <span class="${free ? "has-free" : "no-free"}"><i class="fa-solid fa-chair"></i> ${free} ta bo‘sh joy</span>
                            </div>
                            <button class="lr-primary-btn lr-visit-btn" type="button"
                                data-action="visit-room" data-id="${escapeHTML(id)}" ${buttonDisabled}>
                                <i class="fa-solid ${isParticipant ? "fa-arrow-right-to-bracket" : full ? "fa-lock" : "fa-door-open"}"></i>
                                ${buttonText}
                                ${!isParticipant && !full ? `<span>${fee} 💎 / kirish</span>` : ""}
                            </button>
                        </div>
                    </article>`;
            }).join("");

            return `
                <section class="lr-room-group">
                    <div class="lr-room-group-heading">
                        <div><span class="lr-eyebrow">${group.capacity} KISHILIK DAVRA</span><h3>${group.title}</h3><p>${group.subtitle}</p></div>
                        <span class="lr-room-group-count">${groupRooms.length} ta xona</span>
                    </div>
                    <div class="lr-room-group-grid">${cards}</div>
                </section>`;
        }).join("");
    }

    async function loadRooms() {
        const list = document.getElementById("lrRoomsList");
        if (!list) return;
        const requestId = ++state.roomsRequestId;

        if (!state.rooms.length) {
            list.innerHTML = '<div class="lr-loading"><i class="fa-solid fa-spinner fa-spin"></i>Xonalar yuklanmoqda...</div>';
        }

        try {
            const result = await api("?page=1&limit=30");
            if (requestId !== state.roomsRequestId) return;
            state.rooms = result.rooms || [];
            const balance = Number(result.balance || 0);
            const headerBalance = document.getElementById("lrDiamondBalance");
            if (headerBalance) headerBalance.textContent = balance.toLocaleString("uz-UZ");
            renderRoomList(state.rooms);
        } catch (error) {
            if (requestId !== state.roomsRequestId) return;
            list.innerHTML = `
                <div class="lr-empty">
                    <i class="fa-solid fa-triangle-exclamation"></i>
                    <strong>${escapeHTML(error.message)}</strong>
                    <p>Server yoki internet aloqasini tekshiring.</p>
                    <button class="lr-secondary-btn" data-action="refresh">Qayta urinish</button>
                </div>`;
        }
    }

    async function visitRoom(button) {
        const id = String(button?.dataset?.id || "");
        if (!id || button.disabled) return;
        const card = button.closest(".lr-fixed-room-card");
        if (card?.classList.contains("is-opening")) return;

        button.disabled = true;
        const oldText = button.innerHTML;
        button.innerHTML = '<i class="fa-solid fa-door-open"></i> Eshik ochilmoqda...';
        card?.classList.add("is-opening");
        playDoorSound("open");

        try {
            await sleep(760);
            await joinRoom(id);
        } catch (error) {
            card?.classList.remove("is-opening");
            button.disabled = false;
            button.innerHTML = oldText;
            toast(error.message, true);
        }
    }

    function findVideoElement(identity) {
        return [...document.querySelectorAll("[data-livekit-video]")]
            .find(element => element.dataset.livekitVideo === String(identity));
    }

    function attachLiveKitTrack(track, participant, isLocal = false) {
        if (!track || !participant) return;

        const room = state.liveKitRoom;
        const participantIdentity = String(participant.identity || participant.userId || "");
        const localIdentity = String(room?.localParticipant?.identity || "");
        const isDefinitelyLocal = isLocal || participant === room?.localParticipant ||
            (localIdentity && participantIdentity === localIdentity);

        if (track.kind === "video") {
            const video = findVideoElement(participantIdentity);
            if (!video) return;

            try { track.detach(video); } catch (_) {}
            track.attach(video);
            video.autoplay = true;
            video.playsInline = true;
            video.muted = true;
            video.play().catch(() => {});
            video.closest(".lr-seat")?.classList.add("has-video");
            return;
        }

        if (track.kind === "audio") {
            if (isDefinitelyLocal) {
                try { track.detach(); } catch (_) {}
                return;
            }

            const key = String(track.sid || track.mediaStreamTrack?.id || participantIdentity);
            if (!key || state.liveKitAudioElements.has(key)) return;

            const audio = track.attach();
            audio.autoplay = true;
            audio.playsInline = true;
            audio.muted = false;
            audio.volume = 1;
            audio.dataset.livekitAudio = key;
            document.body.appendChild(audio);
            state.liveKitAudioElements.set(key, audio);
            audio.play().catch(() => {
                console.warn("[LIVE ROOMS] Remote audio autoplay cheklangan.");
            });
        }
    }

    async function toggleRoomMicrophone(button) {
        const room = state.liveKitRoom;
        if (!room?.localParticipant) return;

        const enabled = !room.localParticipant.isMicrophoneEnabled;
        await room.localParticipant.setMicrophoneEnabled(enabled, {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
        });
        state.microphoneEnabled = enabled;
        if (button) {
            button.classList.toggle("is-off", !enabled);
            button.setAttribute("aria-pressed", enabled ? "true" : "false");
            button.innerHTML = enabled
                ? '<i class="fa-solid fa-microphone"></i> Mikrofon'
                : '<i class="fa-solid fa-microphone-slash"></i> Mikrofon o\'chik';
        }
    }

    async function toggleRoomCamera(button) {
        const room = state.liveKitRoom;
        if (!room?.localParticipant) return;

        const enabled = !room.localParticipant.isCameraEnabled;
        await room.localParticipant.setCameraEnabled(enabled);
        state.cameraEnabled = enabled;
        if (button) {
            button.classList.toggle("is-off", !enabled);
            button.setAttribute("aria-pressed", enabled ? "true" : "false");
            button.innerHTML = enabled
                ? '<i class="fa-solid fa-video"></i> Kamera'
                : '<i class="fa-solid fa-video-slash"></i> Kamera o\'chik';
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
        state.cameraEnabled = false;
        state.microphoneEnabled = false;

        for (const audio of state.liveKitAudioElements.values()) {
            audio.remove();
        }
        state.liveKitAudioElements.clear();
        document.querySelectorAll("audio[data-livekit-audio]").forEach(audio => audio.remove());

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

        let liveRoom = null;

        try {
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

            liveRoom = new sdk.Room({
                adaptiveStream: true,
                dynacast: true,
                audioCaptureDefaults: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true
                }
            });

            state.liveKitRoom = liveRoom;
            state.liveKitRoomId = String(id);

            liveRoom.on(sdk.RoomEvent.TrackSubscribed, (track, publication, participant) => {
                attachLiveKitTrack(track, participant, false);
            });

            liveRoom.on(sdk.RoomEvent.TrackUnsubscribed, (track, publication, participant) => {
                if (track.kind === "video" && participant) {
                    const identity = String(participant.identity || "");
                    const video = findVideoElement(identity);
                    if (video) {
                        track.detach(video);
                        video.srcObject = null;
                        video.closest(".lr-seat")?.classList.remove("has-video");
                    }
                } else {
                    track.detach();
                }

                const key = String(track.sid || track.mediaStreamTrack?.id || "");
                const audio = state.liveKitAudioElements.get(key);

                if (audio) {
                    audio.remove();
                    state.liveKitAudioElements.delete(key);
                }
            });

            liveRoom.on(sdk.RoomEvent.LocalTrackPublished, publication => {
                if (publication.track) {
                    attachLiveKitTrack(publication.track, liveRoom.localParticipant, true);
                }
            });

            await liveRoom.connect(tokenData.serverUrl, tokenData.token);

            if (tokenData.canPublish) {
                await liveRoom.localParticipant.setCameraEnabled(true);
                await liveRoom.localParticipant.setMicrophoneEnabled(true, {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true
                });
                state.cameraEnabled = true;
                state.microphoneEnabled = true;
            }

            syncLiveKitTracks();
        } catch (error) {
            await cleanupLiveKit();

            const permissionDenied = error.name === "NotAllowedError" ||
                error.name === "PermissionDeniedError" ||
                /permission|ruxsat/i.test(error.message || "");

            if (permissionDenied) {
                const permission = await ensureMediaPermissions({ announce: true });
                const permissionError = new Error(permission.granted
                    ? "Kamera/mikrofon ruxsati berildi. LiveKit ulanishini qayta urining."
                    : "Kamera yoki mikrofon ruxsati berilmadi. Ilova yoki brauzer sozlamalaridan ruxsatni yoqing.");
                permissionError.code = "MEDIA_PERMISSION_DENIED";
                throw permissionError;
            }

            let refundResult = null;
            try {
                refundResult = await api(`/${encodeURIComponent(id)}/connection-failed`, {
                    method: "POST"
                });
            } catch (reportError) {
                console.error("[LIVE ROOMS] Ulanish xatosini serverga yuborib bo‘lmadi:", reportError);
            }

            const refundMessage = refundResult?.refunded
                ? " To‘lovingiz balansga qaytarildi."
                : "";

            const message = error.name === "NotAllowedError"
                ? "Kamera yoki mikrofonga ruxsat berilmadi."
                : `LiveKit ulanish xatosi: ${error.message}`;

            throw new Error(message + refundMessage);
        }

        try {
            await api(`/${encodeURIComponent(id)}/connection-ready`, {
                method: "POST"
            });
        } catch (error) {
            console.error("[LIVE ROOMS] Ulanish tasdig‘ini yuborib bo‘lmadi:", error);
        }

        toast("LiveKit muvaffaqiyatli ulandi.");
    }

    function stopRoomHeartbeat() {
        if (state.roomHeartbeatInterval) clearInterval(state.roomHeartbeatInterval);
        state.roomHeartbeatInterval = null;
    }

    function startRoomHeartbeat(roomId) {
        stopRoomHeartbeat();
        const id = String(roomId || "");
        if (!id) return;
        const send = () => {
            const socket = window.getMuloqSocket?.();
            if (socket?.connected && state.subscribedRoomId === id) {
                socket.emit("live-room:heartbeat", { roomId: id });
            }
        };
        send();
        state.roomHeartbeatInterval = setInterval(send, 20000);
    }

    function unsubscribeRoomSocket(roomId = state.subscribedRoomId) {
        const socket = window.getMuloqSocket?.();
        stopRoomHeartbeat();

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

    function leaveRoomScreen(message, isError = false) {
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

        if (message) toast(message, isError);

        loadRooms().catch(error => toast(error.message, true));
    }

    async function refreshRoomFromSocket(roomId, payload = {}) {
        if (String(state.currentRoomId || "") !== String(roomId)) return;
        if (state.roomRefreshInProgress) {
            state.roomRefreshQueued = true;
            return;
        }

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
                try {
                    await connectLiveKit(roomId, result);
                } catch (error) {
                    if (String(state.currentRoomId || "") === String(roomId)) {
                        if (error.code === "MEDIA_PERMISSION_DENIED") {
                            toast(error.message, true);
                        } else {
                            leaveRoomScreen(error.message, true);
                        }
                    }
                    return;
                }
            }
        } catch (error) {
            console.warn("[LIVE ROOMS] Realtime yangilash xatosi:", error);
        } finally {
            state.roomRefreshInProgress = false;
            if (state.roomRefreshQueued && String(state.currentRoomId || "") === String(roomId)) {
                state.roomRefreshQueued = false;
                queueMicrotask(() => refreshRoomFromSocket(roomId, {}));
            }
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
                stopRoomHeartbeat();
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
                        startRoomHeartbeat(id);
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

            socket.on("live-rooms:catalog-updated", payload => {
                if (state.currentRoomId) {
                    if (!payload?.roomId || String(payload.roomId) === String(state.currentRoomId)) {
                        refreshRoomFromSocket(state.currentRoomId, payload || {});
                    }
                    return;
                }
                if (!root.hidden) loadRooms();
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
                    leaveRoomScreen("Xona yakunlandi.");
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
        document.getElementById("lrDetailSection").hidden = false;

        renderRoom(result);

        document.getElementById("lrDetailSection")
            .scrollIntoView({ behavior: "smooth" });

        if (state.isParticipant) {
            subscribeRoomSocket(id);
        } else {
            unsubscribeRoomSocket(id);
        }

        try {
            await connectLiveKit(id, result);
        } catch (error) {
            if (String(state.currentRoomId || "") === String(id)) {
                if (error.code === "MEDIA_PERMISSION_DENIED") {
                    toast(error.message, true);
                } else {
                    leaveRoomScreen(error.message, true);
                }
            }
        }
    }

    function renderRoom(result) {
        const room = result.room;
        const participants = result.participants || [];
        const isParticipant = Boolean(result.isParticipant);
        const id = roomId(room);
        const capacity = Math.max(2, Number(room.maxVideoParticipants) || 2);
        const occupied = participants.filter(item => item.isVideoParticipant !== false).length;
        const fee = Number(room.visitorEntryFee || room.openEntryFee || 0);

        const seats = Array.from({ length: capacity }, (_, index) => {
            const member = participants.find(item => Number(item.seatNumber) === index);
            const uid = member ? String(member.userId?._id || member.userId || "") : "";
            const memberUser = member && typeof member.userId === "object" ? member.userId : {};
            const avatarUrl = liveRoomAvatarUrl(memberUser);
            const avatar = avatarUrl
                ? `<img class="lr-seat-avatar" src="${escapeHTML(avatarUrl)}" alt="${escapeHTML(userName(member.userId))}">`
                : '<div class="lr-seat-avatar lr-seat-avatar-fallback"><i class="fa-solid fa-user"></i></div>';

            return `<div class="lr-seat ${member ? "occupied" : ""}">
                ${member ? avatar + `<video class="lr-seat-video" data-livekit-video="${escapeHTML(uid)}" autoplay playsinline></video>` : '<div class="lr-empty-seat-icon"><i class="fa-solid fa-user-plus"></i></div>'}
                <div class="lr-seat-label"><strong>${member ? escapeHTML(userName(member.userId)) : `Bo‘sh joy ${index + 1}`}</strong><span>${member ? "Jonli" : "Bo‘sh"}</span></div>
            </div>`;
        }).join("");

        const participantRows = participants.map(participant => {
            const user = participant.userId && typeof participant.userId === "object" ? participant.userId : {};
            const avatarUrl = liveRoomAvatarUrl(user);
            const avatar = avatarUrl
                ? `<img src="${escapeHTML(avatarUrl)}" alt="${escapeHTML(userName(user))}" class="lr-person-avatar">`
                : '<span class="lr-person-avatar lr-person-avatar-fallback"><i class="fa-solid fa-user"></i></span>';
            return `<div class="lr-person">${avatar}<span><strong>${escapeHTML(userName(user))}</strong><br><small>Qatnashchi</small></span></div>`;
        }).join("") || '<p class="lr-muted">Hozircha qatnashchilar yo‘q.</p>';

        const liveContent = isParticipant ? `
            <div class="lr-room-meta">
                <span class="lr-chip live"><i class="fa-solid fa-circle"></i> Jonli efir</span>
                <span class="lr-chip"><i class="fa-solid fa-users"></i> ${occupied}/${capacity} band</span>
                <span class="lr-chip"><i class="fa-solid fa-gem"></i> Tashrif: ${fee} olmos</span>
            </div>
            <h3 class="lr-seat-heading">Jonli video suhbat</h3>
            <div class="lr-seat-grid lr-capacity-${capacity}">${seats}</div>
            <div class="lr-detail-columns"><div class="lr-subpanel"><h3>Qatnashchilar (${participants.length})</h3>${participantRows}</div></div>
        ` : `
            <div class="lr-access-pending">
                Bu xonaga tashrif buyurish uchun ro‘yxatdagi eshik tugmasidan foydalaning.
                Tashrif narxi ${fee} olmos.
            </div>`;

        document.getElementById("lrRoomDetail").innerHTML = `
            <div class="lr-detail-card lr-fixed-detail-card">
                <div class="lr-detail-top">
                    <div>
                        <span class="lr-chip live">${occupied >= capacity ? "TO‘LGAN" : "LIVE ROOMS"}</span>
                        <h2>${escapeHTML(room.title || "Live Room")}</h2>
                        <p class="lr-detail-description">${escapeHTML(room.description || "Doimiy jonli suhbat xonasi.")}</p>
                    </div>
                    <span class="lr-chip"><i class="fa-solid fa-users"></i> ${capacity} kishilik</span>
                </div>
                ${liveContent}
                <div class="lr-detail-actions">
                    ${isParticipant ? `
                    <button class="lr-secondary-btn ${state.microphoneEnabled ? "" : "is-off"}" type="button" data-action="toggle-microphone" aria-pressed="${state.microphoneEnabled}">
                        <i class="fa-solid ${state.microphoneEnabled ? "fa-microphone" : "fa-microphone-slash"}"></i>
                        ${state.microphoneEnabled ? "Mikrofon" : "Mikrofon o'chik"}
                    </button>
                    <button class="lr-secondary-btn ${state.cameraEnabled ? "" : "is-off"}" type="button" data-action="toggle-camera" aria-pressed="${state.cameraEnabled}">
                        <i class="fa-solid ${state.cameraEnabled ? "fa-video" : "fa-video-slash"}"></i>
                        ${state.cameraEnabled ? "Kamera" : "Kamera o'chik"}
                    </button>` : ""}
                    <button class="lr-secondary-btn lr-danger" data-action="leave"><i class="fa-solid fa-door-closed"></i> Xonadan chiqish</button>
                </div>
            </div>`;
    }

    async function joinRoom(id) {
        const result = await api(`/${encodeURIComponent(id)}/join`, {
            method: "POST"
        });

        const newBalance = Number(result.balance);
        if (Number.isFinite(newBalance) && newBalance >= 0 && Number.isSafeInteger(Math.round(newBalance * 10))) {
            window.chatMeUpdateWalletBalance?.(newBalance);
        }

        const headerBalance = document.getElementById("lrDiamondBalance");
        if (headerBalance && Number.isFinite(newBalance)) {
            headerBalance.textContent = newBalance.toLocaleString("uz-UZ");
        }

        if (result.charged) {
            toast(`${Number(result.entryFee)} olmos balansdan yechildi. Xonaga qo‘shildingiz.`);
        } else {
            toast("Siz allaqachon shu xonada edingiz. Suhbatga qaytildingiz.");
        }

        await openRoom(id);
    }

    async function leaveRoom() {
        if (!state.currentRoomId) return;

        const confirmed = await showRoomDialog({
            title: "Xonadan chiqish",
            message: "Haqiqatan ham xonadan chiqmoqchimisiz?",
            confirmText: "Chiqish"
        });

        if (!confirmed) return;

        const roomId = state.currentRoomId;

        await api(`/${encodeURIComponent(roomId)}/leave`, {
            method: "POST"
        });

        state.currentRoomId = null;
        state.isParticipant = false;
        unsubscribeRoomSocket(roomId);
        await cleanupLiveKit();

        toast("Xonadan chiqdingiz.");

        document.getElementById("lrDetailSection").hidden = true;
        document.getElementById("lrListSection").hidden = false;

        await loadRooms();
        const closedDoor = mount.querySelector(`[data-room-id="${CSS.escape(String(roomId))}"]`);
        if (closedDoor) {
            closedDoor.classList.add("is-opening");
            setTimeout(() => {
                playDoorSound("close");
                closedDoor.classList.remove("is-opening");
            }, 220);
        }
    }

    async function ensureMediaPermissions({ announce = true } = {}) {
        if (!navigator.mediaDevices?.getUserMedia) {
            return { granted: false, error: "MediaDevices brauzerda mavjud emas." };
        }

        if (state.mediaPermissionStatus === "granted") {
            return { granted: true, stream: null };
        }

        if (state.mediaPermissionRequested && state.mediaPermissionStatus === "requesting") {
            return { granted: false, error: "Ruxsat so'rovi davom etmoqda." };
        }

        state.mediaPermissionRequested = true;
        state.mediaPermissionStatus = "requesting";

        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                video: {
                    facingMode: "user",
                    width: { ideal: 1280 },
                    height: { ideal: 720 }
                },
                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true
                }
            });
            state.mediaPermissionStatus = "granted";
            stream.getTracks().forEach(track => track.stop());
            state.mediaPermissionStream = null;
            return { granted: true, stream: null };
        } catch (error) {
            state.mediaPermissionStatus = "denied";
            if (announce) {
                toast("Kamera yoki mikrofon ruxsati berilmadi. Brauzer yoki ilova sozlamalaridan ruxsatni yoqing.", true);
            }
            return { granted: false, error: error?.message || "Media ruxsatlari berilmadi." };
        }
    }

    (async () => {
        // Ilk yuklanishda kamera va mikrofon ruxsatini so'rash
        await ensureMediaPermissions();
    })();

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", () => {
            ensureMediaPermissions({ announce: false }).catch(() => {});
        }, { once: true });
    } else {
        ensureMediaPermissions({ announce: false }).catch(() => {});
    }

    nav.addEventListener("click", openPage);
    window.addEventListener("keydown", event => {
        if (event.key === "Escape" && !root.hidden) closePage();
    });
})();
