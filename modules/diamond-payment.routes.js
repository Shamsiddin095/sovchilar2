import express from "express";
import multer from "multer";
import sharp from "sharp";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import rateLimit from "express-rate-limit";
import { createWorker } from "tesseract.js";
import { PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import mongoose from "mongoose";
import { waitUntil } from "@vercel/functions";
import { DiamondPaymentOrder, DiamondPaymentAdminAudit } from "./diamond-payment.model.js";
import { Wallet, WalletTransaction } from "./live-rooms/wallet.model.js";

const DIAMOND_PRICE_UZS = 200;
const MIN_DIAMONDS = 5;
const MAX_DIAMONDS = 100000;
const ORDER_LIFETIME_MS = 20 * 60 * 1000;
const RECEIPT_MAX_BYTES = 4 * 1024 * 1024;
const ACTIVE_STATUSES = ["awaiting_payment", "receipt_uploaded", "processing", "pending_verification", "verified"];

let ocrWorkerPromise = null;

function configuredPaymentDetails() {
    const cardNumber = String(process.env.DIAMOND_PAYMENT_CARD_NUMBER || "").replace(/\D/g, "");
    const cardHolder = String(process.env.DIAMOND_PAYMENT_CARDHOLDER || "").trim();
    const adminIds = String(process.env.PAYMENT_ADMIN_USER_IDS || "").split(",").map(value => value.trim()).filter(Boolean);
    const storageReady = Boolean(
        process.env.CLOUDFLARE_R2_URL &&
        process.env.ACCESS_KEY_ID &&
        process.env.SECRET_ACCESS_KEY &&
        process.env.DEFAULT_BUCKET
    );
    return {
        cardNumber,
        cardHolder,
        adminIds,
        storageReady,
        enabled: cardNumber.length >= 16 && cardNumber.length <= 19 && cardHolder.length >= 2 && adminIds.length > 0 && storageReady
    };
}

function formatCardNumber(value) {
    return value.replace(/(.{4})/g, "$1 ").trim();
}

function toPublicOrder(order, includeAdmin = false) {
    if (!order) return null;
    const plain = typeof order.toObject === "function" ? order.toObject() : order;
    return {
        id: String(plain._id),
        orderId: plain.orderId,
        diamonds: plain.diamonds,
        pricePerDiamond: plain.pricePerDiamond,
        requiredAmount: plain.requiredAmount,
        currency: plain.currency,
        status: plain.status,
        createdAt: plain.createdAt,
        expiresAt: plain.expiresAt,
        paymentProvider: plain.paymentProvider || "manual",
        providerPaymentId: plain.providerPaymentId || "",
        providerStatus: plain.providerStatus || "",
        providerCard: plain.providerCard || "",
        providerExpiresAt: plain.providerExpiresAt || null,
        cancelledAt: plain.cancelledAt || null,
        hasReceipt: Boolean(plain.receiptFile?.key),
        receiptUploadedAt: plain.receiptFile?.uploadedAt || null,
        ocrStatus: plain.ocrStatus,
        ocrResult: plain.ocrResult ? {
            detectedAmount: plain.ocrResult.detectedAmount,
            transactionId: plain.ocrResult.transactionId,
            transactionDate: plain.ocrResult.transactionDate,
            sender: plain.ocrResult.sender,
            receiver: plain.ocrResult.receiver,
            paymentStatus: plain.ocrResult.paymentStatus,
            bankName: plain.ocrResult.bankName,
            confidence: plain.ocrResult.confidence,
            amountMatches: plain.ocrResult.amountMatches,
            receiverMatches: plain.ocrResult.receiverMatches,
            successfulStatusDetected: plain.ocrResult.successfulStatusDetected,
            transactionDateMatches: plain.ocrResult.transactionDateMatches,
            duplicateTransaction: plain.ocrResult.duplicateTransaction,
            missingFields: plain.ocrResult.missingFields || [],
            warnings: plain.ocrResult.warnings || [],
            processedAt: plain.ocrResult.processedAt || null,
            ...(includeAdmin ? { rawText: plain.ocrResult.rawText || "" } : {})
        } : null,
        detectedAmount: plain.detectedAmount ?? null,
        transactionId: plain.transactionId || "",
        transactionDate: plain.transactionDate || null,
        sender: plain.sender || "",
        receiver: plain.receiver || "",
        bankVerificationStatus: plain.bankVerificationStatus,
        verifiedAt: plain.verifiedAt || null,
        creditedAt: plain.creditedAt || null,
        adminNote: plain.adminNote || "",
        refundReviewStatus: plain.refundReviewStatus || "none",
        ...(includeAdmin ? {
            user: plain.userId && typeof plain.userId === "object" ? {
                id: String(plain.userId._id),
                name: plain.userId.name || "",
                username: plain.userId.username || "",
                age: plain.userId.age || null
            } : null,
            adminId: plain.adminId ? String(plain.adminId._id || plain.adminId) : null,
            receiptSize: plain.receiptFile?.size || 0
        } : {})
    };
}

function cleanTransactionId(value) {
    return String(value || "").trim().replace(/[^\p{L}\p{N}_-]/gu, "").slice(0, 160);
}

function parseMoneyToken(raw) {
    let value = String(raw || "").replace(/\s/g, "").replace(/[^\d.,]/g, "");
    if (!value || !/\d/.test(value)) return null;
    const lastComma = value.lastIndexOf(",");
    const lastDot = value.lastIndexOf(".");
    if (lastComma >= 0 && lastDot >= 0) {
        const decimalSeparator = lastComma > lastDot ? "," : ".";
        const groupingSeparator = decimalSeparator === "," ? "." : ",";
        value = value.split(groupingSeparator).join("").replace(decimalSeparator, ".");
    } else if (lastComma >= 0 || lastDot >= 0) {
        const separator = lastComma >= 0 ? "," : ".";
        const trailing = value.length - value.lastIndexOf(separator) - 1;
        if (trailing === 3) value = value.split(separator).join("");
        else value = value.replace(separator, ".");
    }
    const amount = Number(value);
    return Number.isFinite(amount) ? Math.round(amount) : null;
}

function extractOcrFields(text) {
    const lines = String(text || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const amountLines = lines.filter(line => /\b(sum|summ|amount|total|uzs|so['’]?m|сумм|итого|оплат|to['’]?lov|jami)\b/i.test(line));
    const amountCandidates = [];
    for (const line of amountLines) {
        for (const token of line.match(/\d[\d\s.,]{0,18}\d|\d/g) || []) {
            const amount = parseMoneyToken(token);
            if (amount !== null && amount >= 100) amountCandidates.push(amount);
        }
    }
    const detectedAmount = amountCandidates.length ? amountCandidates.sort((a, b) => b - a)[0] : null;

    const transactionLine = lines.find(line => /transaction\s*(id|no|number)?|trans\.?\s*id|txn|reference|rrn|operation\s*(id|no|number)?|транзакц|операц|референс|чек\s*(№|no)/i.test(line));
    const transactionMatch = transactionLine?.match(/(?:id|no\.?|№|rrn|txn|reference|референс|операц\w*|транзакц\w*)\D{0,18}([a-z\d][a-z\d_-]{4,39})/i);
    const transactionId = cleanTransactionId(transactionMatch?.[1] || "");

    let transactionDate = null;
    let transactionTimeFound = false;
    let transactionDateTimeText = "";

    const dateTimeMatch = String(text || "").match(
        new RegExp("(20[0-9]{2})[-/.]([0-9]{1,2})[-/.]([0-9]{1,2})(?:[ T,]+([0-9]{1,2}):([0-9]{2})(?::([0-9]{2}))?)?|([0-9]{1,2})[./-]([0-9]{1,2})[./-](20[0-9]{2})(?:[ T]+([0-9]{1,2}):([0-9]{2})(?::([0-9]{2}))?)?")
    );

    if (dateTimeMatch) {
        const year = Number(dateTimeMatch[1] || dateTimeMatch[9]);
        const month = Number(dateTimeMatch[2] || dateTimeMatch[8]);
        const day = Number(dateTimeMatch[3] || dateTimeMatch[7]);
        transactionTimeFound = Boolean(dateTimeMatch[4] || dateTimeMatch[10]);
        const hour = Number(dateTimeMatch[4] || dateTimeMatch[10] || 0);
        const minute = Number(dateTimeMatch[5] || dateTimeMatch[11] || 0);
        const second = Number(dateTimeMatch[6] || dateTimeMatch[12] || 0);
        const candidate = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
        if (candidate.getUTCFullYear() === year && candidate.getUTCMonth() === month - 1 && candidate.getUTCDate() === day) {
            transactionDate = candidate;
            transactionDateTimeText = dateTimeMatch[0];
        }
    }
    const labeledValue = (pattern) => {
        const index = lines.findIndex(line => pattern.test(line));
        if (index < 0) return "";
        const sameLine = lines[index].replace(pattern, "").replace(/^\s*[:#№-]?\s*/, "");
        return (sameLine || lines[index + 1] || "").slice(0, 300).trim();
    };
    const receiver = labeledValue(/(qabul\s*qiluvchi|получатель|recipient|to\s+account)\s*[:#№-]?/i);
    const sender = labeledValue(/(yuboruvchi|отправитель|sender|from\s+account)\s*[:#№-]?/i);
    const senderCardCandidates = String(sender || "").match(/(?:[0-9][\s-]*){12,19}/g) || [];
    const senderCardDigits = senderCardCandidates
        .map(value => value.replace(/[^0-9]/g, ""))
        .find(value => value.length >= 12 && value.length <= 19) || "";
    const senderCardLast4 = senderCardDigits ? senderCardDigits.slice(-4) : "";
    const paymentStatus = lines.find(line => /muvaffaqiyat|success|успешн|completed|paid|оплачен|выполнен/i.test(line))?.slice(0, 80) || "";
    const bankName = lines.find(line => /click|payme|uzum|humo|uzcard|kapitalbank|xalq bank|ipak yo['’]?li|anorbank/i.test(line))?.slice(0, 100) || "";
    const confidenceMatch = String(text || "").match(/__confidence:(\d+(?:\.\d+)?)/);
    const missingFields = [];
    if (detectedAmount === null) missingFields.push("amount");
    if (!transactionId) missingFields.push("transactionId");
    if (!transactionDate) missingFields.push("transactionDate");
    if (!receiver) missingFields.push("receiver");
    if (!paymentStatus) missingFields.push("paymentStatus");

    return { detectedAmount, transactionId, transactionDate, transactionTimeFound, transactionDateTimeText, sender, senderCardLast4, receiver, paymentStatus, bankName, confidence: confidenceMatch ? Number(confidenceMatch[1]) : null, missingFields };
}

function receiverMatchesConfig(text, fields, details) {
    if (!details.cardNumber || !details.cardHolder) return false;
    const compactText = String(text || "").replace(/\D/g, "");
    const lastFour = details.cardNumber.slice(-4);
    const normalizedText = String(text || "").toLocaleLowerCase("uz-UZ").replace(/[^\p{L}\p{N}]/gu, "");
    const normalizedName = details.cardHolder.toLocaleLowerCase("uz-UZ").replace(/[^\p{L}\p{N}]/gu, "");
    const nameMatch = normalizedName.length >= 4 && normalizedText.includes(normalizedName);
    const cardMatch = lastFour.length === 4 && compactText.includes(lastFour);
    const extractedMatch = fields.receiver && (
        fields.receiver.toLocaleLowerCase("uz-UZ").includes(details.cardHolder.toLocaleLowerCase("uz-UZ")) ||
        fields.receiver.replace(/\D/g, "").includes(lastFour)
    );
    return Boolean(nameMatch || cardMatch || extractedMatch);
}

function transactionDateMatches(date, order) {
    if (!date) return false;
    const lowerBound = new Date(order.createdAt.getTime() - 5 * 60 * 1000);
    const upperBound = new Date(order.expiresAt.getTime() + 5 * 60 * 1000);
    return date >= lowerBound && date <= upperBound;
}

function formatOrderId() {
    const date = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
    return `DIA-${date}-${randomUUID().slice(0, 8).toUpperCase()}`;
}

function publicError(res, status, message) {
    return res.status(status).json({ success: false, message });
}

function isDuplicateKey(error) {
    return error?.code === 11000;
}

function getAdminIds() {
    return new Set(configuredPaymentDetails().adminIds.filter(id => mongoose.Types.ObjectId.isValid(id)).map(String));
}

async function expireAwaitingOrders(userId = null) {
    const filter = { status: "awaiting_payment", expiresAt: { $lte: new Date() }, providerStatus: { $ne: "create_unknown" } };
    if (userId) filter.userId = userId;
    await DiamondPaymentOrder.updateMany(filter, {
        $set: { status: "expired" },
        $unset: { activeKey: 1 }
    });
}

async function getOcrWorker() {
    if (!ocrWorkerPromise) {
        const options = {};
        if (process.env.TESSERACT_LANG_PATH) options.langPath = process.env.TESSERACT_LANG_PATH;
        ocrWorkerPromise = createWorker("eng+rus+uzb", 1, options).catch(error => {
            ocrWorkerPromise = null;
            throw error;
        });
    }
    return ocrWorkerPromise;
}

async function runReceiptOcr(orderId, getReceiptBuffer) {
    const order = await DiamondPaymentOrder.findOneAndUpdate({ _id: orderId, status: "receipt_uploaded" }, {
        $set: { status: "processing", ocrStatus: "processing" }
    }, { new: true });
    if (!order || !order.receiptFile?.key) return;
    try {
        const result = await (await getOcrWorker()).recognize(await getReceiptBuffer(order.receiptFile.key));
        const rawText = String(result.data?.text || "").slice(0, 29950);
        // Sender OCR diagnostic: karta raqamlarini maxfiylashtirib chiqarish
        const ocrLines = rawText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        const senderIndexes = ocrLines
            .map((line, index) => /yuboruvchi|отправитель|sender|from account/i.test(line) ? index : -1)
            .filter(index => index >= 0);

        const diagnosticIndexes = new Set();
        for (const index of senderIndexes) {
            for (let i = Math.max(0, index - 1); i <= Math.min(ocrLines.length - 1, index + 4); i++) {
                diagnosticIndexes.add(i);
            }
        }

        for (let i = 0; i < ocrLines.length; i++) {
            if (/karta|card|карта|account|сч[её]т/i.test(ocrLines[i])) {
                diagnosticIndexes.add(i);
                if (i + 1 < ocrLines.length) diagnosticIndexes.add(i + 1);
            }
        }

        const safeOcrLines = [...diagnosticIndexes]
            .sort((a, b) => a - b)
            .map(index => ocrLines[index].replace(/(?:\d[ -]*){7,19}/g, value => {
                const digits = value.replace(/\D/g, "");
                return digits.length >= 7 ? "**** " + digits.slice(-4) : value;
            }));

        console.info("\\n========== SENDER OCR RAW LINES (MASKED) ==========");
        console.info(safeOcrLines.length ? safeOcrLines.join("\\n") : "Yuboruvchi/karta qatorlari topilmadi");
        console.info("==================================================\\n");

        const fields = extractOcrFields(rawText);
        fields.confidence = Number.isFinite(result.data?.confidence) ? Math.max(0, Math.min(100, Number(result.data.confidence))) : null;
        const details = configuredPaymentDetails();
        const amountMatches = fields.detectedAmount === order.requiredAmount;
        const receiverMatches = receiverMatchesConfig(rawText, fields, details);
        const successfulStatusDetected = Boolean(fields.paymentStatus);
        const dateMatches = transactionDateMatches(fields.transactionDate, order);
        const duplicateTransaction = fields.transactionId
            ? Boolean(await DiamondPaymentOrder.exists({ transactionId: fields.transactionId, _id: { $ne: order._id } }))
            : false;
        const warnings = [];
        if (!amountMatches) warnings.push(fields.detectedAmount === null ? "amount_not_read" : fields.detectedAmount < order.requiredAmount ? "underpayment_or_wrong_amount" : "overpayment_or_wrong_amount");
        if (!receiverMatches) warnings.push("recipient_not_confirmed_by_ocr");
        if (!successfulStatusDetected) warnings.push("successful_payment_status_not_read");
        if (!dateMatches) warnings.push("transaction_time_not_confirmed");
        if (duplicateTransaction) warnings.push("duplicate_transaction_id");
        if (fields.confidence !== null && fields.confidence < 45) warnings.push("low_ocr_confidence");
        const missingFields = [...new Set([
            ...fields.missingFields,
            ...(!amountMatches ? ["matchingAmount"] : []),
            ...(!receiverMatches ? ["matchingRecipient"] : []),
            ...(!dateMatches ? ["matchingTransactionTime"] : []),
            ...(duplicateTransaction ? ["uniqueTransactionId"] : [])
        ])];
        const ocrPassed = amountMatches && receiverMatches && successfulStatusDetected && dateMatches && Boolean(fields.transactionId) && !duplicateTransaction;
        const maskSensitive = (value) => {
            const text = String(value || "").trim();
            if (!text) return "TOPILMADI";
            return text.length > 4 ? "***" + text.slice(-4) : "***";
        };

        const diagnosticReasons = [];
        if (!amountMatches) diagnosticReasons.push("Summa mos emas yoki OCR o'qimadi");
        if (!receiverMatches) diagnosticReasons.push("Qabul qiluvchi tasdiqlanmadi");
        if (!fields.sender) diagnosticReasons.push("Yuboruvchi ma'lumoti topilmadi");
        if (!fields.transactionId) diagnosticReasons.push("Tranzaksiya ID topilmadi");
        if (duplicateTransaction) diagnosticReasons.push("Tranzaksiya ID takrorlangan");
        if (!dateMatches) diagnosticReasons.push("Sana yoki vaqt buyurtmaga mos emas");
        if (!successfulStatusDetected) diagnosticReasons.push("Muvaffaqiyatli to'lov holati topilmadi");
        if (fields.confidence !== null && fields.confidence < 45) diagnosticReasons.push("OCR ishonchliligi past");

        console.info("\\n========== DIAMOND RECEIPT OCR ==========\\n");
        console.info("Order:", order.orderId);
        console.info("OCR confidence:", fields.confidence === null ? "Noma'lum" : fields.confidence + "%");
        console.info("\\n[AMOUNT]");
        console.info("Buyurtma:", order.requiredAmount, "UZS");
        console.info("Chekdan o'qildi:", fields.detectedAmount ?? "TOPILMADI", "UZS");
        console.info("Natija:", amountMatches ? "MATCH" : "NOT MATCH");
        console.info("\\n[RECIPIENT]");
        console.info("OCR qabul qiluvchi:", maskSensitive(fields.receiver));
        console.info("Karta/egasi mosligi:", receiverMatches ? "MATCH" : "NOT CONFIRMED");
        console.info("\\n[SENDER]");
        console.info("Yuboruvchi:", maskSensitive(fields.sender));
        console.info("Yuboruvchi karta oxirgi 4 raqami:", fields.senderCardLast4 ? "**** " + fields.senderCardLast4 : "TOPILMADI");
        console.info("\\n[TRANSACTION]");
        console.info("Tranzaksiya ID:", fields.transactionId ? maskSensitive(fields.transactionId) : "TOPILMADI");
        console.info("Takroriy tranzaksiya:", duplicateTransaction ? "HA" : "YO'Q");
        console.info("\\n[DATE/TIME]");
        console.info("Chekdagi sana va vaqt:", fields.transactionDateTimeText || "TOPILMADI");
        console.info("Vaqt aniqlandi:", fields.transactionTimeFound ? "HA" : "YO'Q");
        console.info("Aniqlangan sana (UTC):", fields.transactionDate ? fields.transactionDate.toISOString() : "TOPILMADI");
        console.info("Buyurtma vaqtiga mos:", dateMatches ? "HA" : "YO'Q");
        console.info("\\n[PAYMENT STATUS]");
        console.info("Chekdagi holat:", fields.paymentStatus || "TOPILMADI");
        console.info("\\n[FINAL RESULT]");
        console.info("OCR:", ocrPassed ? "PASSED" : "REVIEW");
        console.info("Sabablar:", diagnosticReasons.length ? diagnosticReasons : ["OCR maydonlari mos"]);
        console.info("Bank tushumi: MUSTAQIL TEKSHIRILMAGAN");
        console.info("Chek haqiqiyligi: OCR orqali tasdiqlanmaydi");
        console.info("==========================================\\n");

        const ocrResult = {
            rawText,
            detectedAmount: fields.detectedAmount,
            transactionId: fields.transactionId,
            transactionDate: fields.transactionDate,
            sender: fields.sender,
            receiver: fields.receiver,
            paymentStatus: fields.paymentStatus,
            bankName: fields.bankName,
            confidence: fields.confidence,
            amountMatches,
            receiverMatches,
            successfulStatusDetected,
            transactionDateMatches: dateMatches,
            duplicateTransaction,
            missingFields,
            warnings,
            processedAt: new Date()
        };
        const update = {
            status: "pending_verification",
            ocrStatus: ocrPassed ? "passed" : "review",
            ocrResult,
            detectedAmount: fields.detectedAmount,
            transactionDate: fields.transactionDate,
            sender: fields.sender,
            receiver: fields.receiver,
            bankVerificationStatus: "unavailable"
        };
        if (fields.transactionId && !duplicateTransaction) update.transactionId = fields.transactionId;
        await DiamondPaymentOrder.updateOne({ _id: order._id, status: "processing" }, { $set: update });
    } catch (error) {
        console.error("[DIAMOND PAYMENT] Receipt OCR failed:", error?.name || "Error");
        await DiamondPaymentOrder.updateOne({ _id: order._id, status: "processing" }, {
            $set: {
                status: "pending_verification",
                ocrStatus: "failed",
                bankVerificationStatus: "unavailable",
                ocrResult: {
                    rawText: "",
                    missingFields: ["ocr"],
                    warnings: ["ocr_failed_admin_review_required"],
                    processedAt: new Date()
                }
            }
        });
    }
}

export function createDiamondPaymentRouter({ requireAuth, getR2Client, io, schedulePushNotification }) {
    const router = express.Router();
    const upload = multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: RECEIPT_MAX_BYTES, files: 1, fields: 0, parts: 1 },
        fileFilter(req, file, callback) {
            const allowed = new Set(["image/jpeg", "image/png"]);
            if (file.fieldname !== "receipt" || !allowed.has(file.mimetype)) {
                return callback(new Error("Chek faqat JPG, JPEG yoki PNG rasm bo‘lishi kerak."));
            }
            callback(null, true);
        }
    });
    const orderLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });
    const receiptLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 8, standardHeaders: true, legacyHeaders: false });
    const adminLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false });


    // Hamyon to'lovini faqat bir marta balansga o'tkazish.
    async function creditHamyonOrder(order, paymentId, amount) {
        const session = await mongoose.startSession();
        let paidOrder = null;
        let balanceAfter = null;

        try {
            await session.withTransaction(async () => {
                const current = await DiamondPaymentOrder.findById(order._id).session(session);
                if (!current) throw new Error("ORDER_NOT_FOUND");

                if (current.creditedAt) {
                    paidOrder = current;
                    return;
                }

                if (
                    current.paymentProvider !== "hamyon" ||
                    current.providerPaymentId !== paymentId ||
                    current.orderId !== order.orderId ||
                    current.requiredAmount !== amount
                ) {
                    throw new Error("PAYMENT_MISMATCH");
                }

                const now = new Date();

                paidOrder = await DiamondPaymentOrder.findOneAndUpdate(
                    {
                        _id: current._id,
                        creditedAt: null,
                        status: { $ne: "paid" }
                    },
                    {
                        $set: {
                            status: "paid",
                            providerStatus: "paid",
                            providerPaidAt: now,
                            bankVerificationStatus: "verified_api",
                            verifiedAt: now,
                            creditedAt: now,
                            detectedAmount: amount
                        },
                        $unset: { activeKey: 1 }
                    },
                    { new: true, session }
                );

                if (!paidOrder) {
                    const alreadyPaid = await DiamondPaymentOrder.findById(current._id).session(session);
                    if (alreadyPaid?.creditedAt) {
                        paidOrder = alreadyPaid;
                        return;
                    }
                    throw new Error("ORDER_NOT_CREDITABLE");
                }

                const wallet = await Wallet.findOneAndUpdate(
                    { userId: current.userId },
                    { $inc: { balance: current.diamonds } },
                    { new: true, upsert: true, setDefaultsOnInsert: true, session }
                );

                balanceAfter = Number(Number(wallet.balance).toFixed(1));

                await WalletTransaction.create([{
                    userId: current.userId,
                    type: "credit",
                    amount: current.diamonds,
                    balanceAfter,
                    idempotencyKey: `diamond-payment:${current._id}`,
                    referenceType: "diamond_purchase",
                    referenceId: current._id,
                    description: `${current.diamonds} olmos xaridi (${current.orderId})`,
                    metadata: {
                        orderId: current.orderId,
                        requiredAmount: current.requiredAmount,
                        currency: "UZS",
                        provider: "hamyon",
                        paymentId
                    }
                }], { session });
            });
        } finally {
            await session.endSession();
        }

        if (balanceAfter !== null && paidOrder?.userId) {
            io?.to(`user:${String(paidOrder.userId)}`).emit("wallet:updated", {
                balance: balanceAfter,
                reason: "diamond_purchase"
            });

            schedulePushNotification?.(
                paidOrder.userId,
                null,
                "Olmoslar hisobga tushdi",
                `${paidOrder.diamonds} olmos balansingizga qo'shildi.`
            );
        }

        return { order: paidOrder, balanceAfter };
    }

    // HAMYON_CALLBACK_HANDLER
    // Provider callback: autentifikatsiyasiz, lekin MD5 imzosi bilan tekshiriladi.
    router.post("/hamyon/callback", async (req, res) => {
        try {
            const shopId = String(req.body?.shop_id || "");
            const paymentId = String(req.body?.payment_id || "");
            const amountText = String(req.body?.amount ?? "");
            const status = String(req.body?.status || "");
            const sign = String(req.body?.sign || "").toLowerCase();
            const orderId = String(req.body?.order_id || "");
            const shopKey = String(process.env.HAMYON_SHOP_KEY || "");
            const expectedShopId = String(process.env.HAMYON_SHOP_ID || "");

            if (!shopKey || !expectedShopId || !paymentId || !orderId || !amountText || !sign) {
                return res.status(400).send("invalid");
            }

            const expectedSign = createHash("md5")
                .update(shopId + paymentId + amountText + shopKey)
                .digest("hex");

            const supplied = Buffer.from(sign, "utf8");
            const expected = Buffer.from(expectedSign, "utf8");

            if (
                shopId !== expectedShopId ||
                supplied.length !== expected.length ||
                !timingSafeEqual(supplied, expected)
            ) {
                return res.status(400).send("invalid");
            }

            const amount = Number(amountText);
            if (!Number.isSafeInteger(amount) || amount <= 0) {
                return res.status(400).send("invalid");
            }

            const order = await DiamondPaymentOrder.findOne({
                orderId,
                providerPaymentId: paymentId,
                paymentProvider: "hamyon"
            });

            if (!order || order.requiredAmount !== amount) {
                return res.status(400).send("order_mismatch");
            }

            if (status === "prepare") {
                if (!order.creditedAt) {
                    await DiamondPaymentOrder.updateOne(
                        { _id: order._id, creditedAt: null },
                        { $set: { providerStatus: "prepare" } }
                    );
                }
                return res.status(200).send("ok");
            }

            if (["cancel", "cancelled", "canceled", "expired"].includes(status)) {
                if (!order.creditedAt) {
                    await DiamondPaymentOrder.updateOne(
                        { _id: order._id, creditedAt: null, status: { $ne: "paid" } },
                        {
                            $set: { providerStatus: "cancel", status: "cancelled", cancelledAt: new Date() },
                            $unset: { activeKey: 1 }
                        }
                    );
                }
                return res.status(200).send("ok");
            }

            if (status !== "paid") return res.status(400).send("unknown_status");

            await creditHamyonOrder(order, paymentId, amount);
            return res.status(200).send("ok");
        } catch (error) {
            console.error("[HAMYON CALLBACK]", error?.message || "callback_error");
            return res.status(500).send("retry");
        }
    });

    router.use(requireAuth);

    function isAdmin(req) {
        return getAdminIds().has(String(req.user?._id));
    }

    function requireAdmin(req, res, next) {
        if (!isAdmin(req)) return publicError(res, 403, "Bu bo‘lim administratorlar uchun.");
        next();
    }

    function getBucket() {
        const bucket = process.env.DEFAULT_BUCKET;
        if (!bucket) throw new Error("PAYMENT_STORAGE_NOT_CONFIGURED");
        return bucket;
    }

    async function getReceiptBuffer(key) {
        const command = new GetObjectCommand({ Bucket: getBucket(), Key: key });
        const response = await getR2Client().send(command);
        const chunks = [];
        for await (const chunk of response.Body) chunks.push(Buffer.from(chunk));
        return Buffer.concat(chunks);
    }

    function assertReady(res) {
        const details = configuredPaymentDetails();
        if (!details.enabled) {
            publicError(res, 503, "Olmos xaridi hozircha sozlanmagan. To‘lov rekvizitlari, saqlash va admin ro‘yxatini sozlang.");
            return null;
        }
        return details;
    }

    router.get("/config", async (req, res) => {
        const details = configuredPaymentDetails();
        const hamyonReady = Boolean(
            process.env.HAMYON_SHOP_ID &&
            process.env.HAMYON_SHOP_KEY
        );

        res.json({
            success: true,
            enabled: hamyonReady,
            pricePerDiamond: DIAMOND_PRICE_UZS,
            minDiamonds: MIN_DIAMONDS,
            maxDiamonds: MAX_DIAMONDS,
            currency: "UZS",
            orderLifetimeSeconds: 300,
            paymentMethod: "hamyon_api",
            bankApiAvailable: hamyonReady,
            receiptUploadAvailable: Boolean(details.storageReady),
            cardNumber: "",
            cardHolder: "HamyonAPI"
        });
    });

    router.post("/orders", orderLimiter, async (req, res) => {
        const details = configuredPaymentDetails();
        const shopId = String(process.env.HAMYON_SHOP_ID || "").trim();
        const shopKey = String(process.env.HAMYON_SHOP_KEY || "").trim();

        if (!shopId || !shopKey) {
            return publicError(res, 503, "HamyonAPI sozlamalari to‘liq sozlanmagan.");
        }

        if (!Number.isFinite(Number(req.user.age)) || Number(req.user.age) < 18) {
            return publicError(res, 403, "Olmos xaridi 18 yosh va undan kattalar uchun.");
        }

        const diamonds = req.body?.diamonds;
        if (!Number.isSafeInteger(diamonds) || diamonds < MIN_DIAMONDS || diamonds > MAX_DIAMONDS) {
            return publicError(res, 400, `Olmos miqdori ${MIN_DIAMONDS} dan ${MAX_DIAMONDS} gacha butun son bo‘lishi kerak.`);
        }

        await expireAwaitingOrders(req.user._id);

        const existing = await DiamondPaymentOrder.findOne({
            userId: req.user._id,
            activeKey: req.user._id,
            status: { $in: ACTIVE_STATUSES }
        });

        if (existing) {
            if (existing.paymentProvider === "hamyon" && existing.providerPaymentId) {
                return res.json({
                    success: true,
                    reused: true,
                    order: toPublicOrder(existing),
                    serverNow: new Date()
                });
            }

            return publicError(res, 409, "Faol buyurtmangiz mavjud. Avval uni yakunlang yoki bekor qiling.");
        }

        const order = new DiamondPaymentOrder({
            orderId: formatOrderId(),
            userId: req.user._id,
            activeKey: req.user._id,
            diamonds,
            pricePerDiamond: DIAMOND_PRICE_UZS,
            requiredAmount: diamonds * DIAMOND_PRICE_UZS,
            currency: "UZS",
            status: "awaiting_payment",
            paymentProvider: "hamyon",
            providerStatus: "creating",
            expiresAt: new Date(Date.now() + 5 * 60 * 1000),
            bankVerificationStatus: "pending"
        });

        try {
            await order.save();
        } catch (error) {
            if (!isDuplicateKey(error)) throw error;

            const active = await DiamondPaymentOrder.findOne({
                userId: req.user._id,
                activeKey: req.user._id,
                status: { $in: ACTIVE_STATUSES }
            });

            if (active?.providerPaymentId) {
                return res.json({
                    success: true,
                    reused: true,
                    order: toPublicOrder(active),
                    serverNow: new Date()
                });
            }

            return publicError(res, 409, "Buyurtma yaratilyapti. Birozdan keyin qayta urinib ko‘ring.");
        }

        let hamyonPayload = null;
        try {
            const params = new URLSearchParams({
                shop_id: shopId,
                shop_key: shopKey,
                amount: String(order.requiredAmount),
                order_id: order.orderId
            });

            const response = await fetch("https://hamyon-api.uz/payment/create", {
                method: "POST",
                headers: {
                    "Content-Type": "application/x-www-form-urlencoded"
                },
                body: params
            });

            hamyonPayload = await response.json().catch(() => null);
            const payload = hamyonPayload;

            if (!response.ok || !payload?.payment_id || !payload?.card) {
                throw new Error("HAMYON_PAYMENT_CREATE_FAILED");
            }

            const expiresIn = Number(payload.expires_in);
            const expireAt = Number(payload.expire_at);
            const providerExpiresAt = Number.isFinite(expireAt) && expireAt > 0
                ? new Date(expireAt * 1000)
                : new Date(Date.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 300) * 1000);

            const updated = await DiamondPaymentOrder.findOneAndUpdate(
                {
                    _id: order._id,
                    providerStatus: "creating",
                    creditedAt: null
                },
                {
                    $set: {
                        providerPaymentId: String(payload.payment_id),
                        providerStatus: "pending",
                        providerCard: String(payload.card).replace(/\D/g, ""),
                        providerExpiresAt,
                        expiresAt: providerExpiresAt
                    }
                },
                { new: true }
            );

            if (!updated) throw new Error("HAMYON_ORDER_UPDATE_FAILED");

            return res.status(201).json({
                success: true,
                reused: false,
                order: toPublicOrder(updated),
                serverNow: new Date()
            });
        } catch (error) {
            if (hamyonPayload?.payment_id) {
                try {
                    const expiresIn = Number(hamyonPayload.expires_in);
                    const expireAt = Number(hamyonPayload.expire_at);

                    const providerExpiresAt =
                        Number.isFinite(expireAt) && expireAt > 0
                            ? new Date(expireAt * 1000)
                            : new Date(
                                Date.now() +
                                (Number.isFinite(expiresIn) && expiresIn > 0
                                    ? expiresIn
                                    : 300) * 1000
                            );

                    const saved = await DiamondPaymentOrder.findOneAndUpdate(
                        {
                            _id: order._id,
                            providerStatus: "creating",
                            creditedAt: null
                        },
                        {
                            $set: {
                                providerPaymentId: String(hamyonPayload.payment_id),
                                providerStatus: "pending",
                                providerCard: String(hamyonPayload.card || "").replace(/\D/g, ""),
                                providerExpiresAt,
                                expiresAt: providerExpiresAt
                            }
                        },
                        { new: true }
                    );

                    if (saved) {
                        return res.status(201).json({
                            success: true,
                            reused: false,
                            order: toPublicOrder(saved),
                            serverNow: new Date()
                        });
                    }
                } catch (saveError) {
                    console.error("[HAMYON CREATE SAVE]", saveError?.message || "payment_save_failed");
                }
            }

            await DiamondPaymentOrder.updateOne(
                {
                    _id: order._id,
                    creditedAt: null,
                    providerPaymentId: { $exists: false }
                },
                {
                    $set: { providerStatus: "create_unknown" }
                }
            );

            console.error("[HAMYON CREATE]", error?.message || "payment_create_unknown");

            return publicError(
                res,
                502,
                "To‘lov yaratish natijasi noma’lum. Buyurtma holatini tekshiring."
            );
        }
    });

    router.get("/active", async (req, res) => {
        await expireAwaitingOrders(req.user._id);
        const order = await DiamondPaymentOrder.findOne({
            userId: req.user._id,
            activeKey: req.user._id,
            status: { $in: ACTIVE_STATUSES }
        }).sort({ createdAt: -1 });
        res.json({ success: true, order: toPublicOrder(order), serverNow: new Date() });
    });

    router.get("/orders/:orderId", async (req, res) => {
        const order = await DiamondPaymentOrder.findOne({ orderId: req.params.orderId, userId: req.user._id });
        if (!order) return publicError(res, 404, "Buyurtma topilmadi.");
        if (order.status === "awaiting_payment" && order.expiresAt <= new Date()) {
            await expireAwaitingOrders(req.user._id);
            await order.reload?.();
            order.status = "expired";
        }
        res.json({ success: true, order: toPublicOrder(order), serverNow: new Date() });
    });

    router.post("/orders/:orderId/receipt", receiptLimiter, upload.single("receipt"), async (req, res) => {
        if (!req.file) return publicError(res, 400, "Chek rasmini tanlang.");
        const order = await DiamondPaymentOrder.findOne({ orderId: req.params.orderId, userId: req.user._id });
        if (!order) return publicError(res, 404, "Buyurtma topilmadi.");
        if (order.status !== "awaiting_payment" || order.expiresAt <= new Date()) {
            if (order.status === "awaiting_payment") await expireAwaitingOrders(req.user._id);
            return publicError(res, 409, order.status === "cancelled" ? "Bekor qilingan buyurtmaga chek yuklab bo‘lmaydi." : "Buyurtma faol emas yoki muddati tugagan.");
        }
        const updated = await DiamondPaymentOrder.findOneAndUpdate({
            _id: order._id,
            userId: req.user._id,
            activeKey: req.user._id,
            status: "awaiting_payment",
            expiresAt: { $gt: new Date() },
            receiptFile: { $exists: false }
        }, { $set: { status: "processing", ocrStatus: "processing" } }, { new: true });
        if (!updated) return publicError(res, 409, "Bu buyurtmaga chek allaqachon yuklangan yoki holati o‘zgargan.");

        let objectKey = "";
        try {
            const image = await sharp(req.file.buffer, { limitInputPixels: 20_000_000 }).rotate().metadata();
            if (!image.width || !image.height || !["jpeg", "png"].includes(image.format)) {
                throw Object.assign(new Error("Chek faqat haqiqiy JPG yoki PNG rasm bo‘lishi kerak."), { status: 400 });
            }
            const sanitizedImage = await sharp(req.file.buffer, { limitInputPixels: 20_000_000 })
                .rotate()
                .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
                .jpeg({ quality: 88, mozjpeg: true })
                .toBuffer();
            const sha256 = createHash("sha256").update(sanitizedImage).digest("hex");
            if (await DiamondPaymentOrder.exists({ receiptSha256: sha256 })) {
                await DiamondPaymentOrder.updateOne({ _id: order._id, status: "processing" }, { $set: { status: "awaiting_payment", ocrStatus: "not_started" } });
                return publicError(res, 409, "Bu chek avval boshqa buyurtmaga yuborilgan.");
            }
            objectKey = `diamond-payment-receipts/${order._id}/${randomUUID()}.jpg`;
            await getR2Client().send(new PutObjectCommand({
                Bucket: getBucket(),
                Key: objectKey,
                Body: sanitizedImage,
                ContentType: "image/jpeg",
                CacheControl: "private, no-store",
                Metadata: { order: String(order._id), sha256 }
            }));
            await DiamondPaymentOrder.updateOne({ _id: order._id, status: "processing" }, {
                $set: {
                    status: "receipt_uploaded",
                    receiptFile: { key: objectKey, contentType: "image/jpeg", size: sanitizedImage.length, sha256, uploadedAt: new Date() },
                    receiptSha256: sha256,
                    ocrStatus: "processing"
                }
            });
            const task = runReceiptOcr(order._id, getReceiptBuffer);
            if (process.env.VERCEL) {
                try { waitUntil(task); } catch (_) { task.catch(() => {}); }
            } else task.catch(() => {});
            return res.status(202).json({ success: true, message: "Chek olindi. OCR tekshiruvi boshlandi; bu bank tushumi tasdig‘i emas.", order: toPublicOrder(await DiamondPaymentOrder.findById(order._id)), serverNow: new Date() });
        } catch (error) {
            if (objectKey) {
                try { await getR2Client().send(new DeleteObjectCommand({ Bucket: getBucket(), Key: objectKey })); } catch (_) {}
            }
            await DiamondPaymentOrder.updateOne({ _id: order._id, status: "processing", receiptFile: { $exists: false } }, { $set: { status: "awaiting_payment", ocrStatus: "not_started" } });
            if (error?.code === 11000) return publicError(res, 409, "Bu chek yoki tranzaksiya boshqa buyurtmada ishlatilgan.");
            if (error?.status === 400) return publicError(res, 400, error.message);
            if (error?.message === "PAYMENT_STORAGE_NOT_CONFIGURED") return publicError(res, 503, "Chek saqlash xizmati sozlanmagan.");
            console.error("[DIAMOND PAYMENT] Receipt upload failed:", error?.name || "Error");
            return publicError(res, 500, "Chekni saqlab bo‘lmadi. Birozdan keyin qayta urinib ko‘ring.");
        }
    });

    router.post("/orders/:orderId/cancel", orderLimiter, async (req, res) => {
        const order = await DiamondPaymentOrder.findOne({
            orderId: req.params.orderId,
            userId: req.user._id
        });

        if (!order) return publicError(res, 404, "Buyurtma topilmadi.");

        if (!["awaiting_payment", "receipt_uploaded", "processing", "pending_verification"].includes(order.status)) {
            return publicError(res, 409, "Buyurtmani bu holatda bekor qilib bo‘lmaydi.");
        }

        // HamyonAPI buyurtmasi: avval provayderdan haqiqiy holatni so'rash.
        if (order.paymentProvider === "hamyon") {
            const shopKey = String(process.env.HAMYON_SHOP_KEY || "");

            if (!shopKey || !order.providerPaymentId) {
                const now = new Date();
                const updated = await DiamondPaymentOrder.findOneAndUpdate(
                    {
                        _id: order._id,
                        userId: req.user._id,
                        creditedAt: null,
                        status: { $in: ["awaiting_payment", "receipt_uploaded", "processing", "pending_verification"] }
                    },
                    {
                        $set: {
                            status: "cancelled",
                            providerStatus: "cancel",
                            cancelledAt: now
                        },
                        $unset: { activeKey: 1 }
                    },
                    { new: true }
                );

                if (!updated) return publicError(res, 409, "Buyurtma holati o‘zgargan. Holatni qayta yuklang.");

                return res.json({
                    success: true,
                    paid: false,
                    order: toPublicOrder(updated),
                    serverNow: new Date()
                });
            }

            try {
                const params = new URLSearchParams({
                    payment_id: String(order.providerPaymentId),
                    shop_key: shopKey
                });

                const response = await fetch("https://hamyon-api.uz/payment/cancel", {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/x-www-form-urlencoded"
                    },
                    body: params
                });

                const payload = await response.json().catch(() => null);

                if (!response.ok || !payload?.status) {
                    console.error("[HAMYON CANCEL]", "provider_response_invalid", response.status);
                    const now = new Date();
                    const updated = await DiamondPaymentOrder.findOneAndUpdate(
                        {
                            _id: order._id,
                            userId: req.user._id,
                            creditedAt: null,
                            status: { $in: ["awaiting_payment", "receipt_uploaded", "processing", "pending_verification"] }
                        },
                        {
                            $set: { status: "cancelled", providerStatus: "cancel", cancelledAt: now },
                            $unset: { activeKey: 1 }
                        },
                        { new: true }
                    );

                    if (updated) {
                        return res.json({ success: true, paid: false, order: toPublicOrder(updated), serverNow: new Date() });
                    }

                    return publicError(res, 502, "HamyonAPI javobi aniq emas. Buyurtma holatini qayta tekshiring.");
                }

                const providerStatus = String(payload.status || "").trim().toLowerCase();

                // Bekor qilish so'rovi vaqtida to'lov allaqachon amalga oshgan.
                if (providerStatus === "paid") {
                    const result = await creditHamyonOrder(
                        order,
                        String(order.providerPaymentId),
                        Number(order.requiredAmount)
                    );

                    return res.json({
                        success: true,
                        paid: true,
                        order: toPublicOrder(result.order),
                        serverNow: new Date()
                    });
                }

                if (!["cancel", "cancelled", "canceled", "expired"].includes(providerStatus)) {
                    return publicError(res, 409, "HamyonAPI to‘lovni bekor qilganini tasdiqlamadi.");
                }

                const now = new Date();
                const updated = await DiamondPaymentOrder.findOneAndUpdate(
                    {
                        _id: order._id,
                        userId: req.user._id,
                        creditedAt: null,
                        status: { $in: ["awaiting_payment", "receipt_uploaded", "processing", "pending_verification"] }
                    },
                    {
                        $set: {
                            status: "cancelled",
                            providerStatus: "cancel",
                            cancelledAt: now,
                            refundReviewStatus: order.receiptFile?.key ? "manual_review" : "none",
                            adminNote: order.receiptFile?.key
                                ? "Bekor qilishdan oldin chek yuborilgan; pul qaytarilishi alohida tekshirilsin."
                                : ""
                        },
                        $unset: { activeKey: 1 }
                    },
                    { new: true }
                );

                if (updated) {
                    return res.json({
                        success: true,
                        paid: false,
                        order: toPublicOrder(updated),
                        serverNow: new Date()
                    });
                }

                // Callback ayni paytda paid qilib ulgurgan bo'lishi mumkin.
                const latest = await DiamondPaymentOrder.findById(order._id);

                if (latest?.creditedAt) {
                    return res.json({
                        success: true,
                        paid: true,
                        order: toPublicOrder(latest),
                        serverNow: new Date()
                    });
                }

                return publicError(res, 409, "Buyurtma holati o‘zgargan. Holatni qayta yuklang.");
            } catch (error) {
                console.error("[HAMYON CANCEL]", error?.message || "cancel_error");
                const now = new Date();
                const updated = await DiamondPaymentOrder.findOneAndUpdate(
                    {
                        _id: order._id,
                        userId: req.user._id,
                        creditedAt: null,
                        status: { $in: ["awaiting_payment", "receipt_uploaded", "processing", "pending_verification"] }
                    },
                    {
                        $set: { status: "cancelled", providerStatus: "cancel", cancelledAt: now },
                        $unset: { activeKey: 1 }
                    },
                    { new: true }
                );

                if (updated) {
                    return res.json({ success: true, paid: false, order: toPublicOrder(updated), serverNow: new Date() });
                }

                return publicError(res, 502, "HamyonAPI bilan bog‘lanib bo‘lmadi. Buyurtma holatini qayta tekshiring.");
            }
        }

        // Manual to'lovlar uchun avvalgi bekor qilish tartibi saqlanadi.
        const now = new Date();
        const updated = await DiamondPaymentOrder.findOneAndUpdate({
            _id: order._id,
            userId: req.user._id,
            status: { $in: ["awaiting_payment", "receipt_uploaded", "processing", "pending_verification"] },
            creditedAt: null
        }, {
            $set: {
                status: "cancelled",
                cancelledAt: now,
                refundReviewStatus: order.receiptFile?.key ? "manual_review" : "none",
                adminNote: order.receiptFile?.key
                    ? "Bekor qilishdan oldin chek yuborilgan; pul qaytarilishi alohida tekshirilsin."
                    : ""
            },
            $unset: { activeKey: 1 }
        }, { new: true });

        if (!updated) return publicError(res, 409, "Buyurtma holati o‘zgargan. Holatni qayta yuklang.");

        res.json({ success: true, order: toPublicOrder(updated), serverNow: new Date() });
    });

    router.get("/orders/:orderId/receipt", async (req, res) => {
        const order = await DiamondPaymentOrder.findOne({ orderId: req.params.orderId }).select("userId receiptFile").lean();
        if (!order?.receiptFile?.key) return publicError(res, 404, "Chek topilmadi.");
        if (String(order.userId) !== String(req.user._id) && !isAdmin(req)) return publicError(res, 403, "Chekni ko‘rishga ruxsat yo‘q.");
        try {
            const url = await getSignedUrl(getR2Client(), new GetObjectCommand({
                Bucket: getBucket(),
                Key: order.receiptFile.key,
                ResponseContentType: "image/jpeg",
                ResponseCacheControl: "private, no-store"
            }), { expiresIn: 120 });
            res.json({ success: true, url, expiresIn: 120 });
        } catch (error) {
            console.error("[DIAMOND PAYMENT] Signed receipt URL failed:", error?.name || "Error");
            publicError(res, 503, "Chek rasmini hozir ochib bo‘lmadi.");
        }
    });

    // Admin-only endpoints use a server configured MongoDB ID allowlist.
    router.get("/admin/orders", adminLimiter, requireAdmin, async (req, res) => {
        await expireAwaitingOrders();
        const page = Math.max(1, Math.min(10000, Number(req.query.page) || 1));
        const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 30));
        const status = String(req.query.status || "");
        const filter = status ? { status } : {};
        const [orders, total] = await Promise.all([
            DiamondPaymentOrder.find(filter).populate("userId", "name username age").populate("adminId", "name username").sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
            DiamondPaymentOrder.countDocuments(filter)
        ]);
        res.json({ success: true, orders: orders.map(order => toPublicOrder(order, true)), total, page, limit });
    });

    router.post("/admin/orders/:orderId/review", adminLimiter, requireAdmin, async (req, res) => {
        const note = String(req.body?.note || "").trim().slice(0, 1000);
        const order = await DiamondPaymentOrder.findOne({ orderId: req.params.orderId });
        if (!order) return publicError(res, 404, "Buyurtma topilmadi.");
        if (!["pending_verification", "verified"].includes(order.status) || order.creditedAt) return publicError(res, 409, "Buyurtma qo‘shimcha tekshiruvga yuborib bo‘lmaydigan holatda.");
        const session = await mongoose.startSession();
        try {
            await session.withTransaction(async () => {
                await DiamondPaymentOrder.updateOne({ _id: order._id, creditedAt: null }, { $set: { adminId: req.user._id, adminNote: note, status: "pending_verification" } }, { session });
                await DiamondPaymentAdminAudit.create([{ orderId: order._id, adminId: req.user._id, action: "reviewed", note, metadata: { status: order.status } }], { session });
            });
        } finally { await session.endSession(); }
        res.json({ success: true, message: "Buyurtma administrator tekshiruvida qoldirildi." });
    });

    router.post("/admin/orders/:orderId/reject", adminLimiter, requireAdmin, async (req, res) => {
        const note = String(req.body?.note || "").trim().slice(0, 1000);
        if (!note) return publicError(res, 400, "Rad etish sababini yozing.");
        const session = await mongoose.startSession();
        let rejected = null;
        try {
            await session.withTransaction(async () => {
                rejected = await DiamondPaymentOrder.findOneAndUpdate({
                    orderId: req.params.orderId,
                    status: "pending_verification",
                    creditedAt: null
                }, { $set: { status: "rejected", adminId: req.user._id, adminNote: note }, $unset: { activeKey: 1 } }, { new: true, session });
                if (!rejected) throw Object.assign(new Error("ORDER_NOT_REJECTABLE"), { status: 409 });
                await DiamondPaymentAdminAudit.create([{ orderId: rejected._id, adminId: req.user._id, action: "rejected", note }], { session });
            });
        } catch (error) {
            if (error?.status === 409) return publicError(res, 409, "Buyurtma tasdiqlash kutilayotgan holatda emas.");
            throw error;
        } finally { await session.endSession(); }
        if (rejected?.userId) schedulePushNotification?.(rejected.userId, req.user._id, "Olmos to‘lovi", "Chek bo‘yicha administrator qarorini ilovada ko‘ring.");
        res.json({ success: true, order: toPublicOrder(rejected, true) });
    });

    router.post("/admin/orders/:orderId/approve", adminLimiter, requireAdmin, async (req, res) => {
        const transactionId = cleanTransactionId(req.body?.transactionId);
        const verifiedAmount = Number(req.body?.verifiedAmount);
        const note = String(req.body?.note || "").trim().slice(0, 1000);
        if (req.body?.confirmBankReceived !== true) return publicError(res, 400, "Bank hisobiga haqiqiy tushum tekshirilganini tasdiqlang.");
        if (!Number.isSafeInteger(verifiedAmount) || !transactionId) return publicError(res, 400, "Tekshirilgan summa va tranzaksiya ID kiriting.");
        const session = await mongoose.startSession();
        let paid = null;
        let balanceAfter = null;
        try {
            await session.withTransaction(async () => {
                const current = await DiamondPaymentOrder.findOne({ orderId: req.params.orderId }).session(session);
                if (!current) throw Object.assign(new Error("ORDER_NOT_FOUND"), { status: 404 });
                if (current.paymentProvider === "hamyon") {
                    throw Object.assign(
                        new Error("HAMYON_AUTO_VERIFICATION_ONLY"),
                        { status: 409 }
                    );
                }

                if (current.status !== "pending_verification" || !current.receiptFile?.key || current.creditedAt) {
                    throw Object.assign(new Error("ORDER_NOT_APPROVABLE"), { status: 409 });
                }
                if (verifiedAmount !== current.requiredAmount) throw Object.assign(new Error("AMOUNT_MISMATCH"), { status: 400 });
                if (current.ocrResult?.duplicateTransaction) throw Object.assign(new Error("DUPLICATE_TRANSACTION"), { status: 409 });
                const now = new Date();
                paid = await DiamondPaymentOrder.findOneAndUpdate({ _id: current._id, status: "pending_verification", creditedAt: null }, {
                    $set: {
                        status: "paid",
                        transactionId,
                        detectedAmount: verifiedAmount,
                        bankVerificationStatus: "verified_manual",
                        verifiedAt: now,
                        creditedAt: now,
                        adminId: req.user._id,
                        adminNote: note
                    },
                    $unset: { activeKey: 1 }
                }, { new: true, session });
                if (!paid) throw Object.assign(new Error("ORDER_NOT_APPROVABLE"), { status: 409 });
                const wallet = await Wallet.findOneAndUpdate(
                    { userId: current.userId },
                    { $inc: { balance: current.diamonds } },
                    { new: true, upsert: true, setDefaultsOnInsert: true, session }
                );
                balanceAfter = Number(Number(wallet.balance).toFixed(1));
                await WalletTransaction.create([{
                    userId: current.userId,
                    type: "credit",
                    amount: current.diamonds,
                    balanceAfter,
                    idempotencyKey: `diamond-payment:${current._id}`,
                    referenceType: "diamond_purchase",
                    referenceId: current._id,
                    description: `${current.diamonds} olmos xaridi (${current.orderId})`,
                    metadata: { orderId: current.orderId, requiredAmount: current.requiredAmount, currency: "UZS", adminId: String(req.user._id) }
                }], { session });
                await DiamondPaymentAdminAudit.create([{
                    orderId: current._id,
                    adminId: req.user._id,
                    action: "approved",
                    note,
                    metadata: { verifiedAmount, transactionId, bankVerificationStatus: "verified_manual", diamonds: current.diamonds }
                }], { session });
            });
        } catch (error) {
            if (isDuplicateKey(error)) return publicError(res, 409, "Ushbu tranzaksiya ID yoki buyurtma oldin ishlatilgan.");
            if (error?.status === 404) return publicError(res, 404, "Buyurtma topilmadi.");
            if (error?.status === 400) return publicError(res, 400, "Bankda tekshirilgan summa buyurtmadagi summaga teng bo‘lishi kerak.");
            if (error?.status === 409) return publicError(res, 409, "Buyurtma tasdiqlashga tayyor emas yoki tranzaksiya takroriy.");
            throw error;
        } finally { await session.endSession(); }
        io?.to(`user:${String(paid.userId)}`).emit("wallet:updated", { balance: balanceAfter, reason: "diamond_purchase" });
        schedulePushNotification?.(paid.userId, req.user._id, "Olmoslar hisobga tushdi", `${paid.diamonds} olmos balansingizga qo‘shildi.`);
        res.json({ success: true, order: toPublicOrder(paid, true), wallet: { balance: balanceAfter, currency: "diamond" } });
    });

    router.use((error, req, res, next) => {
        if (error instanceof multer.MulterError) {
            const message = error.code === "LIMIT_FILE_SIZE" ? "Chek hajmi 4 MB dan oshmasligi kerak." : "Chek fayli qabul qilinmadi.";
            return publicError(res, 400, message);
        }
        if (error?.status && error.status < 500) return publicError(res, error.status, error.message);
        console.error("[DIAMOND PAYMENT] Route error:", error?.name || "Error");
        publicError(res, 500, "To‘lov so‘rovini bajarib bo‘lmadi.");
    });

    return router;
}

export const diamondPaymentConfig = Object.freeze({ DIAMOND_PRICE_UZS, MIN_DIAMONDS, MAX_DIAMONDS, ORDER_LIFETIME_MS, RECEIPT_MAX_BYTES, ACTIVE_STATUSES, parseMoneyToken, extractOcrFields });
