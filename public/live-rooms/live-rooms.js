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
    const DURATION_PRICES = {
        1: 0.3,
        5: 1,
        10: 4,
        15: 8,
        30: 12,
        45: 16,
        60: 22
    };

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
        ownedRoomIds: new Set(),
        toastTimer: null,
        liveKitRoom: null,
        liveKitRoomId: null,
        liveKitAudioElements: new Map(),
        catalog: [],
        selectedRoomTypeCode: "",
        selectedInvitees: [],
        inviteeResults: [],
        inviteSearchTimer: null,
        selectedDurationMinutes: 5,
        roomTimerInterval: null,
        roomExpiryRequests: new Set()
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

    function formatRoomRemaining(expiresAt) {
        const end = new Date(expiresAt).getTime();
        if (!Number.isFinite(end)) return "Vaqt noma'lum";
        const remaining = Math.max(0, end - Date.now());
        const totalSeconds = Math.ceil(remaining / 1000);
        const minutes = Math.floor(totalSeconds / 60);
        const seconds = totalSeconds % 60;
        if (remaining <= 0) return "Muddat tugadi";
        return `Qolgan vaqt: ${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
    }

    async function expireRoomFromCountdown(id) {
        const room = String(id || "");
        if (!room || state.roomExpiryRequests.has(room)) return;

        state.roomExpiryRequests.add(room);

        try {
            const result = await api(`/${encodeURIComponent(room)}/expire`, {
                method: "POST"
            });

            if (result.ended) {
                if (String(state.currentRoomId || "") === room) {
                    leaveRoomScreen("Xona vaqti tugadi.");
                } else {
                    await loadRooms();
                }
            }
        } catch (error) {
            console.warn("[LIVE ROOMS] Xona muddatini yakunlash:", error.message);
        } finally {
            state.roomExpiryRequests.delete(room);
        }
    }

    function updateRoomCountdowns() {
        document.querySelectorAll("[data-room-countdown]").forEach(element => {
            const remaining = new Date(element.dataset.expiresAt).getTime() - Date.now();

            element.textContent = formatRoomRemaining(element.dataset.expiresAt);

            if (Number.isFinite(remaining) && remaining <= 0) {
                expireRoomFromCountdown(element.dataset.roomId);
            }
        });
    }

    function startRoomCountdownTimer() {
        stopRoomCountdownTimer();
        updateRoomCountdowns();
        state.roomTimerInterval = setInterval(updateRoomCountdowns, 1000);
    }

    function stopRoomCountdownTimer() {
        if (state.roomTimerInterval) clearInterval(state.roomTimerInterval);
        state.roomTimerInterval = null;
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
        startRoomCountdownTimer();
    }

    function closePage() {
        stopRoomCountdownTimer();
        root.hidden = true;
        document.body.classList.remove("live-rooms-open");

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
                if (action === "close") closePage();

                if (action === "show-create") {
                    document.getElementById("lrCreatePanel").hidden = false;
                    document.getElementById("lrCreatePanel")
                        .scrollIntoView({ behavior: "smooth", block: "start" });
                    await loadCatalog();
                }

                if (action === "hide-create") {
                    document.getElementById("lrCreatePanel").hidden = true;
                }

                if (action === "refresh") {
                    if (state.currentRoomId) await openRoom(state.currentRoomId);
                    else await loadRooms();
                }

                if (action === "back") {
                    unsubscribeRoomSocket();
                    await cleanupLiveKit();
                    state.currentRoomId = null;
                    state.isParticipant = false;
                    document.getElementById("lrDetailSection").hidden = true;
                    document.getElementById("lrListSection").hidden = false;
                    await loadRooms();
                }

                if (action === "open-room") {
                    await openRoom(button.dataset.id);
                }

                if (action === "select-tariff") {
                    state.selectedRoomTypeCode = button.dataset.code || "";
                    renderCatalog();
                    updatePurchaseSummary();
                }

                if (action === "add-invitee") {
                    addInvitee(button.dataset.id);
                }

                if (action === "remove-invitee") {
                    removeInvitee(button.dataset.id);
                }

                if (action === "join-room") {
                    await joinRoom(button.dataset.id);
                }

                if (action === "join-private") {
                    const code = await showRoomDialog({
                        title: "Yopiq xonaga kirish",
                        message: "Telegram orqali yuborilgan 36 belgili taklif kodini kiriting.",
                        input: true,
                        placeholder: "Taklif kodi",
                        confirmText: "Kirish"
                    });

                    if (code) {
                        await joinPrivateRoom(button.dataset.id, code);
                    }
                }

                if (action === "leave") await leaveRoom();
            } catch (error) {
                toast(error.message, true);
            }
        });

        mount.addEventListener("change", event => {
            if (event.target.name === "roomMode") {
                updatePurchaseSummary();
            }
            if (event.target.id === "lrDurationMinutes") {
                state.selectedDurationMinutes = Number(event.target.value);
                updatePurchaseSummary();
            }
        });

        mount.addEventListener("input", event => {
            if (event.target.id === "lrRoomSearch") {
                state.roomSearchTerm = event.target.value || "";
                renderRoomList(state.rooms);
                return;
            }

            if (event.target.id !== "lrInviteSearch") return;

            clearTimeout(state.inviteSearchTimer);
            const query = event.target.value.trim();

            state.inviteSearchTimer = setTimeout(() => {
                searchInvitees(query).catch(error => toast(error.message, true));
            }, 350);
        });

        mount.addEventListener("submit", async event => {
            if (event.target.id !== "lrCreateForm") return;
            event.preventDefault();
            await purchaseRoom();
        });
    }

    async function loadCatalog() {
        const catalogElement = document.getElementById("lrCatalog");
        if (!catalogElement) return;

        catalogElement.innerHTML =
            '<div class="lr-loading">Tariflar yuklanmoqda...</div>';

        try {
            const result = await api("/catalog");
            state.catalog = result.roomTypes || [];

            const balance = Number(result.balance || 0);
            const headerBalance = document.getElementById("lrDiamondBalance");
            const purchaseBalance = document.getElementById("lrPurchaseBalance");

            if (headerBalance) headerBalance.textContent = balance;
            if (purchaseBalance) purchaseBalance.textContent = balance;

            if (
                !state.selectedRoomTypeCode ||
                !state.catalog.some(item => item.code === state.selectedRoomTypeCode)
            ) {
                state.selectedRoomTypeCode = state.catalog[0]?.code || "";
            }

            renderCatalog();
            updatePurchaseSummary();
        } catch (error) {
            catalogElement.innerHTML =
                '<p class="lr-muted">Tariflarni yuklab bo‘lmadi.</p>';
            throw error;
        }
    }

    function renderCatalog() {
        const element = document.getElementById("lrCatalog");
        if (!element) return;

        if (!state.catalog.length) {
            element.innerHTML = '<p class="lr-muted">Faol tariflar mavjud emas.</p>';
            return;
        }

        element.innerHTML = state.catalog.map(item => {
            const selected = item.code === state.selectedRoomTypeCode;

            return `
                <button
                    type="button"
                    class="lr-tariff-card ${selected ? "selected" : ""}"
                    data-action="select-tariff"
                    data-code="${escapeHTML(item.code)}"
                    aria-pressed="${selected}"
                >
                    <strong>${escapeHTML(item.name)}</strong>
                    <span>${Number(item.capacity)} kishilik</span>
                    <small>Mehmon kirishi: ${Number(item.openEntryFee)} diamond/kishi</small>
                    <small>Yopiq xona taklifnomasi: bepul</small>
                </button>
            `;
        }).join("");
    }

    function updatePurchaseSummary() {
        const selected = state.catalog.find(
            item => item.code === state.selectedRoomTypeCode
        );

        const mode = mount.querySelector('input[name="roomMode"]:checked')?.value || "open";
        const inviteBlock = document.getElementById("lrInviteBlock");
        const durationBlock = document.getElementById("lrDurationBlock");
        const durationSelect = document.getElementById("lrDurationMinutes");
        const codeInput = document.getElementById("lrRoomTypeCode");
        const tariff = document.getElementById("lrSummaryTariff");
        const capacity = document.getElementById("lrSummaryCapacity");
        const fee = document.getElementById("lrSummaryFee");
        const submit = document.getElementById("lrCreateSubmit");

        if (inviteBlock) inviteBlock.hidden = mode !== "private";
        if (durationBlock) durationBlock.hidden = false;
        if (durationSelect) durationSelect.value = String(state.selectedDurationMinutes);
        if (codeInput) codeInput.value = state.selectedRoomTypeCode;
        if (tariff) tariff.textContent = selected?.name || "Tanlanmagan";
        if (capacity) {
            capacity.textContent = selected ? `${selected.capacity} kishi` : "—";
        }

        const durationMinutes = Number(state.selectedDurationMinutes);
        const durationPrice = DURATION_PRICES[durationMinutes];

        if (fee) {
            fee.textContent = !selected || durationPrice === undefined
                ? "—"
                : mode === "private"
                    ? `${durationPrice} diamond / ${durationMinutes} daqiqa`
                    : `${durationPrice} diamond / ${durationMinutes} daqiqa; mehmon: ${selected.openEntryFee} diamond`;
        }

        const validDuration = durationPrice !== undefined;
        const hasRequiredInvitee = mode !== "private" || state.selectedInvitees.length > 0;

        if (submit) {
            submit.disabled = !selected || !validDuration || !hasRequiredInvitee;
        }

        const maxInvitees = selected ? Math.max(0, selected.capacity - 1) : 0;
        if (state.selectedInvitees.length > maxInvitees) {
            state.selectedInvitees = state.selectedInvitees.slice(0, maxInvitees);
            renderSelectedInvitees();
        }
    }

    async function searchInvitees(query) {
        const results = document.getElementById("lrInviteResults");
        if (!results) return;

        if (query.length < 2) {
            results.hidden = true;
            results.innerHTML = "";
            state.inviteeResults = [];
            return;
        }

        results.hidden = false;
        results.innerHTML = '<p class="lr-muted">Qidirilmoqda...</p>';

        const result = await api(`/invitees?q=${encodeURIComponent(query)}`);
        state.inviteeResults = result.users || [];
        renderInviteeResults();
    }

    function renderInviteeResults() {
        const results = document.getElementById("lrInviteResults");
        if (!results) return;

        if (!state.inviteeResults.length) {
            results.innerHTML = '<p class="lr-muted">Foydalanuvchi topilmadi.</p>';
            results.hidden = false;
            return;
        }

        results.innerHTML = state.inviteeResults.map(user => {
            const selected = state.selectedInvitees.some(
                item => item._id === user._id
            );

            const disabled = !user.hasTelegram || selected;

            return `
                <div class="lr-invite-user">
                    <div class="lr-invite-user-info">
                        <strong>${escapeHTML(user.name || user.username)}</strong>
                        <small>@${escapeHTML(user.username || "")}</small>
                        <small>${user.hasTelegram ? "Telegram ulangan" : "Telegram ulanmagan"}</small>
                    </div>
                    <button
                        type="button"
                        class="lr-secondary-btn"
                        data-action="add-invitee"
                        data-id="${escapeHTML(user._id)}"
                        ${disabled ? "disabled" : ""}
                    >${selected ? "Tanlangan" : user.hasTelegram ? "Tanlash" : "Telegram kerak"}</button>
                </div>
            `;
        }).join("");

        results.hidden = false;
    }

    function addInvitee(id) {
        const user = state.inviteeResults.find(item => item._id === id);
        if (!user || !user.hasTelegram) return;

        if (state.selectedInvitees.some(item => item._id === id)) return;

        const selected = state.catalog.find(
            item => item.code === state.selectedRoomTypeCode
        );
        const maxInvitees = selected ? selected.capacity - 1 : 0;

        if (state.selectedInvitees.length >= maxInvitees) {
            toast(`Bu tarifda ko‘pi bilan ${maxInvitees} kishini taklif qilishingiz mumkin.`, true);
            return;
        }

        state.selectedInvitees.push(user);
        renderSelectedInvitees();
        renderInviteeResults();
        updatePurchaseSummary();
    }

    function removeInvitee(id) {
        state.selectedInvitees = state.selectedInvitees.filter(
            item => item._id !== id
        );
        renderSelectedInvitees();
        renderInviteeResults();
        updatePurchaseSummary();
    }

    function renderSelectedInvitees() {
        const element = document.getElementById("lrSelectedInvitees");
        const count = document.getElementById("lrInviteCount");
        if (count) count.textContent = state.selectedInvitees.length;
        if (!element) return;

        if (!state.selectedInvitees.length) {
            element.innerHTML =
                '<p class="lr-muted">Hozircha hech kim tanlanmagan.</p>';
            return;
        }

        element.innerHTML = state.selectedInvitees.map(user => `
            <div class="lr-selected-invitee">
                <span>${escapeHTML(user.name || user.username)}</span>
                <button
                    type="button"
                    class="lr-remove-invitee"
                    data-action="remove-invitee"
                    data-id="${escapeHTML(user._id)}"
                    aria-label="O‘chirish"
                >×</button>
            </div>
        `).join("");
    }

    async function purchaseRoom() {
        const submit = document.getElementById("lrCreateSubmit");
        const mode = mount.querySelector('input[name="roomMode"]:checked')?.value || "open";

        if (!state.selectedRoomTypeCode) {
            toast("Avval xona tarifini tanlang.", true);
            return;
        }

        if (mode === "private" && state.selectedInvitees.length === 0) {
            toast("Yopiq xona yaratish uchun kamida bitta foydalanuvchini taklif qiling.", true);
            updatePurchaseSummary();
            return;
        }

        const payload = {
            roomTypeCode: state.selectedRoomTypeCode,
            roomMode: mode,
            durationMinutes: Number(state.selectedDurationMinutes),
            inviteeIds: mode === "private"
                ? state.selectedInvitees.map(user => user._id)
                : []
        };

        if (submit) {
            submit.disabled = true;
            submit.textContent = "Xarid qilinmoqda...";
        }

        try {
            const result = await api("/purchase", {
                method: "POST",
                body: JSON.stringify(payload)
            });

            const id = roomId(result.room);
            if (!id) throw new Error("Server xona ID sini qaytarmadi.");

            // Xariddan keyingi balansni asosiy sahifaga uzatish.
            const newBalance = Number(result.balance);
            if (Number.isFinite(newBalance) && newBalance >= 0 && Number.isSafeInteger(Math.round(newBalance * 10))) {
                window.chatMeUpdateWalletBalance?.(newBalance);
            }

            state.ownedRoomIds.add(id);
            state.selectedInvitees = [];
            state.inviteeResults = [];
            state.selectedRoomTypeCode = "";
            state.selectedDurationMinutes = 5;

            document.getElementById("lrCreateForm").reset();
            document.getElementById("lrCreatePanel").hidden = true;

            const sent = (result.telegramResults || []).filter(item => item.sent).length;
            const failed = (result.telegramResults || []).filter(item => !item.sent).length;

            if (mode === "private" && failed) {
                toast(`Xona xarid qilindi. Telegram taklifnomalari: ${sent} ta yuborildi, ${failed} tasi yuborilmadi.`, true);
            } else if (mode === "private") {
                toast(`Yopiq xona xarid qilindi. ${sent} ta taklifnoma yuborildi.`);
            } else {
                toast("Ochiq xona xarid qilindi.");
            }

            await loadCatalog();
            await openRoom(id);
        } catch (error) {
            toast(error.message, true);
        } finally {
            if (submit) {
                submit.textContent = "Xonani xarid qilish";
                updatePurchaseSummary();
            }
        }
    }

    function renderRoomList(rooms) {
        const list = document.getElementById("lrRoomsList");
        if (!list) return;

        const term = String(state.roomSearchTerm || "")
            .trim()
            .toLocaleLowerCase();

        const filtered = (rooms || []).filter(room => {
            const owner = room.ownerId || {};
            const searchable = [
                room.roomNumber,
                owner.name,
                owner.username,
                room.roomTypeName,
                room.title
            ].join(" ").toLocaleLowerCase();

            return !term || searchable.includes(term);
        });

        if (!filtered.length) {
            list.innerHTML =
                '<div class="lr-empty">' +
                '<i class="fa-solid fa-magnifying-glass"></i>' +
                '<strong>' + (term ? "Mos xona topilmadi" : "Hozircha faol xona yo‘q") + '</strong>' +
                '<p>' + (term ? "Boshqa xona raqami, ism yoki username bilan qidiring." : "Birinchi bo‘lib xona yarating!") + '</p>' +
                '</div>';
            return;
        }

        list.innerHTML = filtered.map(room => {
            const id = roomId(room);
            const ownerUser = room.ownerId || {};
            const owner = ownerUser.name || ownerUser.username || "Xona egasi";
            const privateRoom = room.roomMode === "private" || room.isPrivate;
            const mode = privateRoom ? "🔒 Yopiq xona" : "🔓 Ochiq xona";
            const capacity = Math.max(1, Number(room.maxVideoParticipants) || 4);
            const occupied = Number(room.activeVideoCount || 0);
            const freeSeats = Math.max(0, capacity - occupied);
            const ownerIsCurrentUser = isOwner(room);
            const full = room.status === "full" || occupied >= capacity;

            const ownerAvatarUrl = liveRoomAvatarUrl(ownerUser);
            const ownerAvatar = ownerAvatarUrl
                ? '<img src="' + escapeHTML(ownerAvatarUrl) +
                  '" alt="' + escapeHTML(owner) +
                  '" class="lr-room-avatar-image">'
                : '<i class="fa-solid fa-user"></i>';

            const roomAction = full && !ownerIsCurrentUser
                ? '<span class="lr-room-full-label" aria-disabled="true">Band</span>'
                : '<button class="lr-primary-btn" data-action="open-room" data-id="' +
                  escapeHTML(id) + '">' +
                  (privateRoom ? "Taklifnomani ochish" : "Xonani ochish") +
                  '</button>';

            return '<article class="lr-room-card">' +
                '<div class="lr-room-top">' +
                    '<div class="lr-room-avatar' +
                        (ownerAvatarUrl ? ' has-image' : '') + '">' +
                        ownerAvatar +
                    '</div>' +
                    '<div class="lr-room-owner-info">' +
                        '<h3>' + escapeHTML(room.roomTypeName || room.title || "Live Room") + '</h3>' +
                        '<p class="lr-room-owner">' + escapeHTML(owner) + '</p>' +
                        (ownerUser.username
                            ? '<small class="lr-room-username">@' + escapeHTML(ownerUser.username) + '</small>'
                            : '') +
                    '</div>' +
                '</div>' +
                '<p class="lr-room-description">Xona raqami: <strong>' +
                    escapeHTML(room.roomNumber || "—") +
                '</strong></p>' +
                '<div class="lr-room-meta">' +
                    '<span class="lr-chip ' + (full ? '' : 'live') + '">' +
                        (full ? "To‘lgan" : "Faol") +
                    '</span>' +
                    '<span class="lr-chip"><i class="fa-solid fa-video"></i> ' +
                        occupied + ' / ' + capacity + ' band</span>' +
                    '<span class="lr-chip lr-free-seats">' +
                        freeSeats + ' ta bo‘sh joy</span>' +
                    '<span class="lr-chip">' + escapeHTML(mode) + '</span>' +
                    (room.hasPaid
                        ? '<span class="lr-paid-badge"><i class="fa-solid fa-circle-check"></i> To‘langan</span>'
                        : '') +
                    (!privateRoom && room.expiresAt
                        ? '<span class="lr-chip lr-room-countdown" data-room-countdown ' +
                          'data-room-id="' + escapeHTML(id) + '" ' +
                          'data-expires-at="' + escapeHTML(room.expiresAt) + '">' +
                          escapeHTML(formatRoomRemaining(room.expiresAt)) + '</span>'
                        : '') +
                '</div>' +
                '<div class="lr-room-actions">' + roomAction + '</div>' +
            '</article>';
        }).join("");
    }

    async function loadRooms() {
        const list = document.getElementById("lrRoomsList");
        if (!list) return;

        list.innerHTML =
            '<div class="lr-loading"><i class="fa-solid fa-spinner fa-spin"></i> Yuklanmoqda...</div>';

        try {
            const result = await api("?page=1&limit=30");
            state.rooms = result.rooms || [];
            renderRoomList(state.rooms);
        } catch (error) {
            list.innerHTML =
                '<div class="lr-empty">' +
                '<i class="fa-solid fa-triangle-exclamation"></i>' +
                '<strong>' + escapeHTML(error.message) + '</strong>' +
                '<p>Login holatini va serverni tekshiring.</p>' +
                '<button class="lr-secondary-btn" data-action="refresh">Qayta urinish</button>' +
                '</div>';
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
            video.muted = isLocal || Boolean(video.closest(".lr-open-room-card"));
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
                dynacast: true
            });

            state.liveKitRoom = liveRoom;
            state.liveKitRoomId = String(id);

            liveRoom.on(sdk.RoomEvent.TrackSubscribed, (track, publication, participant) => {
                attachLiveKitTrack(track, participant, false);
            });

            liveRoom.on(sdk.RoomEvent.TrackUnsubscribed, track => {
                track.detach();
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
                await liveRoom.localParticipant.setMicrophoneEnabled(true);
            }

            syncLiveKitTracks();
        } catch (error) {
            await cleanupLiveKit();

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
                try {
                    await connectLiveKit(roomId, result);
                } catch (error) {
                    if (String(state.currentRoomId || "") === String(roomId)) {
                        leaveRoomScreen(error.message, true);
                    }
                    return;
                }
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

        // Ochiq xona egasi va avval to'lagan mehmon avtomatik qayta ulanadi.
        if (
            !result.isParticipant &&
            result.room?.roomMode === "open" &&
            (
                result.isOwner ||
                (result.hasPaid && result.room?.status !== "full")
            )
        ) {
            await joinRoom(id);
            return;
        }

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

        try {
            await connectLiveKit(id, result);
        } catch (error) {
            if (String(state.currentRoomId || "") === String(id)) {
                leaveRoomScreen(error.message, true);
            }
        }
    }

    function renderRoom(result) {
        const room = result.room;
        const participants = result.participants || [];
        const isParticipant = Boolean(result.isParticipant);
        const owner = Boolean(result.isOwner) || isOwner(room, participants);
        const hasPaid = Boolean(result.hasPaid);
        const id = roomId(room);
        const privateRoom = room.roomMode === "private" || room.isPrivate;

        const maxVideoParticipants = Math.max(
            1,
            Number(room.maxVideoParticipants) || 4
        );

        const activeSpeakers = participants.filter(
            participant => participant.isVideoParticipant !== false
        );

        const seats = Array.from(
            { length: maxVideoParticipants },
            (_, index) => {
                const member = activeSpeakers.find(
                    participant => Number(participant.seatNumber) === index
                );

                const uid = member
                    ? String(member.userId?._id || member.userId || "")
                    : "";

                const memberUser = member && typeof member.userId === "object"
                    ? member.userId
                    : {};

                const memberAvatarUrl = liveRoomAvatarUrl(memberUser);
                const avatar = memberAvatarUrl
                    ? '<img class="lr-seat-avatar" src="' +
                      escapeHTML(memberAvatarUrl) + '" alt="' +
                      escapeHTML(userName(member.userId)) + '">'
                    : '';

                return '<div class="lr-seat ' + (member ? "occupied" : "") + '">' +
                    avatar +
                    (member
                        ? '<video class="lr-seat-video" data-livekit-video="' +
                          escapeHTML(uid) + '" autoplay playsinline></video>'
                        : '') +
                    '<div class="lr-seat-label">' +
                        '<i class="fa-solid ' +
                            (member ? "fa-user" : "fa-user-plus") + '"></i>' +
                        '<strong>' +
                            (member
                                ? escapeHTML(userName(member.userId))
                                : "Video joy " + (index + 1)) +
                        '</strong>' +
                        '<span>' + (member ? "Qatnashchi" : "Bo‘sh joy") + '</span>' +
                    '</div>' +
                '</div>';
            }
        ).join("");

        const participantRows = participants.map(participant => {
            const participantUser = participant.userId &&
                typeof participant.userId === "object"
                    ? participant.userId
                    : {};

            const participantAvatarUrl = liveRoomAvatarUrl(participantUser);
            const avatar = participantAvatarUrl
                ? '<img src="' + escapeHTML(participantAvatarUrl) +
                  '" alt="' + escapeHTML(userName(participant.userId)) +
                  '" class="lr-person-avatar">'
                : '<span class="lr-person-avatar lr-person-avatar-fallback">' +
                  '<i class="fa-solid fa-user"></i></span>';

            const isRoomOwner =
                String(participant.userId?._id || participant.userId || "") ===
                String(room.ownerId?._id || room.ownerId);

            return '<div class="lr-person">' +
                avatar +
                '<span><strong>' + escapeHTML(userName(participant.userId)) +
                '</strong><br><small>' +
                (isRoomOwner ? "Xona egasi" : "Qatnashchi") +
                '</small></span></div>';
        }).join("") || "<p>Hozircha qatnashchilar yo‘q.</p>";

        let accessActions = "";

        if (isParticipant) {
            accessActions = `
                <button class="lr-secondary-btn lr-danger" data-action="leave">
                    Xonadan chiqish
                </button>`;
        } else if (privateRoom && result.isInvited) {
            accessActions = `
                <p class="lr-access-pending">
                    Telegram orqali yuborilgan kodni kiriting. Shu xona faol ekan, undan qayta foydalanishingiz mumkin.
                </p>
                <button class="lr-primary-btn" data-action="join-private" data-id="${escapeHTML(id)}">
                    Taklif kodi bilan kirish
                </button>`;
        } else if (privateRoom) {
            accessActions = `
                <p class="lr-access-pending">Bu yopiq xona uchun sizda taklifnoma yo‘q.</p>`;
        } else if (owner) {
            accessActions = `
                <button class="lr-primary-btn" data-action="join-room" data-id="${escapeHTML(id)}">
                    Xonaga bepul qayta kirish
                </button>`;
        } else if (room.status === "full") {
            accessActions = `
                <p class="lr-access-pending">Bu xona to‘lgan. Hozircha yangi qatnashchi qabul qilinmaydi.</p>`;
        } else if (hasPaid) {
            accessActions = `
                <span class="lr-paid-badge"><i class="fa-solid fa-circle-check"></i> To‘langan</span>
                <button class="lr-primary-btn" data-action="join-room" data-id="${escapeHTML(id)}">
                    Qayta kirish
                </button>`;
        } else {
            accessActions = `
                <button class="lr-primary-btn" data-action="join-room" data-id="${escapeHTML(id)}">
                    ${Number(room.openEntryFee || 0)} diamond to‘lab kirish
                </button>`;
        }

        const openRoomCardClass = !privateRoom && isParticipant
            ? " lr-open-room-card" : "";
        const seatGridClass = " lr-capacity-" + maxVideoParticipants +
            (!privateRoom && isParticipant
                ? " lr-open-seat-grid lr-open-capacity-" + maxVideoParticipants
                : "");

        const liveContent = isParticipant ? `
            <div class="lr-room-meta">
                <span class="lr-chip">Video: ${activeSpeakers.length}/${maxVideoParticipants}</span>
                <span class="lr-chip">Tarif: ${escapeHTML(room.roomTypeName || room.title || "")}</span>
            </div>
            <h3 class="lr-seat-heading">Jonli video sahnasi</h3>
            <div class="lr-seat-grid${seatGridClass}">${seats}</div>
            <div class="lr-detail-columns">
                <div class="lr-subpanel">
                    <h3>Qatnashchilar (${participants.length})</h3>
                    ${participantRows}
                </div>
            </div>
        ` : `
            <p class="lr-access-pending">
                ${privateRoom
                    ? "🔒 Yopiq xona. Kirish uchun shaxsiy taklif kodi kerak."
                    : "Ochiq xonaga kirish uchun kirish to‘lovini tasdiqlang."}
            </p>`;

        document.getElementById("lrRoomDetail").innerHTML = `
            <div class="lr-detail-card${openRoomCardClass}">
                <div class="lr-detail-top">
                    <div>
                        <span class="lr-chip live">${room.status === "full" ? "TO‘LGAN" : "LIVE"}</span>
                        <h2>${escapeHTML(room.roomTypeName || room.title || "Live Room")}</h2>
                        <p class="lr-detail-description">
                            Xona raqami: <strong>${escapeHTML(room.roomNumber || "—")}</strong>
                        </p>
                        ${!privateRoom && room.expiresAt ? `
                            <p class="lr-room-countdown"
                                data-room-countdown
                                data-room-id="${escapeHTML(id)}"
                                data-expires-at="${escapeHTML(room.expiresAt)}">${escapeHTML(formatRoomRemaining(room.expiresAt))}</p>
                        ` : ""}
                    </div>
                    <span class="lr-chip">${privateRoom ? "🔒 Yopiq xona" : "🔓 Ochiq xona"}</span>
                </div>
                ${liveContent}
                <div class="lr-detail-actions">${accessActions}</div>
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

        toast("Ochiq xonaga qo‘shildingiz.");
        await openRoom(id);
    }

    async function joinPrivateRoom(id, code) {
        if (!/^[a-f0-9]{36}$/i.test(code)) {
            throw new Error("Taklif kodi 36 ta hex belgidan iborat bo‘lishi kerak.");
        }

        const result = await api(`/${encodeURIComponent(id)}/join-private`, {
            method: "POST",
            body: JSON.stringify({ code })
        });

        const newBalance = Number(result.balance);
        if (Number.isFinite(newBalance) && newBalance >= 0 && Number.isSafeInteger(Math.round(newBalance * 10))) {
            window.chatMeUpdateWalletBalance?.(newBalance);
        }

        toast("Yopiq xonaga muvaffaqiyatli qo‘shildingiz.");
        await openRoom(id);
    }

    async function handleRequest(room, request, action) {
        await api(`/${encodeURIComponent(room)}/requests/${encodeURIComponent(request)}/${action}`, { method: "POST" });
        toast(action === "approve" ? "So‘rov tasdiqlandi." : "So‘rov rad etildi.");
        await openRoom(room);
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
        if (!state.currentRoomId) return;

        const confirmed = await showRoomDialog({
            title: "Xonani tugatish",
            message: "Xonani barcha qatnashchilar uchun tugatmoqchimisiz?",
            confirmText: "Xonani tugatish"
        });

        if (!confirmed) return;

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
        if (!state.currentRoomId) return;

        const confirmed = await showRoomDialog({
            title: "Qatnashchini chiqarish",
            message: "Bu qatnashchini xonadan chiqarishni tasdiqlaysizmi?",
            confirmText: "Chiqarish"
        });

        if (!confirmed) return;
        await api(`/${encodeURIComponent(state.currentRoomId)}/kick/${encodeURIComponent(userId)}`, { method: "POST" });
        toast("Qatnashchi chiqarildi.");
        await openRoom(state.currentRoomId);
    }

    nav.addEventListener("click", openPage);
    window.addEventListener("keydown", event => {
        if (event.key === "Escape" && !root.hidden) closePage();
    });
})();
