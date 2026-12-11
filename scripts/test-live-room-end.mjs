import { chromium } from "playwright";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

const rl = readline.createInterface({ input, output });
const BASE_URL = "http://127.0.0.1:5000";

const browser = await chromium.launch({
    headless: false,
    args: ["--use-fake-ui-for-media-stream"]
});

const ownerContext = await browser.newContext();
const participantContext = await browser.newContext();

const ownerPage = await ownerContext.newPage();
const participantPage = await participantContext.newPage();

async function pause(message) {
    await rl.question("\n" + message + "\nDavom etish uchun ENTER bosing...");
}

async function openAndLogin(page, label) {
    await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });

    await pause(
        `${label}: brauzerda Login tugmasini bosing, test akkauntingiz bilan kiring.`
    );

    const profile = await page.evaluate(async () => {
        const response = await fetch("/api/profile", {
            credentials: "include"
        });

        if (!response.ok) {
            throw new Error("Profil olinmadi. Login muvaffaqiyatli bo‘lmagan.");
        }

        const data = await response.json();
        const user = data.user || data.profile || data;

        return {
            id: String(user._id || user.id || ""),
            username: user.username || ""
        };
    });

    if (!profile.id) {
        throw new Error(`${label}: foydalanuvchi ID aniqlanmadi.`);
    }

    console.log(`${label} login tasdiqlandi:`, profile.username);
    return profile;
}

async function openLiveRooms(page) {
    await page.locator("#liveRoomsNav").click();
    await page.locator("#liveRoomsView").waitFor({ state: "visible" });
    await page.locator("#lrListSection").waitFor({ state: "visible" });
}

try {
    console.log("1. Birinchi foydalanuvchi login qiladi.");
    const owner = await openAndLogin(ownerPage, "XONA EGASI");

    console.log("\n2. Ikkinchi foydalanuvchi login qiladi.");
    const participant = await openAndLogin(
        participantPage,
        "QATNASHCHI"
    );

    if (owner.id === participant.id) {
        throw new Error(
            "Ikkala oynada bir xil akkaunt ochilgan. Test to‘xtatildi."
        );
    }

    console.log("\nIkkita alohida akkaunt tasdiqlandi.");

    console.log("\n3. Xona egasi xona yaratadi.");
    await openLiveRooms(ownerPage);

    const roomTitle = "TEST ROOM " + Date.now();

    await ownerPage.locator('[data-action="show-create"]').click();
    await ownerPage.locator('#lrCreateForm [name="title"]').fill(roomTitle);
    await ownerPage.locator('#lrCreateForm [name="description"]').fill(
        "Avtomatik realtime test"
    );

    await ownerPage.locator("#lrCreateForm button[type=submit]").click();

    await ownerPage.locator("#lrDetailSection").waitFor({
        state: "visible",
        timeout: 20000
    });

    console.log("Xona yaratildi:", roomTitle);

    console.log("\n4. Ikkinchi foydalanuvchi xonaga qo‘shiladi.");
    await openLiveRooms(participantPage);

    const roomCard = participantPage.locator(".lr-room-card").filter({
        hasText: roomTitle
    });

    await roomCard.waitFor({ state: "visible", timeout: 20000 });
    await roomCard.locator('[data-action="open-room"]').click();

    await participantPage.locator("#lrDetailSection").waitFor({
        state: "visible"
    });

    await participantPage.locator(
        '[data-action="join-room"][data-role="speaker"]'
    ).click();

    await participantPage.waitForFunction(() => {
        const detail = document.querySelector("#lrDetailSection");
        return detail && !detail.hidden;
    });

    await participantPage.waitForTimeout(1500);

    // Xona tugatilishi hodisasini bevosita Socket.IO orqali kuzatamiz.
    await participantPage.evaluate(() => {
        window.__liveRoomEndTestEvent = null;

        const socket = window.getMuloqSocket?.();

        if (!socket) {
            throw new Error("Socket.IO ulanishi topilmadi.");
        }

        socket.on("live-room:ended", payload => {
            window.__liveRoomEndTestEvent = payload;
        });
    });

    console.log("Ikkinchi foydalanuvchi xona oynasida.");

    console.log("\n5. Xona egasi xonani tugatadi.");

    ownerPage.once("dialog", dialog => dialog.accept());

    await ownerPage.locator('[data-action="end"]').click();

    await ownerPage.locator("#lrListSection").waitFor({
        state: "visible",
        timeout: 15000
    });

    console.log("Xona egasi xonani tugatdi.");

    console.log("\n6. Ikkinchi foydalanuvchi tekshirilmoqda...");

    await participantPage.waitForFunction(() => {
        const detail = document.querySelector("#lrDetailSection");
        const list = document.querySelector("#lrListSection");

        return (
            window.__liveRoomEndTestEvent &&
            detail?.hidden === true &&
            list?.hidden === false
        );
    }, { timeout: 15000 });

    const event = await participantPage.evaluate(
        () => window.__liveRoomEndTestEvent
    );

    console.log("\n====================================");
    console.log("MUVAFFAQIYAT: TESTDAN O‘TDI");
    console.log("====================================");
    console.log("Xona:", roomTitle);
    console.log("Socket hodisasi:", event);
    console.log("Ikkinchi foydalanuvchi xona oynasidan avtomatik chiqdi.");
    console.log("====================================");

    await pause("Test yakunlandi. Brauzerlarni yopish uchun ENTER bosing.");

} catch (error) {
    console.error("\nTEST XATOSI:", error.message);
    console.error(error.stack);

    await pause(
        "Xato yuz berdi. Brauzerlarni tekshirib bo‘lgach ENTER bosing."
    );

} finally {
    rl.close();
    await browser.close();
}
