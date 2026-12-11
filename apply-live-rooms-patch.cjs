const fs = require("fs");

const files = {
  html: "public/live-rooms/live-rooms.html",
  js: "public/live-rooms/live-rooms.js",
  css: "public/live-rooms/live-rooms.css"
};

const data = {};
for (const [key, file] of Object.entries(files)) {
  data[key] = fs.readFileSync(file, "utf8");
}

const changes = [
  ["html",
    '            <div class="lr-form-block" id="lrInviteBlock" hidden>',
    `            <div class="lr-form-block" id="lrDurationBlock">
                <h3>3. Ochiq xona davomiyligi</h3>
                <p class="lr-form-hint">Har 5 daqiqa uchun 1 diamond. Xona xarid qilingach taymer darhol boshlanadi.</p>
                <select id="lrDurationMinutes" name="durationMinutes" class="lr-duration-select">
                    <option value="5" selected>5 daqiqa — 1 diamond</option>
                    <option value="10">10 daqiqa — 2 diamond</option>
                    <option value="15">15 daqiqa — 3 diamond</option>
                    <option value="20">20 daqiqa — 4 diamond</option>
                    <option value="25">25 daqiqa — 5 diamond</option>
                    <option value="30">30 daqiqa — 6 diamond</option>
                </select>
            </div>

            <div class="lr-form-block" id="lrInviteBlock" hidden>`,
    "HTML muddat maydoni"
  ],
  ["html",
    `                Ochiq xonada siz ham birinchi qatnashchi sifatida kirish haqini to‘laysiz.
                Yopiq xonada esa xona narxi bir marta yechiladi, taklif etilganlar bepul kiradi.`,
    `                Ochiq xona egasi davomiylik uchun oldindan to‘laydi. Mehmonlar kirishda bir martalik to‘lov qiladi.
                Yopiq xonada esa avvalgi xona xarid narxi saqlanadi, taklif etilganlar bepul kiradi.`,
    "HTML xarid izohi"
  ],
  ["css",
    ".lr-mode-option { display: block !important; cursor: pointer; }",
    `.lr-duration-select {
    width: 100%;
    min-height: 46px;
    padding: 10px 13px;
    border: 1px solid #eee1d7;
    border-radius: 12px;
    background: #fffdfb;
    color: #514941;
    font: inherit;
}

.lr-room-countdown {
    font-weight: 700;
    color: #c94d08;
}

.lr-mode-option { display: block !important; cursor: pointer; }`,
    "CSS muddat va taymer"
  ],
  ["js",
    "        inviteSearchTimer: null\n    };",
    `        inviteSearchTimer: null,
        selectedDurationMinutes: 5,
        roomTimerInterval: null
    };`,
    "JS state"
  ],
  ["js",
    "    function userName(user) {",
    `    function formatRoomRemaining(expiresAt) {
        const end = new Date(expiresAt).getTime();
        if (!Number.isFinite(end)) return "Vaqt noma'lum";
        const remaining = Math.max(0, end - Date.now());
        const totalSeconds = Math.ceil(remaining / 1000);
        const minutes = Math.floor(totalSeconds / 60);
        const seconds = totalSeconds % 60;
        if (remaining <= 0) return "Muddat tugadi";
        return \`Qolgan vaqt: \${String(minutes).padStart(2, "0")}:\${String(seconds).padStart(2, "0")}\`;
    }

    function updateRoomCountdowns() {
        document.querySelectorAll("[data-room-countdown]").forEach(element => {
            element.textContent = formatRoomRemaining(element.dataset.expiresAt);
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

    function userName(user) {`,
    "JS taymer yordamchilari"
  ],
  ["js",
    "        await loadRooms();\n    }\n\n    function closePage() {\n        root.hidden = true;",
    "        await loadRooms();\n        startRoomCountdownTimer();\n    }\n\n    function closePage() {\n        stopRoomCountdownTimer();\n        root.hidden = true;",
    "JS sahifa taymer boshqaruvi"
  ],
  ["js",
    `        mount.addEventListener("change", event => {
            if (event.target.name === "roomMode") {
                updatePurchaseSummary();
            }
        });`,
    `        mount.addEventListener("change", event => {
            if (event.target.name === "roomMode") {
                updatePurchaseSummary();
            }
            if (event.target.id === "lrDurationMinutes") {
                state.selectedDurationMinutes = Number(event.target.value);
                updatePurchaseSummary();
            }
        });`,
    "JS change handler"
  ],
  ["js",
    `        const inviteBlock = document.getElementById("lrInviteBlock");
        const codeInput = document.getElementById("lrRoomTypeCode");`,
    `        const inviteBlock = document.getElementById("lrInviteBlock");
        const durationBlock = document.getElementById("lrDurationBlock");
        const durationSelect = document.getElementById("lrDurationMinutes");
        const codeInput = document.getElementById("lrRoomTypeCode");`,
    "JS summary elementlari"
  ],
  ["js",
    `        if (inviteBlock) inviteBlock.hidden = mode !== "private";
        if (codeInput) codeInput.value = state.selectedRoomTypeCode;`,
    `        if (inviteBlock) inviteBlock.hidden = mode !== "private";
        if (durationBlock) durationBlock.hidden = mode !== "open";
        if (durationSelect) durationSelect.value = String(state.selectedDurationMinutes);
        if (codeInput) codeInput.value = state.selectedRoomTypeCode;`,
    "JS summary ko'rinish"
  ],
  ["js",
    `        if (fee) {
            fee.textContent = !selected
                ? "—"
                : mode === "private"
                    ? \`\${selected.privateRoomFee} diamond (bir marta)\`
                    : \`\${selected.openEntryFee} diamond / har bir kirishda\`;
        }

        if (submit) submit.disabled = !selected;`,
    `        if (fee) {
            fee.textContent = !selected
                ? "—"
                : mode === "private"
                    ? \`\${selected.privateRoomFee} diamond (bir marta)\`
                    : \`\${state.selectedDurationMinutes / 5} diamond / \${state.selectedDurationMinutes} daqiqa; mehmon: \${selected.openEntryFee} diamond\`;
        }

        const validDuration = [5, 10, 15, 20, 25, 30]
            .includes(Number(state.selectedDurationMinutes));
        if (submit) submit.disabled = !selected || (mode === "open" && !validDuration);`,
    "JS summary narx"
  ],
  ["js",
    `        const payload = {
            roomTypeCode: state.selectedRoomTypeCode,
            roomMode: mode,
            inviteeIds: mode === "private"
                ? state.selectedInvitees.map(user => user._id)
                : []
        };`,
    `        const payload = {
            roomTypeCode: state.selectedRoomTypeCode,
            roomMode: mode,
            ...(mode === "open"
                ? { durationMinutes: Number(state.selectedDurationMinutes) }
                : {}),
            inviteeIds: mode === "private"
                ? state.selectedInvitees.map(user => user._id)
                : []
        };`,
    "JS xarid payload"
  ],
  ["js",
    `            state.selectedRoomTypeCode = "";

            document.getElementById("lrCreateForm").reset();`,
    `            state.selectedRoomTypeCode = "";
            state.selectedDurationMinutes = 5;

            document.getElementById("lrCreateForm").reset();`,
    "JS xariddan keyingi reset"
  ],
  ["js",
    `                            <span class="lr-chip">\${escapeHTML(mode)}</span>
                        </div>
                        <div class="lr-room-actions">`,
    `                            <span class="lr-chip">\${escapeHTML(mode)}</span>
                            \${!privateRoom && room.expiresAt ? \`
                                <span class="lr-chip lr-room-countdown"
                                    data-room-countdown
                                    data-expires-at="\${escapeHTML(room.expiresAt)}">\${escapeHTML(formatRoomRemaining(room.expiresAt))}</span>
                            \` : ""}
                        </div>
                        <div class="lr-room-actions">`,
    "JS xona kartasi taymer"
  ],
  ["js",
    `                        <p class="lr-detail-description">
                            Xona raqami: <strong>\${escapeHTML(room.roomNumber || "—")}</strong>
                        </p>
                    </div>`,
    `                        <p class="lr-detail-description">
                            Xona raqami: <strong>\${escapeHTML(room.roomNumber || "—")}</strong>
                        </p>
                        \${!privateRoom && room.expiresAt ? \`
                            <p class="lr-room-countdown"
                                data-room-countdown
                                data-expires-at="\${escapeHTML(room.expiresAt)}">\${escapeHTML(formatRoomRemaining(room.expiresAt))}</p>
                        \` : ""}
                    </div>`,
    "JS xona tafsiloti taymer"
  ]
];

// Barcha mosliklarni yozishdan oldin tekshirish.
for (const [key, oldText, newText, label] of changes) {
  const count = data[key].split(oldText).length - 1;
  if (count !== 1) {
    console.error(`TO'XTADI: ${label}: ${count} ta moslik topildi.`);
    console.error("Hech bir fayl o'zgartirilmadi.");
    process.exit(1);
  }
  data[key] = data[key].replace(oldText, newText);
}

// Backup nomlari band emasligini tekshirish.
for (const file of Object.values(files)) {
  if (fs.existsSync(file + ".before-duration-ui-patch")) {
    console.error("TO'XTADI: backup mavjud: " + file);
    console.error("Hech bir fayl o'zgartirilmadi.");
    process.exit(1);
  }
}

// Barcha tekshiruvlar o'tgach backup va fayllarni yozish.
for (const file of Object.values(files)) {
  fs.copyFileSync(file, file + ".before-duration-ui-patch");
}
for (const [key, file] of Object.entries(files)) {
  fs.writeFileSync(file, data[key], "utf8");
}

console.log("TAYYOR: 3 ta frontend fayli yangilandi.");
console.log("Backup fayllari: *.before-duration-ui-patch");
