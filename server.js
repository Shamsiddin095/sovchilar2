
"use strict";

import "dotenv/config";

import express from "express";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import multer from "multer";
import sharp from "sharp";
import sanitizeHtml from "sanitize-html";
import { Server } from "socket.io";
import { createAdapter } from "@socket.io/mongo-adapter";
import { waitUntil } from "@vercel/functions";
import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import { randomUUID, randomBytes, randomInt, createHash, timingSafeEqual } from "node:crypto";
import { S3Client, PutObjectCommand, HeadObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import { createLiveRoomsService } from "./modules/live-rooms/live-rooms.service.js";
import { createLiveRoomsRouter } from "./modules/live-rooms/live-rooms.routes.js";
import { attachLiveRoomSockets } from "./modules/live-rooms/live-rooms.socket.js";
import { Wallet, WalletTransaction } from "./modules/live-rooms/wallet.model.js";
import { createDiamondPaymentRouter } from "./modules/diamond-payment.routes.js";
import { PlatformRevenue } from "./modules/live-rooms/platform-revenue.model.js";
import { RoomType, seedDefaultRoomTypes } from "./modules/live-rooms/room-type.model.js";
import { seedPermanentLiveRooms } from "./modules/live-rooms/live-rooms.catalog.js";
import { LiveRoom, LiveRoomParticipant, LiveRoomJoinRequest, LiveRoomInvitation } from "./modules/live-rooms/live-rooms.model.js";
import { deleteLiveKitRoomIfExists } from "./modules/live-rooms/livekit-cleanup.js";

// ES Module uchun __dirname muqobili
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);


// ======================================================
// 1. CONFIGURATION
// ======================================================

const app = express();
app.set("trust proxy", 1);
const server = http.createServer(app);

const PORT = Number(process.env.PORT) || 5000;
const MONGO_URI = process.env.MONGO_URI;
const DB_NAME = process.env.DB_NAME || "chat";
const JWT_SECRET = process.env.JWT_SECRET;

let firebaseServiceAccount = null;
try {
    firebaseServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT
        ? JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)
        : null;
} catch (error) {
    console.error("[FCM] FIREBASE_SERVICE_ACCOUNT JSON noto'g'ri:", error.message);
}

let firebaseApp = null;
let firebaseMessaging = null;
try {
    firebaseApp = firebaseServiceAccount
        ? (getApps().length
            ? getApps()[0]
            : initializeApp({ credential: cert(firebaseServiceAccount) }))
        : null;
    firebaseMessaging = firebaseApp ? getMessaging(firebaseApp) : null;
} catch (error) {
    console.error("[FCM] Firebase Admin ishga tushmadi:", error.message);
}

if (!firebaseMessaging) {
    console.error("[FCM] Push o'chirilgan: FIREBASE_SERVICE_ACCOUNT sozlamasini tekshiring.");
} else {
    console.log("[FCM] Firebase Admin tayyor:", firebaseServiceAccount?.project_id || "project_id noma'lum");
}

if (!MONGO_URI) {
    throw new Error("XATO: MONGO_URI environment variable mavjud emas.");
}

if (!JWT_SECRET || JWT_SECRET.length < 32) {
    throw new Error("XATO: JWT_SECRET kamida 32 belgidan iborat bo'lishi kerak.");
}
// ======================================================
// MONGODB CONNECTION — LOCAL + VERCEL
// ======================================================
// CLOUDFLARE R2 — PRIVATE VIDEO STORAGE
// ======================================================

let r2Client = null;

function getR2Client() {
    const endpoint = process.env.CLOUDFLARE_R2_URL;
    const accessKeyId = process.env.ACCESS_KEY_ID;
    const secretAccessKey = process.env.SECRET_ACCESS_KEY;
    const bucket = process.env.DEFAULT_BUCKET;

    console.log("[R2 ENV CHECK]", {
        CLOUDFLARE_R2_URL: Boolean(endpoint),
        ACCESS_KEY_ID: Boolean(accessKeyId),
        SECRET_ACCESS_KEY: Boolean(secretAccessKey),
        DEFAULT_BUCKET: Boolean(bucket),
        VERCEL: Boolean(process.env.VERCEL)
    });

    if (!endpoint || !accessKeyId || !secretAccessKey || !bucket) {
        throw new Error("R2_CONFIG_MISSING");
    }

    if (!r2Client) {
        r2Client = new S3Client({
            region: "auto",
            endpoint,
            credentials: { accessKeyId, secretAccessKey }
        });
    }

    return r2Client;
}


// ======================================================

let dbConnectionPromise = null;

async function connectDB() {
    if (mongoose.connection.readyState === 1) {
        await configureSocketMongoAdapter();
        return mongoose.connection;
    }

    if (!dbConnectionPromise) {
        dbConnectionPromise = mongoose.connect(MONGO_URI, {
            dbName: DB_NAME,
            serverSelectionTimeoutMS: 10000,
            maxPoolSize: 10,
            minPoolSize: 0,
            maxIdleTimeMS: 30000
        }).then(async connection => {
            await configureSocketMongoAdapter();
            return connection;
        }).catch(error => {
            dbConnectionPromise = null;
            throw error;
        });
    }

    return dbConnectionPromise;
}

let roomCatalogSeedPromise = null;

async function ensureRoomCatalog() {
    if (!roomCatalogSeedPromise) {
        roomCatalogSeedPromise = (async () => {
            await seedDefaultRoomTypes();
            const result = await seedPermanentLiveRooms();
            console.log(`[LIVE ROOMS] Doimiy xona katalogi tayyor: ${result.total} ta xona.`);
            return result;
        })().catch(error => {
            roomCatalogSeedPromise = null;
            throw error;
        });
    }

    return roomCatalogSeedPromise;
}

const FRONTEND_ORIGIN = [
    ...(process.env.FRONTEND_ORIGIN || "http://127.0.0.1:5000")
        .split(",")
        .map(value => value.trim()),
    "https://localhost",
    "http://127.0.0.1:5500",

];
const IS_PRODUCTION =
    process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);

const COOKIE_NAME = "muloq_token";
const DEVICE_COOKIE_NAME = "chatme_device";
const TOKEN_EXPIRES_IN = "7d";
const COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const DEVICE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60 * 1000;

const io = new Server(server, {
    cors: {
        origin: FRONTEND_ORIGIN,
        credentials: true
    },
    // Presence tezroq yangilanishi uchun default 25s/20s dan qisqaroq.
    pingInterval: 15000,
    pingTimeout: 15000,
    connectTimeout: 20000
});

let socketMongoAdapterEnabled = false;
let socketMongoAdapterUnsupported = false;
let socketMongoAdapterPromise = null;

async function configureSocketMongoAdapter() {
    if (socketMongoAdapterEnabled) return true;
    if (socketMongoAdapterUnsupported) return false;
    if (socketMongoAdapterPromise) return socketMongoAdapterPromise;

    socketMongoAdapterPromise = (async () => {
        const db = mongoose.connection.db;
        if (!db) return false;

        // MongoDB change streams faqat replica set/sharded cluster'da ishlaydi.
        const hello = await db.admin().command({ hello: 1 });
        const supportsChangeStreams = Boolean(hello.setName || hello.msg === "isdbgrid");
        if (!supportsChangeStreams) {
            socketMongoAdapterUnsupported = true;
            console.warn("[SOCKET.IO] MongoDB replica set emas. Multi-instance adapter yoqilmadi; Vercel'da barcha socket hodisalari uchun replica set kerak.");
            return false;
        }

        const collection = db.collection("socket.io-adapter-events");
        await collection.createIndex(
            { createdAt: 1 },
            { expireAfterSeconds: 3600, name: "socket_adapter_events_ttl" }
        );

        io.adapter(createAdapter(collection, {
            addCreatedAtField: true,
            requestsTimeout: 5000,
            heartbeatInterval: 5000,
            heartbeatTimeout: 15000
        }));

        socketMongoAdapterEnabled = true;
        console.log("[SOCKET.IO] MongoDB multi-instance adapter yoqildi.");
        return true;
    })().catch(error => {
        console.error("[SOCKET.IO] MongoDB adapter xatosi; lokal adapterda davom etiladi:", error.message);
        return false;
    }).finally(() => {
        socketMongoAdapterPromise = null;
    });

    return socketMongoAdapterPromise;
}

// ======================================================
// 2. MIDDLEWARE
// ======================================================

app.use(helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" }
}));

app.use(cors({
    origin(origin, callback) {
        // Serverdan-serverga yuborilgan so'rovlarga ham ruxsat.
        if (!origin || FRONTEND_ORIGIN.includes(origin)) {
            return callback(null, true);
        }

        return callback(new Error("CORS: Bu manbaga ruxsat berilmagan."));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"]
}));

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));
app.use(cookieParser());
// Lokal serverda frontend fayllarini chiqarish.
// Vercel public papkani o'zi CDN orqali xizmat qiladi.
if (!process.env.VERCEL) {
    app.use(express.static(path.join(__dirname, "public")));
}
app.get(["/privacy-policy", "/privacy-policy/"], (req, res) => res.sendFile(path.join(__dirname, "public", "privacy-policy.html")));
app.get(["/terms", "/terms/"], (req, res) => res.sendFile(path.join(__dirname, "public", "terms.html")));
app.get(["/delete-account", "/delete-account/"], (req, res) => res.sendFile(path.join(__dirname, "public", "delete-account.html")));

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Juda ko'p urinish. Birozdan keyin qayta urinib ko'ring."
    }
});

const accountDeletionLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { success: false, message: "Urinishlar soni ko‘p. Bir soatdan keyin qayta urinib ko‘ring." }
});

const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 180,
    standardHeaders: "draft-8",
    legacyHeaders: false
});

app.use("/api", apiLimiter);

// Har bir HTTP so'rovidan oldin MongoDB ulanishini tekshiramiz.
// Faqat API so'rovlari uchun MongoDB ulanishini tekshiramiz.
app.use("/api", (req, res, next) => {
    connectDB()
        .then(() => ensureRoomCatalog())
        .then(() => next())
        .catch(next);
});
const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: 4 * 1024 * 1024
    },
    fileFilter(req, file, callback) {
        if (!file.mimetype || !file.mimetype.startsWith("image/")) {
            return callback(new Error("Faqat rasm fayllarini yuklash mumkin."));
        }

        callback(null, true);
    }
});

const chatUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 4 * 1024 * 1024, files: 1 },
    fileFilter(req, file, callback) {
        if (file.fieldname === "image" && file.mimetype?.startsWith("image/")) {
            return callback(null, true);
        }

        callback(new Error("Chatga faqat rasm faylini yuborish mumkin."));
    }
});

// Rasmni WebP formatiga o'tkazib, hajmini kamaytiramiz.
async function processAvatar(file) {
    if (!file) return null;

    const buffer = await sharp(file.buffer)
        .rotate()
        .resize(700, 700, {
            fit: "inside",
            withoutEnlargement: true
        })
        .webp({ quality: 78 })
        .toBuffer();

    return {
        data: buffer,
        contentType: "image/webp",
        updatedAt: new Date()
    };
}

// ======================================================
// Android WebView uchun oddiy JPEG preview.
app.post(
    "/api/avatar/preview",
    upload.single("avatar"),
    asyncHandler(async (req, res) => {
        if (!req.file) {
            return sendError(res, 400, "Rasm tanlanmagan.");
        }

        const buffer = await sharp(req.file.buffer)
            .rotate()
            .resize(700, 700, {
                fit: "inside",
                withoutEnlargement: true
            })
            .jpeg({
                quality: 85,
                progressive: false
            })
            .toBuffer();

        res.set("Cache-Control", "no-store");
        return res.type("image/jpeg").send(buffer);
    })
);

// 4. HELPERS
// ======================================================

function cleanText(value, maxLength = 300) {
    if (value === undefined || value === null) return "";

    return sanitizeHtml(String(value), {
        allowedTags: [],
        allowedAttributes: {}
    }).trim().slice(0, maxLength);
}

function parseArray(value) {
    if (Array.isArray(value)) {
        return value.map(item => cleanText(item, 50)).filter(Boolean);
    }

    if (typeof value === "string" && value.trim()) {
        try {
            const parsed = JSON.parse(value);

            if (Array.isArray(parsed)) {
                return parsed.map(item => cleanText(item, 50)).filter(Boolean);
            }
        } catch (_) {
            return value
                .split(",")
                .map(item => cleanText(item, 50))
                .filter(Boolean);
        }
    }

    return [];
}

function normalizeEmail(value) {
    return cleanText(value, 150).toLowerCase();
}

function hashDeviceToken(token) {
    return createHash("sha256").update(String(token)).digest("hex");
}

function getDeviceToken(req) {
    return req.cookies?.[DEVICE_COOKIE_NAME] || null;
}

function setDeviceCookie(res, token) {
    res.cookie(DEVICE_COOKIE_NAME, token, {
        httpOnly: true,
        secure: IS_PRODUCTION,
        sameSite: IS_PRODUCTION ? "none" : "lax",
        maxAge: DEVICE_COOKIE_MAX_AGE,
        path: "/"
    });
}

function clearDeviceCookie(res) {
    res.clearCookie(DEVICE_COOKIE_NAME, {
        httpOnly: true,
        secure: IS_PRODUCTION,
        sameSite: IS_PRODUCTION ? "none" : "lax",
        path: "/"
    });
}

function createToken(userId, sessionId) {
    return jwt.sign(
        {
            userId: String(userId),
            sessionId: String(sessionId)
        },
        JWT_SECRET,
        { expiresIn: TOKEN_EXPIRES_IN }
    );
}

function setAuthCookie(res, token) {
    res.cookie(COOKIE_NAME, token, {
        httpOnly: true,
        secure: IS_PRODUCTION,
        sameSite: IS_PRODUCTION ? "none" : "lax",
        maxAge: COOKIE_MAX_AGE,
        path: "/"
    });
}

function clearAuthCookie(res) {
    res.clearCookie(COOKIE_NAME, {
        httpOnly: true,
        secure: IS_PRODUCTION,
        sameSite: IS_PRODUCTION ? "none" : "lax",
        path: "/"
    });
}

function getTokenFromRequest(req) {
    const authorization = req.headers.authorization;

    if (authorization && authorization.startsWith("Bearer ")) {
        return authorization.slice(7);
    }

    return req.cookies[COOKIE_NAME] || null;
}

function publicUser(user, walletBalance = null) {
    if (!user) return null;

    return {
        id: String(user._id),
        _id: String(user._id),
        name: user.name,
        username: user.username,
        age: user.age,
        gender: user.gender,
        region: user.region,
        district: user.district,
        maritalStatus: user.maritalStatus || "",
        childrenCount: user.childrenCount || "",
        bio: user.bio,
        interests: user.interests || [],
        languages: user.languages || [],
        intention: user.intention,
        avatar: (user.avatar?.data || user.avatar?.contentType || user.avatar?.updatedAt)
            ? `/api/users/${user._id}/avatar`
            : null,
        hasAvatar: Boolean(user.avatar?.data || user.avatar?.contentType || user.avatar?.updatedAt),
        online: Boolean(user.isOnline),
        lastSeen: user.lastSeen,
        createdAt: user.createdAt,
        ...(Number.isSafeInteger(walletBalance)
            ? { diamonds: walletBalance }
            : {})
    };
}

function isValidObjectId(id) {
    return mongoose.Types.ObjectId.isValid(id);
}

function asyncHandler(fn) {
    return (req, res, next) => {
        Promise.resolve(fn(req, res, next)).catch(next);
    };
}

function sendError(res, status, message) {
    return res.status(status).json({
        success: false,
        message
    });
}

// ======================================================
// 5. DATABASE MODELS
// ======================================================

const avatarSchema = new mongoose.Schema({
    data: Buffer,
    contentType: String,
    updatedAt: Date
}, { _id: false });

const userSchema = new mongoose.Schema({
    name: {
        type: String,
        required: true,
        trim: true,
        maxlength: 60
    },

    username: {
        type: String,
        unique: true,
        sparse: true,
        lowercase: true,
        trim: true
    },

    telegramChatId: {
        type: String,
        unique: true,
        sparse: true,
        select: false
    },

    email: {
        type: String,
        unique: true,
        sparse: true,
        lowercase: true,
        trim: true
    },

    phone: {
        type: String,
        unique: true,
        sparse: true,
        trim: true
    },

    password: {
        type: String,
        required: true,
        select: false
    },

    age: {
        type: Number,
        min: 18,
        max: 100,
    },

    gender: {
        type: String,
        enum: ["male", "female", "other"],
    },

    region: {
        type: String,
        maxlength: 100
    },

    district: {
        type: String,
        default: "",
        maxlength: 100
    },

    maritalStatus: {
        type: String,
        enum: ["", "single", "divorced"],
        default: ""
    },

    childrenCount: {
        type: String,
        enum: ["", "none", "1", "2", "3", "4", "5+"],
        default: ""
    },

    bio: {
        type: String,
        default: "",
        maxlength: 1000
    },

    interests: {
        type: [String],
        default: []
    },

    languages: {
        type: [String],
        default: []
    },

    intention: {
        type: String,
        default: "communication",
        enum: ["friendship", "communication", "serious", "other"]
    },

    avatar: avatarSchema,

    pushTokens: {
        type: [String],
        default: []
    },

    isOnline: {
        type: Boolean,
        default: false
    },

    lastSeen: {
        type: Date,
        default: Date.now
    },

    isActive: {
        type: Boolean,
        default: true
    }
}, {
    timestamps: true
});

userSchema.index({ region: 1, age: 1, gender: 1 });

const conversationSchema = new mongoose.Schema({
    participants: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    }],

    lastMessage: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Message",
        default: null
    },

    lastMessageText: {
        type: String,
        default: ""
    },

    lastMessageAt: {
        type: Date,
        default: Date.now
    },

    unreadCounts: {
        type: Map,
        of: Number,
        default: {}
    },

    // FACE_CHAT_SCHEMA_START
    faceChat: {
        required: { type: Boolean, default: false },
        status: {
            type: String,
            enum: ["not_required", "pending", "unlocked", "declined", "expired"],
            default: "not_required"
        },
        startedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },
        participants: [{
            user: {
                type: mongoose.Schema.Types.ObjectId,
                ref: "User",
                required: true
            },
            videoKey: { type: String, default: "" },
            pendingVideoKey: { type: String, default: "" },
            videoUploadedAt: { type: Date, default: null },
            viewedAt: { type: Date, default: null },
            consentAt: { type: Date, default: null }
        }],
        expiresAt: { type: Date, default: null }
    }
// FACE_CHAT_SCHEMA_END
}, {
    timestamps: true
});

conversationSchema.index({ participants: 1, lastMessageAt: -1 });

const messageSchema = new mongoose.Schema({
    conversation: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Conversation",
        required: true,
        index: true
    },

    sender: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },

    receiver: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },

    type: {
        type: String,
        enum: ["text", "image", "audio", "video-call"],
        default: "text"
    },

    text: {
        type: String,
        default: "",
        maxlength: 5000
    },

    image: avatarSchema,
    audio: avatarSchema,
    callData: {
        type: mongoose.Schema.Types.Mixed,
        default: undefined
    },


    isRead: {
        type: Boolean,
        default: false
    },

    readAt: {
        type: Date,
        default: null
    },

    systemKey: {
        type: String,
        default: undefined
    }
}, {
    timestamps: true
});

messageSchema.index({ conversation: 1, createdAt: 1 });
messageSchema.index(
    { conversation: 1, receiver: 1, isRead: 1, createdAt: 1 },
    { name: "conversation_receiver_unread_created" }
);
messageSchema.index(
    { conversation: 1, systemKey: 1 },
    {
        unique: true,
        partialFilterExpression: {
            systemKey: { $type: "string" }
        }
    }
);

const blockSchema = new mongoose.Schema({
    blocker: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },

    blocked: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    }
}, {
    timestamps: true
});

blockSchema.index({ blocker: 1, blocked: 1 }, { unique: true });

const reportSchema = new mongoose.Schema({
    reporter: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },

    reported: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },

    reason: {
        type: String,
        required: true,
        maxlength: 1000
    }
}, {
    timestamps: true
});

const pendingRegistrationSchema = new mongoose.Schema({
    username: {
        type: String,
        required: true,
        lowercase: true,
        trim: true
    },
    name: { type: String, required: true, maxlength: 60 },
    password: { type: String, required: true },
    avatar: avatarSchema,
    nonceHash: { type: String, required: true, unique: true },
    deviceTokenHash: { type: String, default: "" },
    otpHash: { type: String, default: "" },
    otpExpiresAt: { type: Date, default: null },
    attempts: { type: Number, default: 0 },
    telegramChatId: { type: String, default: "" },
    lastCodeSentAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true }
}, { timestamps: true });

pendingRegistrationSchema.index(
    { expiresAt: 1 },
    { expireAfterSeconds: 0 }
);


// ======================================================
// CHATME DEVICE TRUST AND AUTH SESSIONS
// ======================================================

const trustedDeviceSchema = new mongoose.Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    tokenHash: {
        type: String,
        required: true
    },
    label: {
        type: String,
        default: "Noma'lum qurilma",
        maxlength: 120
    },
    userAgent: {
        type: String,
        default: "",
        maxlength: 500
    },
    lastSeenAt: {
        type: Date,
        default: Date.now
    },
    revokedAt: {
        type: Date,
        default: null
    }
}, { timestamps: true });

trustedDeviceSchema.index(
    { userId: 1, tokenHash: 1 },
    { unique: true }
);

trustedDeviceSchema.index({
    userId: 1,
    revokedAt: 1,
    lastSeenAt: -1
});

const authSessionSchema = new mongoose.Schema({
    sessionId: {
        type: String,
        required: true,
        unique: true
    },
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    deviceId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "TrustedDevice",
        required: true
    },
    deviceLabel: {
        type: String,
        default: "Noma'lum qurilma",
        maxlength: 120
    },
    userAgent: {
        type: String,
        default: "",
        maxlength: 500
    },
    lastSeenAt: {
        type: Date,
        default: Date.now
    },
    expiresAt: {
        type: Date,
        required: true
    },
    revokedAt: {
        type: Date,
        default: null
    },
    revokeReason: {
        type: String,
        default: ""
    }
}, { timestamps: true });

authSessionSchema.index({
    userId: 1,
    revokedAt: 1,
    lastSeenAt: -1
});

authSessionSchema.index({ expiresAt: 1 });

const TrustedDevice =
    mongoose.models.TrustedDevice ||
    mongoose.model("TrustedDevice", trustedDeviceSchema);

const AuthSession =
    mongoose.models.AuthSession ||
    mongoose.model("AuthSession", authSessionSchema);

const PendingRegistration = mongoose.model(
    "PendingRegistration",
    pendingRegistrationSchema
);

const loginChallengeSchema = new mongoose.Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    challengeTokenHash: {
        type: String,
        required: true,
        unique: true
    },
    deviceTokenHash: {
        type: String,
        required: true
    },
    otpHash: {
        type: String,
        required: true
    },
    attempts: {
        type: Number,
        default: 0
    },
    lastCodeSentAt: {
        type: Date,
        default: Date.now
    },
    expiresAt: {
        type: Date,
        required: true
    }
}, { timestamps: true });

loginChallengeSchema.index(
    { expiresAt: 1 },
    { expireAfterSeconds: 0 }
);

const LoginChallenge = mongoose.models.LoginChallenge ||
    mongoose.model("LoginChallenge", loginChallengeSchema);



const passwordResetSchema = new mongoose.Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    chatId: { type: String, required: true },
    nonceHash: { type: String, required: true, unique: true },
    otpHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true }
}, { timestamps: true });

passwordResetSchema.index(
    { expiresAt: 1 },
    { expireAfterSeconds: 0 }
);

const PasswordReset = mongoose.model("PasswordReset", passwordResetSchema);

const accountDeletionJobSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    tokenHash: { type: String, required: true, unique: true, select: false },
    status: { type: String, enum: ["pending", "processing", "failed", "completed"], default: "pending", index: true },
    attempts: { type: Number, default: 0 },
    lastErrorCode: { type: String, default: "", maxlength: 80 },
    expiresAt: { type: Date, required: true }
}, { timestamps: true });
accountDeletionJobSchema.index({ userId: 1 }, { unique: true, sparse: true });
accountDeletionJobSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const AccountDeletionJob = mongoose.models.AccountDeletionJob ||
    mongoose.model("AccountDeletionJob", accountDeletionJobSchema);

const User = mongoose.model("User", userSchema);
const Conversation = mongoose.model("Conversation", conversationSchema);
const Message = mongoose.model("Message", messageSchema);
const Block = mongoose.model("Block", blockSchema);
const Report = mongoose.model("Report", reportSchema);

// Video qo'ng'iroq holati MongoDB'da saqlanadi. Vercel serverless
// instance'lari o'rtasida in-memory Map ishlatilmaydi.
const videoCallStateSchema = new mongoose.Schema({
    conversationId: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true },
    callId: { type: String, required: true, index: true },
    callerId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    calleeId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    status: {
        type: String,
        enum: ["ringing", "active", "completed", "missed", "declined", "failed", "cancelled"],
        required: true,
        index: true
    },
    connectedAt: { type: Date, default: null },
    acceptedAt: { type: Date, default: null },
    endedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true, index: true }
}, { timestamps: true, collection: "video_call_states" });
videoCallStateSchema.index({ callerId: 1, status: 1, expiresAt: 1 });
videoCallStateSchema.index({ calleeId: 1, status: 1, expiresAt: 1 });
const VideoCallState = mongoose.models.VideoCallState ||
    mongoose.model("VideoCallState", videoCallStateSchema);

 // ======================================================
 // FACE-TO-CHAT — R2 VIDEOLARINI XAVFSIZ TOZALASH
 // ======================================================

async function deleteFaceChatVideos(conversation) {
    const participants = conversation?.faceChat?.participants || [];

    const videoKeys = [
        ...new Set(
            participants
                .flatMap(item => [item.videoKey, item.pendingVideoKey])
                .filter(Boolean)
        )
    ];

    if (videoKeys.length > 0) {
        const bucket = process.env.DEFAULT_BUCKET;

        if (!bucket) {
            throw new Error("R2 bucket sozlanmagan.");
        }

        const r2 = getR2Client();

        for (const key of videoKeys) {
            await r2.send(new DeleteObjectCommand({
                Bucket: bucket,
                Key: key
            }));
        }
    }

    for (const item of participants) {
        item.videoKey = "";
        item.pendingVideoKey = "";
        item.videoUploadedAt = null;
        item.viewedAt = null;
        item.consentAt = null;
    }

    await conversation.save();

    return videoKeys.length;
}

const DELETED_USER_ID = new mongoose.Types.ObjectId("000000000000000000000000");

async function completeAccountDeletion(user, job) {
    const userId = user._id;
    const userIdString = String(userId);
    const now = new Date();
    const claimed = await AccountDeletionJob.updateOne(
        { _id: job._id, status: { $in: ["pending", "failed"] } },
        { $set: { status: "processing", lastErrorCode: "" }, $inc: { attempts: 1 } }
    );
    if (!claimed.modifiedCount) {
        throw Object.assign(new Error("DELETION_ALREADY_PROCESSING"), { statusCode: 409 });
    }

    await User.updateOne({ _id: userId }, { $set: { isActive: false } });
    const conversations = await Conversation.find({ participants: userId });
    const ownedRooms = await LiveRoom.find({ ownerId: userId }).select("_id").lean();
    const sessionIds = (await AuthSession.find({ userId }).select("sessionId").lean())
        .map(session => String(session.sessionId));

    try {
        // R2 deletes are idempotent. If a later delete fails, retrying the same
        // request repeats cleanup before any database records are committed.
        for (const conversation of conversations) {
            await deleteFaceChatVideos(conversation);
        }

        const dbSession = await mongoose.startSession();
        try {
            await dbSession.withTransaction(async () => {
                await Message.deleteMany({ sender: userId }, { session: dbSession });

                for (const conversation of conversations) {
                    const current = await Conversation.findById(conversation._id).session(dbSession);
                    if (!current) continue;
                    current.participants = current.participants.filter(id => String(id) !== userIdString);
                    current.unreadCounts?.delete(userIdString);
                    current.faceChat = { required: false, status: "not_required", startedBy: null, participants: [], expiresAt: null };
                    const lastMessage = await Message.findOne({ conversation: current._id })
                        .sort({ createdAt: -1 }).session(dbSession);
                    current.lastMessage = lastMessage?._id || null;
                    current.lastMessageText = lastMessage?.text || "";
                    current.lastMessageAt = lastMessage?.createdAt || current.updatedAt || now;
                    await current.save({ session: dbSession });
                }

                await Block.deleteMany({ $or: [{ blocker: userId }, { blocked: userId }] }, { session: dbSession });
                await Report.deleteMany({ $or: [{ reporter: userId }, { reported: userId }] }, { session: dbSession });
                await VideoCallState.deleteMany({ $or: [{ callerId: userId }, { calleeId: userId }] }, { session: dbSession });
                await TrustedDevice.deleteMany({ userId }, { session: dbSession });
                await AuthSession.deleteMany({ userId }, { session: dbSession });
                await LoginChallenge.deleteMany({ userId }, { session: dbSession });
                await PasswordReset.deleteMany({ userId }, { session: dbSession });
                await PendingRegistration.deleteMany({ $or: [{ username: user.username }, { telegramChatId: user.telegramChatId || "__none__" }] }, { session: dbSession });
                await Wallet.deleteMany({ userId }, { session: dbSession });
                await WalletTransaction.deleteMany({ userId }, { session: dbSession });

                await LiveRoomParticipant.updateMany(
                    { userId },
                    { $set: { userId: DELETED_USER_ID, status: "left", leftAt: now, isVideoParticipant: false, audioEnabled: false, videoEnabled: false, seatNumber: null }, $unset: { debitTransactionId: 1, ownerCreditTransactionId: 1 } },
                    { session: dbSession }
                );
                await LiveRoomJoinRequest.deleteMany({ userId }, { session: dbSession });
                await LiveRoomJoinRequest.updateMany({ respondedBy: userId }, { $set: { respondedBy: null } }, { session: dbSession });
                await LiveRoomInvitation.deleteMany({ $or: [{ inviterId: userId }, { inviteeId: userId }] }, { session: dbSession });
                await LiveRoom.updateMany(
                    { ownerId: userId },
                    { $set: { ownerId: null, status: "ended", endedAt: now, activeViewerCount: 0, title: "O‘chirilgan xona", description: "", roomNumber: null, coverImage: "" } },
                    { session: dbSession }
                );
                await PlatformRevenue.updateMany({ guestId: userId }, { $set: { guestId: DELETED_USER_ID } }, { session: dbSession });
                await PlatformRevenue.updateMany({ ownerId: userId }, { $set: { ownerId: null } }, { session: dbSession });
                if (ownedRooms.length) {
                    await PlatformRevenue.updateMany(
                        { roomId: { $in: ownedRooms.map(room => room._id) } },
                        { $set: { description: "Xona o‘chirilgan", "metadata.roomTitle": "O‘chirilgan xona" } },
                        { session: dbSession }
                    );
                }
                await WalletTransaction.updateMany(
                    { "metadata.guestId": userIdString },
                    { $unset: { "metadata.guestId": 1 } },
                    { session: dbSession }
                );

                await User.deleteOne({ _id: userId }, { session: dbSession });
                await AccountDeletionJob.updateOne(
                    { _id: job._id },
                    { $set: { status: "completed", lastErrorCode: "" }, $unset: { userId: 1 } },
                    { session: dbSession }
                );
            });
        } finally {
            await dbSession.endSession();
        }

        for (const sessionId of sessionIds) disconnectSessionSockets(sessionId);
        disconnectUserSockets(userIdString);
        io.emit("user:deleted", { userId: userIdString });
        for (const room of ownedRooms) {
            await deleteLiveKitRoomIfExists(String(room._id)).catch(error => {
                console.warn("[ACCOUNT DELETION] LiveKit xonasi yakunlandi, remote cleanup xatosi:", error.message);
            });
        }
        console.info("[ACCOUNT DELETION] Akkaunt va bog‘liq ma’lumotlar o‘chirildi.");
        return { success: true, status: "completed" };
    } catch (error) {
        await AccountDeletionJob.updateOne(
            { _id: job._id, status: "processing" },
            { $set: { status: "failed", lastErrorCode: "cleanup_failed" } }
        ).catch(jobError => console.error("[ACCOUNT DELETION] Holatni yozish xatosi:", jobError.message));
        console.error("[ACCOUNT DELETION] O‘chirish yakunlanmadi; qayta urinish mumkin.", error.message);
        throw Object.assign(new Error("Akkauntni o‘chirish yakunlanmadi. /delete-account sahifasida login va parol bilan qayta urinib ko‘ring."), { statusCode: 503 });
    }
}

async function createFaceChatWelcomeMessage(conversation, senderId, receiverId) {
    const welcomeText = "Tabriklaymiz! Maroqli suhbat! ❤️";

    let message = await Message.findOne({
        conversation: conversation._id,
        systemKey: "face-chat-welcome"
    });

    let isNew = false;

    if (!message) {
        try {
            message = await Message.create({
                conversation: conversation._id,
                sender: senderId,
                receiver: receiverId,
                type: "text",
                text: welcomeText,
                systemKey: "face-chat-welcome",
                isRead: false,
                readAt: null
            });
            isNew = true;
        } catch (error) {
            if (error.code !== 11000) throw error;

            message = await Message.findOne({
                conversation: conversation._id,
                systemKey: "face-chat-welcome"
            });

            if (!message) throw error;
        }
    }

    conversation.lastMessage = message._id;
    conversation.lastMessageText = message.text;
    conversation.lastMessageAt = message.createdAt;

    if (isNew) {
        const receiverKey = String(receiverId);
        const previousUnread = conversation.unreadCounts.get(receiverKey) || 0;
        conversation.unreadCounts.set(receiverKey, previousUnread + 1);
    }

    await conversation.save();

    return {
        message,
        isNew,
        response: {
            id: String(message._id),
            _id: String(message._id),
            conversationId: String(conversation._id),
            senderId: String(senderId),
            receiverId: String(receiverId),
            type: "text",
            text: message.text,
            imageUrl: null,
            isRead: false,
            createdAt: message.createdAt
        }
    };
}

async function expireFaceChatIfNeeded(conversation) {
    const faceChat = conversation?.faceChat;

    if (!faceChat || faceChat.status !== "pending") {
        return false;
    }

    const expiresAt = faceChat.expiresAt
        ? new Date(faceChat.expiresAt).getTime()
        : 0;

    if (expiresAt && expiresAt > Date.now()) {
        return false;
    }

    await deleteFaceChatVideos(conversation);

    faceChat.status = "expired";
    await conversation.save();

    for (const userId of conversation.participants.map(String)) {
        io.to(`user:${userId}`).emit("face-chat:expired", {
            conversationId: String(conversation._id)
        });
    }

    return true;
}



// ======================================================
// SEND FIREBASE PUSH NOTIFICATION
// ======================================================

async function sendPushNotification(
    receiverId,
    senderId,
    senderName,
    messageText,
    { conversationId = "", messageId = "" } = {}
) {
    if (!firebaseMessaging) {
        console.warn("[FCM] Xabar push qilinmadi: Firebase Admin sozlanmagan.");
        return { sent: 0, failed: 0, reason: "firebase_not_configured" };
    }

    try {
        const receiver = await User.findById(receiverId).select("pushTokens").lean();
        const tokens = [...new Set((receiver?.pushTokens || []).filter(Boolean))];
        if (!tokens.length) {
            console.info("[FCM] Qabul qiluvchida saqlangan token yo'q:", String(receiverId));
            return { sent: 0, failed: 0, reason: "no_tokens" };
        }

        let sent = 0;
        let failed = 0;
        const invalidTokens = [];

        // FCM multicast bitta so'rovda ko'pi bilan 500 token qabul qiladi.
        for (let offset = 0; offset < tokens.length; offset += 500) {
            const chunk = tokens.slice(offset, offset + 500);
            const response = await firebaseMessaging.sendEachForMulticast({
                tokens: chunk,
                notification: {
                    title: String(senderName || "Yangi xabar").slice(0, 100),
                    body: String(messageText || "Yangi xabar").slice(0, 500)
                },
                android: {
                    priority: "high",
                    ttl: 60 * 60 * 1000,
                    notification: {
                        channelId: "chat_messages_v2",
                        sound: "sms",
                        tag: conversationId ? `conversation-${conversationId}` : "new-message"
                    }
                },
                data: {
                    type: "new_message",
                    senderId: String(senderId),
                    conversationId: String(conversationId || ""),
                    messageId: String(messageId || "")
                }
            });

            sent += response.successCount;
            failed += response.failureCount;
            response.responses.forEach((result, index) => {
                if (!result.success && [
                    "messaging/registration-token-not-registered",
                    "messaging/invalid-registration-token"
                ].includes(result.error?.code)) {
                    invalidTokens.push(chunk[index]);
                }
                if (!result.success) {
                    console.error("[FCM] Token yuborish xatosi:", result.error?.code || result.error?.message);
                }
            });
        }

        if (invalidTokens.length) {
            await User.updateOne(
                { _id: receiverId },
                { $pull: { pushTokens: { $in: invalidTokens } } }
            );
        }

        console.log(`[FCM] receiver=${receiverId} sent=${sent} failed=${failed} invalidRemoved=${invalidTokens.length}`);
        return { sent, failed };
    } catch (error) {
        console.error("[FCM] Push notification xatosi:", error.message);
        return { sent: 0, failed: 1, error: error.message };
    }
}

function schedulePushNotification(...args) {
    const task = sendPushNotification(...args);
    if (process.env.VERCEL) {
        try {
            waitUntil(task);
            return;
        } catch (error) {
            console.error("[FCM] waitUntil ishlamadi, task oddiy rejimda davom etadi:", error.message);
        }
    }
    task.catch(error => console.error("[FCM] Background push xatosi:", error));
}

// ======================================================
// 6. AUTHENTICATION MIDDLEWARE
// ======================================================

const requireAuth = asyncHandler(async (req, res, next) => {
    const token = getTokenFromRequest(req);

    if (!token) {
        return sendError(res, 401, "Tizimga kirishingiz kerak.");
    }

    let decoded;

    try {
        decoded = jwt.verify(token, JWT_SECRET);
    } catch (_) {
        clearAuthCookie(res);
        return sendError(res, 401, "Sessiya muddati tugagan. Qayta kiring.");
    }

    if (!decoded.sessionId) {
        clearAuthCookie(res);
        return sendError(res, 401, "Sessiya yaroqsiz. Qayta kiring.");
    }

    const authSession = await AuthSession.findOne({
        sessionId: String(decoded.sessionId),
        userId: decoded.userId,
        revokedAt: null,
        expiresAt: { $gt: new Date() }
    });

    if (!authSession) {
        clearAuthCookie(res);
        return sendError(res, 401, "Bu qurilma sessiyasi tugatilgan. Qayta kiring.");
    }

    const user = await User.findById(decoded.userId);

    if (!user || !user.isActive) {
        clearAuthCookie(res);
        return sendError(res, 401, "Foydalanuvchi topilmadi.");
    }

    req.user = user;
    req.authSession = authSession;
    next();
});

// ======================================================
// LIVE ROOMS — SERVICE VA API
// ======================================================

const liveRoomsService = createLiveRoomsService({
    Block,
    Wallet,
    WalletTransaction,
    PlatformRevenue,
    RoomType,
    User,
    sendTelegramMessage
});

app.use(
    "/api/live-rooms",
    createLiveRoomsRouter({
        service: liveRoomsService,
        requireAuth,
        io
    })
);

// ======================================================
// 7. SOCKET.IO AUTHENTICATION
// ======================================================

function getSocketToken(socket) {
    const authToken = socket.handshake.auth?.token;

    if (authToken) return authToken;

    const cookieHeader = socket.handshake.headers.cookie || "";

    const cookies = Object.fromEntries(
        cookieHeader.split(";").map(part => {
            const index = part.indexOf("=");

            if (index === -1) return ["", ""];

            return [
                part.slice(0, index).trim(),
                decodeURIComponent(part.slice(index + 1).trim())
            ];
        })
    );

    return cookies[COOKIE_NAME] || null;
}

io.use(async (socket, next) => {
    try {
        await connectDB();
        const token = getSocketToken(socket);

        if (!token) {
            return next(new Error("AUTH_REQUIRED"));
        }

        const decoded = jwt.verify(token, JWT_SECRET);

        if (!decoded.sessionId) {
            return next(new Error("SESSION_INVALID"));
        }

        const authSession = await AuthSession.findOne({
            sessionId: String(decoded.sessionId),
            userId: decoded.userId,
            revokedAt: null,
            expiresAt: { $gt: new Date() }
        });

        if (!authSession) {
            return next(new Error("SESSION_REVOKED"));
        }

        const user = await User.findById(decoded.userId);

        if (!user || !user.isActive) {
            return next(new Error("USER_NOT_FOUND"));
        }

        socket.userId = String(user._id);
        socket.sessionId = String(authSession.sessionId);
        next();
    } catch (_) {
        next(new Error("INVALID_TOKEN"));
    }
});

// Live Rooms Socket.IO hodisalari — mavjud chat handlerlaridan alohida.
attachLiveRoomSockets(io, { User });

const onlineSockets = new Map();
let isShuttingDown = false;
function disconnectUserSockets(userId) {
    io.in(`user:${String(userId)}`).disconnectSockets(true);
}

function disconnectSessionSockets(sessionId) {
    const targetSessionId = String(sessionId || "");
    if (!targetSessionId) return;
    io.in(`session:${targetSessionId}`).disconnectSockets(true);
}

async function updateOnlineStatus(userId, online) {
    const update = online
        ? { $set: { isOnline: true } }
        : { $set: { isOnline: false, lastSeen: new Date() } };

    const user = await User.findByIdAndUpdate(
        userId,
        update,
        { new: true }
    ).select("_id isOnline lastSeen");

    if (user) {
        io.emit("user:status", {
            userId: String(user._id),
            online: Boolean(user.isOnline),
            lastSeen: user.lastSeen || null
        });
    }
    return user;
}

async function getUserSocketCount(userId) {
    try {
        const sockets = await io.in(`user:${String(userId)}`).fetchSockets();
        return sockets.length;
    } catch (error) {
        console.warn("[PRESENCE] Socket count fallback:", error.message);
        return onlineSockets.get(String(userId))?.size || 0;
    }
}

async function emitPresenceSnapshot(socket, userId) {
    try {
        // Faqat aynan shu foydalanuvchining mavjud suhbatdoshlarini qaytaramiz.
        const conversations = await Conversation.find({ participants: userId })
            .select("participants")
            .sort({ lastMessageAt: -1 })
            .limit(200)
            .lean();

        const contactIds = [...new Set(
            conversations.flatMap(item => (item.participants || [])
                .map(id => String(id))
                .filter(id => id && id !== String(userId)))
        )];

        if (!contactIds.length) {
            socket.emit("presence:snapshot", []);
            return;
        }

        const users = await User.find({ _id: { $in: contactIds } })
            .select("_id isOnline lastSeen")
            .lean();

        socket.emit("presence:snapshot", users.map(user => ({
            userId: String(user._id),
            online: Boolean(user.isOnline),
            lastSeen: user.lastSeen || null
        })));
    } catch (error) {
        console.warn("[PRESENCE] Dastlabki status snapshot xatosi:", error.message);
        socket.emit("presence:snapshot", []);
    }
}


io.on("connection", async socket => {
    const userId = String(socket.userId);

    await Promise.all([
        socket.join(`user:${userId}`),
        socket.join(`session:${String(socket.sessionId)}`)
    ]);

    const currentSockets = onlineSockets.get(userId) || new Set();
    currentSockets.add(socket.id);
    onlineSockets.set(userId, currentSockets);

    try {
        const [socketCount, userStatus] = await Promise.all([
            getUserSocketCount(userId),
            User.findById(userId).select("isOnline").lean()
        ]);
        if (socketCount <= 1 || !userStatus?.isOnline) {
            await updateOnlineStatus(userId, true);
        }
    } catch (error) {
        console.error("[PRESENCE] Ulanishda online holat yangilanmadi:", error.message);
        await updateOnlineStatus(userId, true).catch(() => {});
    }

    await emitPresenceSnapshot(socket, userId);

    // Foydalanuvchi suhbat xonasiga ulanadi.
    socket.on("conversation:join", async conversationId => {
        if (!isValidObjectId(conversationId)) return;

        const conversation = await Conversation.findOne({
            _id: conversationId,
            participants: userId
        });

        // FACE_CHAT_SOCKET_GATE
        if (
            conversation &&
            (
                !conversation.faceChat?.required ||
                conversation.faceChat.status === "unlocked"
            )
        ) {
            socket.join(`conversation:${conversationId}`);
        }
    });

    socket.on("conversation:leave", conversationId => {
        if (isValidObjectId(conversationId)) {
            socket.leave(`conversation:${conversationId}`);
        }
    });

    socket.on("typing:start", async conversationId => {
        if (!isValidObjectId(conversationId)) return;

        const conversation = await Conversation.findOne({
            _id: conversationId,
            participants: userId
        });

        // FACE_CHAT_SOCKET_GATE
        if (
            conversation &&
            (
                !conversation.faceChat?.required ||
                conversation.faceChat.status === "unlocked"
            )
        ) {
            socket.to(`conversation:${conversationId}`).emit("typing:update", {
                conversationId,
                userId,
                typing: true
            });
        }
    });

    socket.on("typing:stop", async conversationId => {
        if (!isValidObjectId(conversationId)) return;

        const conversation = await Conversation.findOne({
            _id: conversationId,
            participants: userId
        });

        // FACE_CHAT_SOCKET_GATE
        if (
            conversation &&
            (
                !conversation.faceChat?.required ||
                conversation.faceChat.status === "unlocked"
            )
        ) {
            socket.to(`conversation:${conversationId}`).emit("typing:update", {
                conversationId,
                userId,
                typing: false
            });
        }
    });

  socket.on("disconnect", async () => {
    const sockets = onlineSockets.get(userId);
    if (sockets) {
        sockets.delete(socket.id);
        if (sockets.size === 0) onlineSockets.delete(userId);
    }

    // Mongo adapter bilan barcha Function instance'lardagi ulanishlarni hisoblaymiz.
    const remainingSockets = await getUserSocketCount(userId);
    if (remainingSockets > 0) return;

    if (!isShuttingDown) {
        await updateOnlineStatus(userId, false).catch(error => {
            console.error("[PRESENCE] Offline holatni saqlash xatosi:", error.message);
        });
    }
});
});

// ======================================================
// 8. HEALTH CHECK
// ======================================================

app.get("/health", async (req, res) => {
    try {
        await connectDB();
        res.json({
            success: true,
            app: "Muloq API",
            database: mongoose.connection.readyState === 1 ? "connected" : "disconnected",
            socketAdapter: socketMongoAdapterEnabled ? "mongodb" : "in-memory",
            firebasePush: Boolean(firebaseMessaging),
            time: new Date()
        });
    } catch (error) {
        console.error("[HEALTH] Database ulanish xatosi:", error.message);
        res.status(503).json({
            success: false,
            database: "disconnected",
            socketAdapter: socketMongoAdapterEnabled ? "mongodb" : "in-memory",
            firebasePush: Boolean(firebaseMessaging)
        });
    }
});

// ======================================================
// ======================================================
// PUSH NOTIFICATION TOKEN
// ======================================================

app.post(
    "/api/push-token",
    requireAuth,
    asyncHandler(async (req, res) => {
        const token = String(req.body.token || "").trim();

        if (!token || token.length > 4096) {
            return sendError(res, 400, "Push token noto'g'ri.");
        }

        await User.updateOne(
            { _id: req.user._id },
            { $addToSet: { pushTokens: token } }
        );

        res.json({ success: true, message: "Push token saqlandi." });
    })
);

app.get(
    "/api/push-status",
    requireAuth,
    asyncHandler(async (req, res) => {
        const user = await User.findById(req.user._id).select("pushTokens").lean();
        res.json({
            success: true,
            firebaseConfigured: Boolean(firebaseMessaging),
            tokenCount: Array.isArray(user?.pushTokens) ? user.pushTokens.length : 0,
            platform: process.env.VERCEL ? "vercel" : "node"
        });
    })
);

app.delete(
    "/api/push-token",
    requireAuth,
    asyncHandler(async (req, res) => {
        const token = String(req.body.token || "").trim();

        if (!token) {
            return sendError(res, 400, "Push token ko'rsatilmagan.");
        }

        await User.updateOne(
            { _id: req.user._id },
            { $pull: { pushTokens: token } }
        );

        res.json({ success: true });
    })
);

// 9. AUTH ROUTES
// ======================================================


// ======================================================
// TELEGRAM AUTHENTICATION
// ======================================================

function hashAuthCode(code) {
    return createHash("sha256")
        .update(JWT_SECRET + ":" + String(code))
        .digest("hex");
}

function safeHashEqual(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

async function sendTelegramMessage(chatId, text) {
    const token = process.env.BOT_TOKEN;
    if (!token) throw new Error("Telegram bot sozlanmagan.");

    const response = await fetch(
        "https://api.telegram.org/bot" + token + "/sendMessage",
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                chat_id: String(chatId),
                text
            })
        }
    );

    const result = await response.json().catch(() => null);

    if (!response.ok || !result?.ok) {
        throw new Error("Telegram xabarni yubora olmadi.");
    }

    return result;
}

// 1. Ro'yxatdan o'tishni boshlash.
app.post(
    "/api/auth/register/start",
    authLimiter,
    upload.single("avatar"),
    asyncHandler(async (req, res) => {
        if (!process.env.BOT_TOKEN || !process.env.BOT_USERNAME) {
            return sendError(res, 503, "Telegram bot sozlanmagan.");
        }

        const name = cleanText(req.body.name, 60);
        const username = cleanText(req.body.username, 30).toLowerCase();
        const password = String(req.body.password || "");

        if (!name || !username || !password) {
            return sendError(res, 400, "Ism, login va parolni kiriting.");
        }

        if (!/^[a-z0-9_]{3,30}$/.test(username)) {
            return sendError(res, 400, "Login 3–30 belgi, faqat lotin harflari, raqam va _ dan iborat bo'lsin.");
        }

        if (password.length < 8 || password.length > 128) {
            return sendError(res, 400, "Parol 8–128 belgi bo'lishi kerak.");
        }

        if (await User.exists({ username })) {
            return sendError(res, 409, "Bu login band. Boshqa login tanlang.");
        }

        const avatar = await processAvatar(req.file);
        const hashedPassword = await bcrypt.hash(password, 12);
        const nonce = randomBytes(32).toString("base64url");
        const nonceHash = hashAuthCode(nonce);

        const deviceToken = randomBytes(32).toString("base64url");
        const deviceTokenHash = hashDeviceToken(deviceToken);

        await PendingRegistration.deleteMany({ username });

        await PendingRegistration.create({
            username,
            name,
            password: hashedPassword,
            avatar,
            nonceHash,
            deviceTokenHash,
            expiresAt: new Date(Date.now() + 30 * 60 * 1000)
        });

        setDeviceCookie(res, deviceToken);

        const botUsername = process.env.BOT_USERNAME.replace(/^@/, "");

        return res.status(201).json({
            success: true,
            message: "Telegram botda Start tugmasini bosing.",
            telegramUrl: "https://t.me/" + botUsername + "?start=" + nonce,
            nonce
        });
    })
);

// 2. Telegram webhook: /start orqali chat ID bog'lash va kod yuborish.
app.post(
    "/api/telegram/webhook",
    asyncHandler(async (req, res) => {
        const expected = String(process.env.TELEGRAM_WEBHOOK_SECRET || "");
        const received = String(req.headers["x-telegram-bot-api-secret-token"] || "");

        if (!expected || !received) {
            return res.sendStatus(401);
        }

        const expectedBuffer = Buffer.from(expected);
        const receivedBuffer = Buffer.from(received);

        if (
            expectedBuffer.length !== receivedBuffer.length ||
            !timingSafeEqual(expectedBuffer, receivedBuffer)
        ) {
            return res.sendStatus(401);
        }

        const message = req.body?.message;
        const chatId = message?.chat?.id;
        const text = String(message?.text || "").trim();
        const startMatch = /^\/start(?:@\w+)?\s+([A-Za-z0-9_-]{40,})$/.exec(text);

        if (!chatId || !startMatch) {
            return res.sendStatus(200);
        }

        const nonceHash = hashAuthCode(startMatch[1]);
        const pending = await PendingRegistration.findOne({
            nonceHash,
            expiresAt: { $gt: new Date() }
        });

        if (!pending) {
            await sendTelegramMessage(
                chatId,
                "Bu ro'yxatdan o'tish havolasi eskirgan. Sovchilar'dan yangi kod so'rang."
            ).catch(() => {});
            return res.sendStatus(200);
        }

        const chatIdString = String(chatId);

        if (pending.telegramChatId && pending.telegramChatId !== chatIdString) {
            return res.sendStatus(200);
        }

        if (await User.exists({ telegramChatId: chatIdString })) {
            await sendTelegramMessage(
                chatId,
                "Bu Telegram akkaunti boshqa Sovchilar hisobiga ulangan."
            ).catch(() => {});
            return res.sendStatus(200);
        }

        if (
            pending.lastCodeSentAt &&
            Date.now() - pending.lastCodeSentAt.getTime() < 30000
        ) {
            return res.sendStatus(200);
        }

        const code = String(randomInt(100000, 1000000));

        pending.telegramChatId = chatIdString;
        pending.otpHash = hashAuthCode(code);
        pending.otpExpiresAt = new Date(Date.now() + 5 * 60 * 1000);
        pending.attempts = 0;
        pending.lastCodeSentAt = new Date();
        await pending.save();

        try {
            await sendTelegramMessage(
                chatId,
                "Sovchilar ro'yxatdan o'tish tasdiqlash kodingiz: " +
                code +
                "\nKod 5 daqiqa amal qiladi. Uni hech kimga bermang."
            );
        } catch (_) {
            pending.otpHash = "";
            pending.otpExpiresAt = null;
            pending.lastCodeSentAt = null;
            await pending.save();
        }

        return res.sendStatus(200);
    })
);

// 3. Kodni tekshirish va hisob yaratish.
app.post(
    "/api/auth/register/complete",
    authLimiter,
    asyncHandler(async (req, res) => {
        const nonce = String(req.body.nonce || "");
        const code = String(req.body.code || "").trim();

        if (!nonce || !/^\d{6}$/.test(code)) {
            return sendError(res, 400, "Tasdiqlash kodini to'g'ri kiriting.");
        }

        const pending = await PendingRegistration.findOne({
            nonceHash: hashAuthCode(nonce),
            expiresAt: { $gt: new Date() }
        });

        if (!pending || !pending.telegramChatId) {
            return sendError(res, 400, "Ro'yxatdan o'tish muddati tugagan. Qaytadan boshlang.");
        }

        const registrationDeviceToken = getDeviceToken(req);
        if (
            !registrationDeviceToken ||
            !pending.deviceTokenHash ||
            !safeHashEqual(
                pending.deviceTokenHash,
                hashDeviceToken(registrationDeviceToken)
            )
        ) {
            return sendError(
                res,
                401,
                "Ro'yxatdan o'tish boshlangan qurilma topilmadi. Shu brauzerda qayta urinib ko'ring."
            );
        }

        if (
            !pending.otpHash ||
            !pending.otpExpiresAt ||
            pending.otpExpiresAt <= new Date()
        ) {
            return sendError(res, 400, "Kod muddati tugagan. Telegram botdan yangi kod oling.");
        }

        if (pending.attempts >= 5) {
            await PendingRegistration.deleteOne({ _id: pending._id });
            return sendError(res, 429, "Urinishlar soni tugadi. Qaytadan ro'yxatdan o'ting.");
        }

        if (!safeHashEqual(pending.otpHash, hashAuthCode(code))) {
            pending.attempts += 1;
            await pending.save();
            return sendError(res, 400, "Tasdiqlash kodi noto'g'ri.");
        }

        if (
            await User.exists({
                $or: [
                    { username: pending.username },
                    { telegramChatId: pending.telegramChatId }
                ]
            })
        ) {
            await PendingRegistration.deleteOne({ _id: pending._id });
            return sendError(res, 409, "Login yoki Telegram akkaunt avval ishlatilgan.");
        }

        let user;
        const session = await mongoose.startSession();

        try {
            await session.withTransaction(async () => {
                const [createdUser] = await User.create([{
                    name: pending.name,
                    username: pending.username,
                    password: pending.password,
                    telegramChatId: pending.telegramChatId,
                    avatar: pending.avatar
                }], { session });

                user = createdUser;

                await Wallet.create([{
                    userId: user._id,
                    balance: 50
                }], { session });

                await WalletTransaction.create([{
                    userId: user._id,
                    type: "credit",
                    amount: 50,
                    balanceAfter: 50,
                    idempotencyKey: `registration-bonus:${user._id}`,
                    referenceType: "registration",
                    referenceId: user._id,
                    description: "Ro'yxatdan o'tish uchun 50 bepul diamond",
                    metadata: {
                        reason: "welcome_bonus",
                        bonusVersion: 1
                    }
                }], { session });
            });
        } catch (error) {
            if (error?.code === 11000) {
                await PendingRegistration.deleteOne({ _id: pending._id });
                return sendError(
                    res,
                    409,
                    "Login yoki Telegram akkaunt avval ishlatilgan."
                );
            }

            throw error;
        } finally {
            await session.endSession();
        }

        const userAgent = String(req.headers["user-agent"] || "").slice(0, 500);
        const deviceLabel = userAgent.includes("Android")
            ? "Android qurilma"
            : userAgent.includes("iPhone") || userAgent.includes("iPad")
                ? "Apple qurilma"
                : userAgent.includes("Windows")
                    ? "Windows kompyuter"
                    : userAgent.includes("Mac")
                        ? "Mac kompyuter"
                        : "Yangi qurilma";

        const trustedDevice = await TrustedDevice.create({
            userId: user._id,
            tokenHash: pending.deviceTokenHash,
            label: deviceLabel,
            userAgent,
            lastSeenAt: new Date()
        });

        const sessionId = randomUUID();
        await AuthSession.create({
            sessionId,
            userId: user._id,
            deviceId: trustedDevice._id,
            deviceLabel,
            userAgent,
            lastSeenAt: new Date(),
            expiresAt: new Date(Date.now() + COOKIE_MAX_AGE)
        });

        await PendingRegistration.deleteOne({ _id: pending._id });

        io.emit("user:created", { user: publicUser(user, 50) });

        setAuthCookie(res, createToken(user._id, sessionId));

        await sendTelegramMessage(
            pending.telegramChatId,
            "Sovchilar hisobingiz yaratildi!\nLogin: " + pending.username +
            "\nParolingizni xavfsiz saqlang. Uni hech kimga yubormang."
        ).catch(() => {});

        return res.status(201).json({
            success: true,
            message: "Ro'yxatdan muvaffaqiyatli o'tdingiz.",
            user: publicUser(user, 50)
        });
    })
);

// 4. Parolni tiklash kodini Telegramga yuborish.
app.post(
    "/api/auth/password/forgot",
    authLimiter,
    asyncHandler(async (req, res) => {
        const username = cleanText(req.body.username, 30).toLowerCase();

        if (!username) {
            return sendError(res, 400, "Loginingizni kiriting.");
        }

        const user = await User.findOne({
            username,
            isActive: true
        }).select("+telegramChatId");

        const resetToken = randomBytes(32).toString("base64url");
        const code = String(randomInt(100000, 1000000));

        // Login mavjudligini oshkor qilmaslik uchun barcha holatlarda
        // bir xil javob va tiklash tokeni qaytariladi.
        if (!user || !user.telegramChatId) {
            await PasswordReset.create({
                userId: new mongoose.Types.ObjectId(),
                chatId: "unavailable",
                nonceHash: hashAuthCode(resetToken),
                otpHash: hashAuthCode(code),
                expiresAt: new Date(Date.now() + 5 * 60 * 1000)
            });
        } else {
            await PasswordReset.deleteMany({ userId: user._id });

            const reset = await PasswordReset.create({
                userId: user._id,
                chatId: user.telegramChatId,
                nonceHash: hashAuthCode(resetToken),
                otpHash: hashAuthCode(code),
                expiresAt: new Date(Date.now() + 5 * 60 * 1000)
            });

            try {
                await sendTelegramMessage(
                    user.telegramChatId,
                    "Sovchilar parolni tiklash kodingiz: " + code +
                    "\nKod 5 daqiqa amal qiladi. Uni hech kimga bermang."
                );
            } catch (_) {
                await PasswordReset.deleteOne({ _id: reset._id });

                await PasswordReset.create({
                    userId: new mongoose.Types.ObjectId(),
                    chatId: "unavailable",
                    nonceHash: hashAuthCode(resetToken),
                    otpHash: hashAuthCode(code),
                    expiresAt: new Date(Date.now() + 5 * 60 * 1000)
                });
            }
        }

        return res.json({
            success: true,
            resetToken,
            message: "Agar bu login Telegramga ulangan bo'lsa, tasdiqlash kodi yuborildi."
        });
    })
);

// 5. Tasdiqlash kodidan so'ng yangi parolni saqlash.
app.post(
    "/api/auth/password/reset",
    authLimiter,
    asyncHandler(async (req, res) => {
        const resetToken = String(req.body.resetToken || "");
        const code = String(req.body.code || "").trim();
        const password = String(req.body.password || "");

        if (!resetToken || !/^\d{6}$/.test(code)) {
            return sendError(res, 400, "Tasdiqlash ma'lumotlari noto'g'ri.");
        }

        if (password.length < 8 || password.length > 128) {
            return sendError(res, 400, "Yangi parol 8–128 belgi bo'lishi kerak.");
        }

        const reset = await PasswordReset.findOne({
            nonceHash: hashAuthCode(resetToken),
            expiresAt: { $gt: new Date() }
        });

        if (!reset) {
            return sendError(res, 400, "Tiklash muddati tugagan. Yangi kod so'rang.");
        }

        if (reset.attempts >= 5) {
            await PasswordReset.deleteOne({ _id: reset._id });
            return sendError(res, 429, "Urinishlar soni tugadi. Yangi kod so'rang.");
        }

        if (!safeHashEqual(reset.otpHash, hashAuthCode(code))) {
            reset.attempts += 1;
            await reset.save();
            return sendError(res, 400, "Tasdiqlash kodi noto'g'ri.");
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        const updateResult = await User.updateOne(
            { _id: reset.userId, isActive: true },
            { $set: { password: hashedPassword } }
        );

        if (updateResult.matchedCount !== 1) {
            await PasswordReset.deleteOne({ _id: reset._id });
            return sendError(
                res,
                400,
                "Tiklash muddati tugagan yoki hisob faol emas. Yangi kod so'rang."
            );
        }

        // Shu hisob uchun qolgan tiklash kodlarini ham bekor qilamiz.
        await PasswordReset.deleteMany({ userId: reset.userId });

        await sendTelegramMessage(
            reset.chatId,
            "Sovchilar parolingiz muvaffaqiyatli yangilandi."
        ).catch(() => {});

        return res.json({
            success: true,
            message: "Parolingiz muvaffaqiyatli yangilandi."
        });
    })
);

// Eski Telegramsiz ro'yxatdan o'tish yo'lini yopamiz.
app.post(
    "/api/auth/register",
    authLimiter,
    (req, res) => sendError(
        res,
        410,
        "Yangi ro'yxatdan o'tish uchun Telegram orqali tasdiqlashdan foydalaning."
    )
);



// ======================================================
// LOGIN — ISHONCHLI QURILMA VA TELEGRAM OTP
// ======================================================

function getAuthDeviceLabel(userAgent = "") {
    const ua = String(userAgent);

    return ua.includes("Android")
        ? "Android qurilma"
        : ua.includes("iPhone") || ua.includes("iPad")
            ? "Apple qurilma"
            : ua.includes("Windows")
                ? "Windows kompyuter"
                : ua.includes("Mac")
                    ? "Mac kompyuter"
                    : "Yangi qurilma";
}

async function createDeviceSession(user, device, userAgent) {
    const sessionId = randomUUID();

    await AuthSession.create({
        sessionId,
        userId: user._id,
        deviceId: device._id,
        deviceLabel: device.label,
        userAgent: String(userAgent || "").slice(0, 500),
        lastSeenAt: new Date(),
        expiresAt: new Date(Date.now() + COOKIE_MAX_AGE)
    });

    return sessionId;
}

// 1. Login va qurilmani tekshirish.
app.post(
    "/api/auth/login",
    authLimiter,
    asyncHandler(async (req, res) => {
        const identifier = cleanText(
            req.body.identifier ||
            req.body.email ||
            req.body.phone ||
            req.body.username ||
            req.body.name,
            150
        );

        const password = String(req.body.password || "");

        if (!identifier || !password) {
            return sendError(res, 400, "Login va parolni kiriting.");
        }

        const conditions = [
            { username: identifier.toLowerCase() },
            { email: identifier.toLowerCase() },
            { phone: identifier },
            { name: identifier }
        ];

        const user = await User.findOne({
            $or: conditions,
            isActive: true
        }).select("+password +telegramChatId");

        if (!user || !user.password) {
            return sendError(res, 401, "Login yoki parol noto'g'ri.");
        }

        const passwordCorrect = await bcrypt.compare(
            password,
            user.password
        );

        if (!passwordCorrect) {
            return sendError(res, 401, "Login yoki parol noto'g'ri.");
        }

        const userAgent = String(
            req.headers["user-agent"] || ""
        ).slice(0, 500);

        const existingDeviceToken = getDeviceToken(req);

        if (existingDeviceToken) {
            const existingDevice = await TrustedDevice.findOne({
                userId: user._id,
                tokenHash: hashDeviceToken(existingDeviceToken),
                revokedAt: null
            });

            if (existingDevice) {
                existingDevice.lastSeenAt = new Date();
                await existingDevice.save();

                const sessionId = await createDeviceSession(
                    user,
                    existingDevice,
                    userAgent
                );

                setAuthCookie(
                    res,
                    createToken(user._id, sessionId)
                );

                return res.json({
                    success: true,
                    message: "Tizimga muvaffaqiyatli kirdingiz.",
                    user: publicUser(user)
                });
            }
        }

        if (!user.telegramChatId) {
            return sendError(
                res,
                403,
                "Hisobingiz Telegram bilan bog'lanmagan. Yangi qurilmada kirish uchun yordam xizmatiga murojaat qiling."
            );
        }

        if (!process.env.BOT_TOKEN) {
            return sendError(
                res,
                503,
                "Telegram tasdiqlash xizmati hozir ishlamayapti."
            );
        }

        const challengeToken = randomBytes(32).toString("base64url");
        const deviceToken = randomBytes(32).toString("base64url");
        const code = String(randomInt(100000, 1000000));

        const challenge = await LoginChallenge.create({
            userId: user._id,
            challengeTokenHash: hashDeviceToken(challengeToken),
            deviceTokenHash: hashDeviceToken(deviceToken),
            otpHash: hashAuthCode(code),
            attempts: 0,
            lastCodeSentAt: new Date(),
            expiresAt: new Date(Date.now() + 5 * 60 * 1000)
        });

        try {
            await sendTelegramMessage(
                user.telegramChatId,
                "Sovchilar yangi qurilmadan kirish tasdig'i.\n\n" +
                "Tasdiqlash kodi: " + code +
                "\n\nKod 5 daqiqa amal qiladi. " +
                "Agar bu siz bo'lmasangiz, kodni hech kimga bermang."
            );
        } catch (error) {
            await LoginChallenge.deleteOne({ _id: challenge._id });
            console.error("Login OTP yuborish xatosi:", error.message);

            return sendError(
                res,
                503,
                "Telegram kodini yuborib bo'lmadi. Birozdan keyin qayta urinib ko'ring."
            );
        }

        // Bu cookie hali autentifikatsiya bermaydi.
        // Qurilma faqat OTP tasdiqlangandan keyin ishonchli bo'ladi.
        setDeviceCookie(res, deviceToken);

        return res.json({
            success: true,
            requiresVerification: true,
            challengeToken,
            message: "Telegram hisobingizga tasdiqlash kodi yuborildi."
        });
    })
);

// 2. Telegram OTP kodini tasdiqlash.
app.post(
    "/api/auth/login/verify",
    authLimiter,
    asyncHandler(async (req, res) => {
        const challengeToken = String(
            req.body.challengeToken || ""
        );

        const code = String(req.body.code || "").trim();

        if (!challengeToken || !/^\d{6}$/.test(code)) {
            return sendError(
                res,
                400,
                "Tasdiqlash kodi yoki so'rov ma'lumoti noto'g'ri."
            );
        }

        const challenge = await LoginChallenge.findOne({
            challengeTokenHash: hashDeviceToken(challengeToken)
        });

        if (!challenge) {
            return sendError(
                res,
                400,
                "Tasdiqlash so'rovi topilmadi. Qayta login qiling."
            );
        }

        if (challenge.expiresAt <= new Date()) {
            await LoginChallenge.deleteOne({ _id: challenge._id });
            return sendError(
                res,
                400,
                "Tasdiqlash kodi muddati tugagan. Qayta login qiling."
            );
        }

        if (challenge.attempts >= 5) {
            await LoginChallenge.deleteOne({ _id: challenge._id });
            return sendError(
                res,
                429,
                "Urinishlar soni tugadi. Qayta login qiling."
            );
        }

        const deviceToken = getDeviceToken(req);

        if (
            !deviceToken ||
            !safeHashEqual(
                hashDeviceToken(deviceToken),
                challenge.deviceTokenHash
            )
        ) {
            return sendError(
                res,
                400,
                "Qurilma tasdiqlash ma'lumoti mos kelmadi. Qayta login qiling."
            );
        }

        if (!safeHashEqual(hashAuthCode(code), challenge.otpHash)) {
            challenge.attempts += 1;
            await challenge.save();

            if (challenge.attempts >= 5) {
                await LoginChallenge.deleteOne({ _id: challenge._id });
                return sendError(
                    res,
                    429,
                    "5 ta noto'g'ri urinish. Qayta login qiling."
                );
            }

            return sendError(
                res,
                400,
                "Tasdiqlash kodi noto'g'ri."
            );
        }

        const user = await User.findOne({
            _id: challenge.userId,
            isActive: true
        });

        if (!user) {
            await LoginChallenge.deleteOne({ _id: challenge._id });
            return sendError(res, 401, "Foydalanuvchi topilmadi.");
        }

        const userAgent = String(
            req.headers["user-agent"] || ""
        ).slice(0, 500);

        const deviceLabel = getAuthDeviceLabel(userAgent);

        const trustedDevice = await TrustedDevice.findOneAndUpdate(
            {
                userId: user._id,
                tokenHash: challenge.deviceTokenHash
            },
            {
                $set: {
                    label: deviceLabel,
                    userAgent,
                    lastSeenAt: new Date(),
                    revokedAt: null
                },
            },
            {
                new: true,
                upsert: true,
                setDefaultsOnInsert: true
            }
        );

        const sessionId = await createDeviceSession(
            user,
            trustedDevice,
            userAgent
        );

        await LoginChallenge.deleteOne({
            _id: challenge._id
        });

        setAuthCookie(
            res,
            createToken(user._id, sessionId)
        );

        return res.json({
            success: true,
            message: "Qurilma tasdiqlandi. Tizimga kirdingiz.",
            user: publicUser(user)
        });
    })
);

// 3. OTP kodini 30 soniyadan keyin qayta yuborish.
app.post(
    "/api/auth/login/resend",
    authLimiter,
    asyncHandler(async (req, res) => {
        const challengeToken = String(
            req.body.challengeToken || ""
        );

        if (!challengeToken) {
            return sendError(res, 400, "Tasdiqlash so'rovi topilmadi.");
        }

        const challenge = await LoginChallenge.findOne({
            challengeTokenHash: hashDeviceToken(challengeToken)
        });

        if (!challenge || challenge.expiresAt <= new Date()) {
            if (challenge) {
                await LoginChallenge.deleteOne({ _id: challenge._id });
            }

            return sendError(
                res,
                400,
                "Tasdiqlash muddati tugagan. Qayta login qiling."
            );
        }

        if (challenge.attempts >= 5) {
            await LoginChallenge.deleteOne({ _id: challenge._id });
            return sendError(
                res,
                429,
                "Urinishlar soni tugadi. Qayta login qiling."
            );
        }

        const elapsed = Date.now() - new Date(
            challenge.lastCodeSentAt
        ).getTime();

        if (elapsed < 30 * 1000) {
            const waitSeconds = Math.ceil(
                (30 * 1000 - elapsed) / 1000
            );

            return sendError(
                res,
                429,
                "Yangi kodni " + waitSeconds + " soniyadan keyin so'rang."
            );
        }

        const user = await User.findOne({
            _id: challenge.userId,
            isActive: true
        }).select("+telegramChatId");

        if (!user?.telegramChatId) {
            return sendError(
                res,
                400,
                "Telegram hisob ma'lumoti topilmadi."
            );
        }

        const code = String(randomInt(100000, 1000000));

        await sendTelegramMessage(
            user.telegramChatId,
            "Sovchilar yangi qurilmadan kirish tasdig'i.\n\n" +
            "Yangi tasdiqlash kodi: " + code +
            "\n\nKod 5 daqiqa amal qiladi. Uni hech kimga bermang."
        );

        challenge.otpHash = hashAuthCode(code);
        challenge.attempts = 0;
        challenge.lastCodeSentAt = new Date();
        challenge.expiresAt = new Date(Date.now() + 5 * 60 * 1000);

        await challenge.save();

        return res.json({
            success: true,
            message: "Yangi tasdiqlash kodi Telegram'ga yuborildi."
        });
    })
);

app.get(
    "/api/auth/me",
    requireAuth,
    asyncHandler(async (req, res) => {
        res.json({
            success: true,
            user: publicUser(req.user)
        });
    })
);

// ======================================================
// WALLET — FOYDALANUVCHINING DIAMOND BALANSI
// ======================================================
app.get(
    "/api/wallet",
    requireAuth,
    asyncHandler(async (req, res) => {
        const userId = req.user._id;

        const [wallet, transactions] = await Promise.all([
            Wallet.findOne({ userId }).lean(),

            WalletTransaction.find({ userId })
                .sort({ createdAt: -1 })
                .limit(30)
                .select("type amount balanceAfter referenceType description createdAt")
                .lean()
        ]);

        res.json({
            success: true,
            wallet: {
                balance: wallet?.balance ?? 0,
                currency: "diamond"
            },
            transactions: transactions.map(item => ({
                id: String(item._id),
                type: item.type,
                amount: item.amount,
                balanceAfter: item.balanceAfter,
                referenceType: item.referenceType,
                description: item.description,
                createdAt: item.createdAt
            }))
        });
    })
);

app.use("/api/diamond-payments", createDiamondPaymentRouter({
    requireAuth,
    getR2Client,
    io,
    schedulePushNotification
}));

// Foydalanuvchining bloklanganlar ro'yxatini olish.
app.get(
    "/api/blocked-users",
    requireAuth,
    asyncHandler(async (req, res) => {
        const blockedUsers = await Block.find({
            blocker: req.user._id
        })
            .populate(
                "blocked",
                "name username age gender region district bio avatar isOnline lastSeen"
            )
            .sort({ createdAt: -1 });

        const result = blockedUsers
            .filter(item => item.blocked && item.blocked.isActive !== false)
            .map(item => ({
                ...publicUser(item.blocked),
                blockedAt: item.createdAt
            }));

        res.json({
            success: true,
            users: result,
            total: result.length
        });
    })
);

// ======================================================
// CHATME DEVICE MANAGEMENT
// ======================================================

// Foydalanuvchining qurilmalari va sessiyalari.
app.get(
    "/api/auth/devices",
    requireAuth,
    asyncHandler(async (req, res) => {
        const userId = req.user._id;
        const currentSessionId = String(req.authSession.sessionId);

        const devices = await TrustedDevice.find({
            userId
        }).sort({ lastSeenAt: -1 }).lean();

        const sessions = await AuthSession.find({
            userId,
            revokedAt: null,
            expiresAt: { $gt: new Date() }
        }).select("sessionId deviceId deviceLabel lastSeenAt expiresAt").lean();

        const activeByDevice = new Map();

        for (const session of sessions) {
            const key = String(session.deviceId);
            const previous = activeByDevice.get(key);

            if (!previous || new Date(session.lastSeenAt) > new Date(previous.lastSeenAt)) {
                activeByDevice.set(key, session);
            }
        }

        const result = devices.map(device => {
            const activeSession = activeByDevice.get(String(device._id));

            return {
                id: String(device._id),
                label: device.label || "Noma'lum qurilma",
                userAgent: device.userAgent || "",
                lastSeenAt: device.lastSeenAt,
                revokedAt: device.revokedAt || null,
                isCurrent:
                    String(device._id) === String(req.authSession.deviceId),
                isActive: Boolean(activeSession && !device.revokedAt)
            };
        });

        res.json({
            success: true,
            devices: result
        });
    })
);

// Bitta qurilmani yoki barcha boshqa qurilmalarni chiqarish.
app.delete(
    "/api/auth/devices/:deviceId",
    requireAuth,
    asyncHandler(async (req, res) => {
        const deviceId = String(req.params.deviceId || "");

        if (!mongoose.isValidObjectId(deviceId)) {
            return sendError(res, 400, "Qurilma identifikatori noto'g'ri.");
        }

        const device = await TrustedDevice.findOne({
            _id: deviceId,
            userId: req.user._id
        });

        if (!device) {
            return sendError(res, 404, "Qurilma topilmadi.");
        }

        const now = new Date();

        device.revokedAt = now;
        await device.save();

        const activeSessions = await AuthSession.find({
            userId: req.user._id,
            deviceId: device._id,
            revokedAt: null
        }).select("sessionId");

        const sessionIds = activeSessions.map(item => String(item.sessionId));

        await AuthSession.updateMany(
            {
                userId: req.user._id,
                deviceId: device._id,
                revokedAt: null
            },
            {
                $set: {
                    revokedAt: now,
                    revokeReason: "device_revoked"
                }
            }
        );

        for (const sessionId of sessionIds) {
            disconnectSessionSockets(sessionId);
        }

        const currentSessionRevoked = sessionIds.includes(
            String(req.authSession.sessionId)
        );

        if (currentSessionRevoked) {
            clearAuthCookie(res);
        }

        return res.json({
            success: true,
            currentSessionRevoked,
            message: currentSessionRevoked
                ? "Joriy qurilma hisobdan chiqarildi."
                : "Qurilma hisobdan chiqarildi."
        });
    })
);

// Barcha boshqa qurilmalarni hisobdan chiqarish.
app.post(
    "/api/auth/devices/revoke-others",
    requireAuth,
    asyncHandler(async (req, res) => {
        const userId = req.user._id;
        const currentDeviceId = req.authSession.deviceId;
        const now = new Date();

        const otherDevices = await TrustedDevice.find({
            userId,
            _id: { $ne: currentDeviceId },
            revokedAt: null
        }).select("_id").lean();

        const otherDeviceIds = otherDevices.map(device => device._id);

        if (otherDeviceIds.length === 0) {
            return res.json({
                success: true,
                revokedDevices: 0,
                message: "Boshqa faol qurilmalar topilmadi."
            });
        }

        await TrustedDevice.updateMany(
            {
                userId,
                _id: { $in: otherDeviceIds },
                revokedAt: null
            },
            {
                $set: { revokedAt: now }
            }
        );

        const activeSessions = await AuthSession.find({
            userId,
            deviceId: { $in: otherDeviceIds },
            revokedAt: null
        }).select("sessionId").lean();

        await AuthSession.updateMany(
            {
                userId,
                deviceId: { $in: otherDeviceIds },
                revokedAt: null
            },
            {
                $set: {
                    revokedAt: now,
                    revokeReason: "other_devices_revoked"
                }
            }
        );

        for (const session of activeSessions) {
            disconnectSessionSockets(String(session.sessionId));
        }

        return res.json({
            success: true,
            revokedDevices: otherDeviceIds.length,
            message: "Boshqa qurilmalar hisobdan chiqarildi."
        });
    })
);

app.post("/api/auth/logout", requireAuth, asyncHandler(async (req, res) => {
    const sessionId = String(req.authSession.sessionId);

    await AuthSession.updateOne(
        {
            sessionId,
            userId: req.user._id,
            revokedAt: null
        },
        {
            $set: {
                revokedAt: new Date(),
                revokeReason: "logout"
            }
        }
    );

    disconnectSessionSockets(sessionId);
    clearAuthCookie(res);

    res.json({
        success: true,
        message: "Tizimdan chiqdingiz."
    });
}));

async function createDeletionJobForUser(user) {
    const requestToken = randomBytes(32).toString("base64url");
    let job = await AccountDeletionJob.findOne({ userId: user._id });
    if (job?.status === "processing") {
        throw Object.assign(new Error("Akkauntni o‘chirish jarayoni davom etmoqda."), { statusCode: 409 });
    }
    if (job) {
        job.status = "pending";
        job.tokenHash = hashAuthCode(requestToken);
        job.expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
        job.lastErrorCode = "";
        await job.save();
    } else {
        job = await AccountDeletionJob.create({
            userId: user._id,
            tokenHash: hashAuthCode(requestToken),
            status: "pending",
            expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
        });
    }
    return { job, requestToken };
}

app.delete("/api/account", accountDeletionLimiter, requireAuth, asyncHandler(async (req, res) => {
    const password = String(req.body?.password || "");
    const user = await User.findById(req.user._id).select("+password +telegramChatId");
    if (!user?.password || !password || !(await bcrypt.compare(password, user.password))) {
        return sendError(res, 401, "Parol noto‘g‘ri. Akkaunt o‘chmadi.");
    }
    const { job, requestToken } = await createDeletionJobForUser(user);
    const result = await completeAccountDeletion(user, job);
    clearAuthCookie(res);
    clearDeviceCookie(res);
    return res.json({ ...result, requestToken, message: "Akkaunt va unga bog‘liq ma’lumotlar o‘chirildi." });
}));

app.post("/api/public/account-deletion-requests", accountDeletionLimiter, asyncHandler(async (req, res) => {
    const username = cleanText(req.body?.username, 30).toLowerCase();
    const password = String(req.body?.password || "");
    if (!/^[a-z0-9_]{3,30}$/.test(username) || !password) {
        return sendError(res, 400, "Login va parolni kiriting.");
    }
    const user = await User.findOne({ username }).select("+password +telegramChatId");
    if (!user?.password || !(await bcrypt.compare(password, user.password))) {
        return sendError(res, 401, "Login yoki parol noto‘g‘ri.");
    }
    const { job, requestToken } = await createDeletionJobForUser(user);
    const result = await completeAccountDeletion(user, job);
    return res.json({ ...result, requestToken, message: "Akkaunt va unga bog‘liq ma’lumotlar o‘chirildi." });
}));

app.get("/api/public/account-deletion-requests/:token", accountDeletionLimiter, asyncHandler(async (req, res) => {
    const token = String(req.params.token || "");
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return sendError(res, 404, "So‘rov topilmadi.");
    const job = await AccountDeletionJob.findOne({
        tokenHash: hashAuthCode(token),
        expiresAt: { $gt: new Date() }
    }).select("status attempts updatedAt").lean();
    if (!job) return sendError(res, 404, "So‘rov topilmadi yoki muddati tugagan.");
    return res.json({ success: true, status: job.status, updatedAt: job.updatedAt });
}));

app.get("/api/public/compliance-config", async (req, res) => {
    return res.json({
        appName: "Sovchilar",
        contactEmail: process.env.PRIVACY_CONTACT_EMAIL || process.env.SUPPORT_EMAIL || ""
    });
});

// ======================================================
// 10. PROFILE ROUTES
// ======================================================

app.get(
    "/api/profile",
    requireAuth,
    asyncHandler(async (req, res) => {
        res.json({
            success: true,
            user: publicUser(req.user)
        });
    })
);


app.put(
    "/api/profile",
    requireAuth,
    upload.single("avatar"),
    asyncHandler(async (req, res) => {
        const user = req.user;

        if (req.body.name !== undefined) {
            const name = cleanText(req.body.name, 60);

            if (!name) {
                return sendError(res, 400, "Ism bo'sh bo'lishi mumkin emas.");
            }

            user.name = name;
        }

        if (req.body.age !== undefined) {
            const age = Number(req.body.age);

            if (!Number.isInteger(age) || age < 18 || age > 100) {
                return sendError(res, 400, "Yosh noto'g'ri.");
            }

            user.age = age;
        }

        if (req.body.gender !== undefined) {
            const gender = cleanText(req.body.gender, 20);

            if (!["male", "female", "other"].includes(gender)) {
                return sendError(res, 400, "Jins qiymati noto'g'ri.");
            }

            user.gender = gender;
        }

        if (req.body.region !== undefined) {
            const region = cleanText(req.body.region, 100);

            if (!region) {
                return sendError(res, 400, "Viloyat tanlanishi kerak.");
            }

            user.region = region;
        }

        if (req.body.district !== undefined) {
            user.district = cleanText(req.body.district, 100);
        }

        if (req.body.maritalStatus !== undefined) {
            const maritalStatus = cleanText(req.body.maritalStatus, 20);

            if (!["single", "divorced"].includes(maritalStatus)) {
                return sendError(res, 400, "Oilaviy holat noto'g'ri.");
            }

            user.maritalStatus = maritalStatus;
        }

        if (req.body.childrenCount !== undefined) {
            const childrenCount = cleanText(req.body.childrenCount, 10);

            if (!["", "none", "1", "2", "3", "4", "5+"].includes(childrenCount)) {
                return sendError(res, 400, "Farzandlar soni noto'g'ri.");
            }

            user.childrenCount = childrenCount;
        }

        if (user.maritalStatus === "divorced" && !user.childrenCount) {
            return sendError(res, 400, "Farzandlar sonini tanlang.");
        }

        if (user.maritalStatus === "single") {
            user.childrenCount = "";
        }

        if (req.body.bio !== undefined) {
            user.bio = cleanText(req.body.bio, 1000);
        }

        if (req.body.interests !== undefined) {
            user.interests = parseArray(req.body.interests);
        }

        if (req.body.languages !== undefined) {
            user.languages = parseArray(req.body.languages);
        }

        if (req.body.intention !== undefined) {
            const intention = cleanText(req.body.intention, 30);

            if (!["friendship", "communication", "serious", "other"].includes(intention)) {
                return sendError(res, 400, "Tanishuv maqsadi noto'g'ri.");
            }

            user.intention = intention;
        }

        if (req.file) {
            user.avatar = await processAvatar(req.file);
        }

        await user.save();

        res.json({
            success: true,
            message: "Profil yangilandi.",
            user: publicUser(user)
        });
    })
);


app.get(
    "/api/users/:id/avatar",
    requireAuth,
    asyncHandler(async (req, res) => {
        if (!isValidObjectId(req.params.id)) {
            return sendError(res, 400, "Foydalanuvchi ID noto'g'ri.");
        }

        const user = await User.findOne({ _id: req.params.id, isActive: true }).select("avatar");

        if (!user || !user.avatar?.data) {
            return sendError(res, 404, "Rasm topilmadi.");
        }

        if (String(req.user._id) !== String(req.params.id) && await Block.exists({
            $or: [
                { blocker: req.user._id, blocked: req.params.id },
                { blocker: req.params.id, blocked: req.user._id }
            ]
        })) {
            return sendError(res, 403, "Bu rasmga kirish mumkin emas.");
        }

        res.set("Content-Type", user.avatar.contentType || "image/webp");
        res.set("Cache-Control", "private, no-store");
        res.send(user.avatar.data);
    })
);

// ======================================================
// 11. USERS: SEARCH AND FILTER
// ======================================================

app.get(
    "/api/users",
    requireAuth,
    asyncHandler(async (req, res) => {
        const {
            search = "",
            gender = "",
            region = "",
            district = "",
            intention = "",
            language = "",
            ageMin = 18,
            ageMax = 100,
            online = ""
        } = req.query;

        const minAge = Math.max(18, Number(ageMin) || 18);
        const maxAge = Math.min(100, Number(ageMax) || 100);

        if (minAge > maxAge) {
            return sendError(res, 400, "Yosh oralig'i noto'g'ri.");
        }

        const blocked = await Block.find({
            $or: [
                { blocker: req.user._id },
                { blocked: req.user._id }
            ]
        }).select("blocker blocked");

        const blockedIds = blocked.flatMap(item => [
            String(item.blocker),
            String(item.blocked)
        ]);

        const query = {
            _id: {
                $nin: [
                    req.user._id,
                    ...blockedIds.map(id => new mongoose.Types.ObjectId(id))
                ]
            },
            isActive: true
        };

        if (gender) query.gender = gender;
        if (region) query.region = cleanText(region, 100);
        if (district) query.district = cleanText(district, 100);
        if (intention) query.intention = intention;
        if (online === "true") query.isOnline = true;

        if (language) {
            query.languages = cleanText(language, 50);
        }

        const searchText = cleanText(search, 100);

        if (searchText) {
            query.$or = [
                { name: { $regex: searchText, $options: "i" } },
                { region: { $regex: searchText, $options: "i" } },
                { district: { $regex: searchText, $options: "i" } },
                { bio: { $regex: searchText, $options: "i" } }
            ];
        }

        const page = Math.max(1, Number(req.query.page) || 1);
        const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 30));

        const [users, total] = await Promise.all([
            User.find(query)
                .select("-avatar.data -pushTokens")
                .sort({ isOnline: -1, lastSeen: -1 })
                .skip((page - 1) * limit)
                .limit(limit)
                .lean(),

            User.countDocuments(query)
        ]);

        const result = users.map(publicUser);

        res.json({
            success: true,
            users: result,
            data: result,
            total,
            page,
            limit,
            pages: Math.ceil(total / limit)
        });
    })
);

app.get(
    "/api/users/:id",
    requireAuth,
    asyncHandler(async (req, res) => {
        if (!isValidObjectId(req.params.id)) {
            return sendError(res, 400, "ID noto'g'ri.");
        }

        const user = await User.findOne({
            _id: req.params.id,
            isActive: true
        }).select("-avatar.data -pushTokens").lean();

        if (!user) {
            return sendError(res, 404, "Foydalanuvchi topilmadi.");
        }

        const blocked = await Block.findOne({
            $or: [
                { blocker: req.user._id, blocked: user._id },
                { blocker: user._id, blocked: req.user._id }
            ]
        });

        if (blocked) {
            return sendError(res, 403, "Bu profilga kirish mumkin emas.");
        }

        res.json({
            success: true,
            user: publicUser(user)
        });
    })
);

// ======================================================
// 12. CONVERSATIONS
// ======================================================

async function usersAreBlocked(userA, userB) {
    return Boolean(await Block.findOne({
        $or: [
            { blocker: userA, blocked: userB },
            { blocker: userB, blocked: userA }
        ]
    }));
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
        Boolean(user.avatar?.data)
    );
}

app.get(
    "/api/conversations",
    requireAuth,
    asyncHandler(async (req, res) => {
        const conversations = await Conversation.find({
            participants: req.user._id
        })
            .populate("participants", "name age region district avatar.contentType avatar.updatedAt isOnline lastSeen")
            .populate("lastMessage", "text type sender createdAt isRead")
            .sort({ lastMessageAt: -1 });

        const result = conversations
            .filter(conversation => {
                return conversation.participants.length === 2 &&
                    conversation.participants.every(Boolean);
            })
            .map(conversation => {
                const otherUser = conversation.participants.find(
                    user => String(user._id) !== String(req.user._id)
                );

                if (!otherUser) return null;

                // FACE_CHAT_LIST_PRIVACY
                const faceChatLocked =
                    Boolean(conversation.faceChat?.required) &&
                    conversation.faceChat.status !== "unlocked";

                return {
                    id: String(conversation._id),
                    _id: String(conversation._id),
                    user: publicUser(otherUser),
                    participants: conversation.participants.map(publicUser),
                    lastMessage: !faceChatLocked && conversation.lastMessage
                        ? {
                            id: String(conversation.lastMessage._id),
                            text: conversation.lastMessage.text,
                            type: conversation.lastMessage.type,
                            sender: String(conversation.lastMessage.sender),
                            createdAt: conversation.lastMessage.createdAt,
                            isRead: conversation.lastMessage.isRead
                        }
                        : null,
                    lastMessageText: faceChatLocked ? "Face-to-Chat tanishuvi kutilmoqda" : conversation.lastMessageText,
                    lastMessageAt: faceChatLocked ? null : conversation.lastMessageAt,
                    unreadCount: conversation.unreadCounts?.get(String(req.user._id)) || 0,
                    faceChat: {
                        required: Boolean(conversation.faceChat?.required),
                        status: conversation.faceChat?.status || "not_required"
                    }
                };
            })
            .filter(Boolean);

        res.json({
            success: true,
            conversations: result,
            data: result
        });
    })
);

app.post(
    "/api/conversations",
    requireAuth,
    asyncHandler(async (req, res) => {
        if (!isProfileComplete(req.user)) {
            return sendError(
                res,
                403,
                "Suhbat boshlashdan oldin profilingizni to'liq to'ldiring."
            );
        }

        const targetId = req.body.userId || req.body.receiverId;

        if (!isValidObjectId(targetId)) {
            return sendError(res, 400, "Suhbat uchun foydalanuvchi ID noto'g'ri.");
        }

        if (String(targetId) === String(req.user._id)) {
            return sendError(res, 400, "O'zingiz bilan suhbat yarata olmaysiz.");
        }

        const targetUser = await User.findOne({
            _id: targetId,
            isActive: true
        });

        if (!targetUser) {
            return sendError(res, 404, "Foydalanuvchi topilmadi.");
        }

        if (await usersAreBlocked(req.user._id, targetUser._id)) {
            return sendError(res, 403, "Bu foydalanuvchi bilan suhbatlashib bo'lmaydi.");
        }

        let conversation = await Conversation.findOne({
            participants: {
                $all: [req.user._id, targetUser._id],
                $size: 2
            }
        });

        if (!conversation) {
            conversation = await Conversation.create({
                participants: [req.user._id, targetUser._id],
                unreadCounts: {
                    [String(req.user._id)]: 0,
                    [String(targetUser._id)]: 0
                },
                // FACE_CHAT_CREATE_INITIALIZED
                faceChat: {
                    required: true,
                    status: "pending",
                    startedBy: req.user._id,
                    participants: [
                        { user: req.user._id },
                        { user: targetUser._id }
                    ],
                    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
                }
            });
        }

        res.status(201).json({
            success: true,
            conversation: {
                id: String(conversation._id),
                _id: String(conversation._id),
                user: publicUser(targetUser)
            }
        });
    })
);

// ======================================================
// 13. MESSAGES
// ======================================================


app.get(
    "/api/conversations/:id/messages",
    requireAuth,
    asyncHandler(async (req, res) => {
        const conversationId = req.params.id;

        if (!isValidObjectId(conversationId)) {
            return sendError(res, 400, "Suhbat ID noto'g'ri.");
        }

        const conversation = await Conversation.findOne({
            _id: conversationId,
            participants: req.user._id
        });

        if (!conversation) {
            return sendError(res, 404, "Suhbat topilmadi.");
        }



        const page = Math.max(1, Number(req.query.page) || 1);
        const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));

        const messages = await Message.find({
            conversation: conversationId
        })
            // Tarix ro'yxatida media Bufferlarini API javobiga qo'shmaymiz.
            .select("-image.data -audio.data")
            .sort({ createdAt: -1 })
            .skip((page - 1) * limit)
            .limit(limit)
            .lean();

        const result = messages.reverse().map(message => ({
            id: String(message._id),
            _id: String(message._id),
            conversationId: String(message.conversation),
            senderId: String(message.sender),
            receiverId: String(message.receiver),
            type: message.type,
            text: message.text,
            imageUrl: (message.image?.contentType || message.image?.updatedAt)
                ? `/api/messages/${message._id}/image`
                : null,
            callData: message.callData || null,
            isRead: Boolean(message.isRead),
            createdAt: message.createdAt
        }));

        res.json({
            success: true,
            messages: result,
            data: result,
            page,
            limit
        });
    })
);


// Xabar rasmini ko'rsatish.
app.get(
    "/api/messages/:id/image",
    requireAuth,
    asyncHandler(async (req, res) => {
        if (!isValidObjectId(req.params.id)) {
            return sendError(res, 400, "Xabar ID noto'g'ri.");
        }

        const message = await Message.findById(req.params.id);

        if (!message || message.type !== "image" || !message.image?.data) {
            return sendError(res, 404, "Rasm topilmadi.");
        }

        const isParticipant =
            String(message.sender) === String(req.user._id) ||
            String(message.receiver) === String(req.user._id);

        if (!isParticipant) {
            return sendError(res, 403, "Bu rasmga ruxsat yo'q.");
        }

        const conversation = await Conversation.findOne({
            _id: message.conversation,
            participants: req.user._id
        });

        if (!conversation) {
            return sendError(res, 403, "Bu suhbatga ruxsat yo'q.");
        }


        res.set("Content-Type", message.image.contentType || "image/webp");
        res.send(message.image.data);
    })
);

// Matnli xabar yuborish.

app.post(
    "/api/messages",
    requireAuth,
    chatUpload.single("image"),
    asyncHandler(async (req, res) => {
        if (!isProfileComplete(req.user)) {
            return sendError(res, 403, "Xabar yuborishdan oldin profilingizni to'liq to'ldiring.");
        }

        const conversationId = req.body.conversationId;
        const text = cleanText(req.body.text, 5000);
        const imageFile = req.file || null;

        if (!isValidObjectId(conversationId)) {
            return sendError(res, 400, "Suhbat ID noto'g'ri.");
        }

        if (!text && !imageFile) {
            return sendError(res, 400, "Xabar yoki rasm yuborilishi kerak.");
        }
        if (text && imageFile) {
            return sendError(res, 400, "Rasmni alohida yuboring.");
        }

        const conversation = await Conversation.findOne({
            _id: conversationId,
            participants: req.user._id
        });

        if (!conversation) {
            return sendError(res, 404, "Suhbat topilmadi.");
        }


        const receiver = conversation.participants.find(
            id => String(id) !== String(req.user._id)
        );

        if (!receiver) {
            return sendError(res, 400, "Xabar qabul qiluvchi topilmadi.");
        }

        if (await usersAreBlocked(req.user._id, receiver)) {
            return sendError(res, 403, "Xabar yuborish mumkin emas.");
        }

        let image = null;
        if (imageFile) {
            image = await processAvatar(imageFile);
        }

        const messageType = imageFile ? "image" : "text";
        const previewText = imageFile ? "📷 Rasm" : text;

        const message = await Message.create({
            conversation: conversation._id,
            sender: req.user._id,
            receiver,
            type: messageType,
            text: imageFile ? "" : text,
            image,
            isRead: false,
            readAt: null
        });

        const receiverId = String(receiver);
        const updatedConversation = await Conversation.findOneAndUpdate(
            { _id: conversation._id, participants: req.user._id },
            {
                $set: {
                    lastMessage: message._id,
                    lastMessageText: previewText,
                    lastMessageAt: message.createdAt
                },
                $inc: { [`unreadCounts.${receiverId}`]: 1 }
            },
            { new: true }
        ).select("unreadCounts");
        const unreadCount = Number(updatedConversation?.unreadCounts?.get(receiverId) || 0);

        const responseMessage = {
            id: String(message._id),
            _id: String(message._id),
            conversationId: String(conversation._id),
            senderId: String(req.user._id),
            receiverId,
            type: messageType,
            text: message.text,
            imageUrl: imageFile
                ? `/api/messages/${message._id}/image`
                : null,
            isRead: false,
            unreadCount,
            createdAt: message.createdAt
        };

        io.to(`user:${receiverId}`).emit("message:new", responseMessage);
        io.to(`user:${String(req.user._id)}`).emit("message:sent", responseMessage);
        io.to(`conversation:${conversationId}`).emit("conversation:updated", {
            conversationId,
            lastMessage: responseMessage
        });

        // Vercel waitUntil'ni javob qaytarishdan oldin ro'yxatdan o'tkazamiz.
        schedulePushNotification(
            receiverId,
            req.user._id,
            req.user.name,
            previewText || "Yangi xabar",
            { conversationId: String(conversation._id), messageId: String(message._id) }
        );

        res.status(201).json({
            success: true,
            message: responseMessage,
            data: responseMessage
        });
    })
);


// Rasmli xabar yuborish.
app.post(
    "/api/conversations/:id/messages/image",
    requireAuth,
    upload.single("image"),
    asyncHandler(async (req, res) => {
        if (!isProfileComplete(req.user)) {
            return sendError(res, 403, "Rasm yuborishdan oldin profilingizni to'liq to'ldiring.");
        }

        const conversationId = req.params.id;

        if (!isValidObjectId(conversationId)) {
            return sendError(res, 400, "Suhbat ID noto'g'ri.");
        }

        if (!req.file) {
            return sendError(res, 400, "Rasm tanlanmagan.");
        }

        const conversation = await Conversation.findOne({
            _id: conversationId,
            participants: req.user._id
        });

        if (!conversation) {
            return sendError(res, 404, "Suhbat topilmadi.");
        }


        const receiver = conversation.participants.find(
            id => String(id) !== String(req.user._id)
        );

        if (!receiver || await usersAreBlocked(req.user._id, receiver)) {
            return sendError(res, 403, "Rasm yuborish mumkin emas.");
        }

        const image = await processAvatar(req.file);

        const message = await Message.create({
            conversation: conversation._id,
            sender: req.user._id,
            receiver,
            type: "image",
            text: "Rasm",
            image
        });

        const receiverId = String(receiver);
        const updatedConversation = await Conversation.findOneAndUpdate(
            { _id: conversation._id, participants: req.user._id },
            {
                $set: {
                    lastMessage: message._id,
                    lastMessageText: "Rasm",
                    lastMessageAt: message.createdAt
                },
                $inc: { [`unreadCounts.${receiverId}`]: 1 }
            },
            { new: true }
        ).select("unreadCounts");
        const unreadCount = Number(updatedConversation?.unreadCounts?.get(receiverId) || 0);

        const responseMessage = {
            id: String(message._id),
            _id: String(message._id),
            conversationId: String(conversation._id),
            senderId: String(req.user._id),
            receiverId,
            type: "image",
            text: "Rasm",
            imageUrl: `/api/messages/${message._id}/image`,
            isRead: false,
            unreadCount,
            createdAt: message.createdAt
        };

        io.to(`user:${receiverId}`).emit("message:new", responseMessage);
        io.to(`user:${String(req.user._id)}`).emit("message:sent", responseMessage);

        schedulePushNotification(
            receiverId,
            req.user._id,
            req.user.name,
            "Rasm",
            { conversationId: String(conversation._id), messageId: String(message._id) }
        );

        res.status(201).json({
            success: true,
            message: responseMessage,
            data: responseMessage
        });
    })
);


// Tanlangan xabarlarni ikkala foydalanuvchidan ham o'chirish.
app.delete(
    "/api/conversations/:id/messages",
    requireAuth,
    asyncHandler(async (req, res) => {
        const conversationId = req.params.id;
        const messageIds = req.body.messageIds;

        if (!isValidObjectId(conversationId)) {
            return sendError(res, 400, "Suhbat ID noto'g'ri.");
        }

        if (
            !Array.isArray(messageIds) ||
            messageIds.length === 0 ||
            messageIds.length > 100
        ) {
            return sendError(res, 400, "O'chiriladigan xabarlarni tanlang.");
        }

        if (!messageIds.every(id => isValidObjectId(id))) {
            return sendError(res, 400, "Xabar ID noto'g'ri.");
        }

        const conversation = await Conversation.findOne({
            _id: conversationId,
            participants: req.user._id
        });

        if (!conversation) {
            return sendError(res, 404, "Suhbat topilmadi.");
        }

        const uniqueIds = [...new Set(messageIds.map(String))];

        const messages = await Message.find({
            _id: { $in: uniqueIds },
            conversation: conversationId
        }).select("_id");

       if (messages.length === 0) {
    return sendError(
        res,
        404,
        "O'chiriladigan xabarlar topilmadi yoki allaqachon o'chirilgan."
    );
}

        const deletedIds = messages.map(message => String(message._id));

        await Message.deleteMany({
            _id: { $in: deletedIds },
            conversation: conversationId
        });

        // Agar oxirgi xabar o'chirilgan bo'lsa,
        // suhbatdagi oxirgi saqlangan xabarni yangilaymiz.
        if (deletedIds.includes(String(conversation.lastMessage))) {
            const lastMessage = await Message.findOne({
                conversation: conversationId
            }).sort({ createdAt: -1 });

            conversation.lastMessage = lastMessage?._id || null;
            conversation.lastMessageText = lastMessage?.text || "";
            conversation.lastMessageAt = lastMessage?.createdAt || conversation.createdAt;

            await conversation.save();
        }

        const eventData = {
            conversationId: String(conversationId),
            messageIds: deletedIds
        };

        // Suhbatning ikkala ishtirokchisiga ham xabar beramiz.
        io.to(`conversation:${conversationId}`).emit(
            "message:deleted",
            eventData
        );

        res.json({
            success: true,
            message: "Tanlangan xabarlar o'chirildi.",
            deletedIds
        });
    })
);


// Xabarni o'qilgan deb belgilash.

app.patch(
    "/api/conversations/:id/read",
    requireAuth,
    asyncHandler(async (req, res) => {
        const conversationId = req.params.id;
        const userId = String(req.user._id);

        if (!isValidObjectId(conversationId)) {
            return sendError(res, 400, "Suhbat ID noto'g'ri.");
        }

        const conversation = await Conversation.findOne({
            _id: conversationId,
            participants: req.user._id
        });

        if (!conversation) {
            return sendError(res, 404, "Suhbat topilmadi.");
        }

        // FACE-TO-CHAT: video bildirishnomasini o'qilgan deb belgilash
        if (
            conversation.faceChat?.required &&
            conversation.faceChat.status !== "unlocked"
        ) {
            await Conversation.updateOne(
                { _id: conversation._id, participants: req.user._id },
                { $set: { [`unreadCounts.${userId}`]: 0 } }
            );

            return res.json({
                success: true,
                updatedCount: 0,
                faceChatCleared: true
            });
        }

        const unreadMessages = await Message.find({
            conversation: conversation._id,
            receiver: req.user._id,
            isRead: false
        }).select("_id sender");

        if (unreadMessages.length === 0) {
            await Conversation.updateOne(
                { _id: conversation._id, participants: req.user._id },
                { $set: { [`unreadCounts.${userId}`]: 0 } }
            );

            return res.json({
                success: true,
                updatedCount: 0
            });
        }

        const readAt = new Date();

        const messageIds = unreadMessages.map(message => message._id);

        await Message.updateMany(
            {
                _id: { $in: messageIds },
                receiver: req.user._id,
                isRead: false
            },
            {
                $set: {
                    isRead: true,
                    readAt
                }
            }
        );

        await Conversation.updateOne(
            { _id: conversation._id, participants: req.user._id },
            { $set: { [`unreadCounts.${userId}`]: 0 } }
        );

        const senderIds = [
            ...new Set(unreadMessages.map(message => String(message.sender)))
        ];

        for (const senderId of senderIds) {
            const senderMessageIds = unreadMessages
                .filter(message => String(message.sender) === senderId)
                .map(message => String(message._id));

            io.to(`user:${senderId}`).emit("message:read", {
                conversationId: String(conversation._id),
                messageIds: senderMessageIds,
                readerId: userId,
                readAt
            });
        }

        res.json({
            success: true,
            updatedCount: messageIds.length,
            messageIds: messageIds.map(String)
        });
    })
);


// ======================================================
// 14. BLOCK AND REPORT
// ======================================================

app.post(
    "/api/users/:id/block",
    requireAuth,
    asyncHandler(async (req, res) => {
        const targetId = req.params.id;

        if (!isValidObjectId(targetId) || String(targetId) === String(req.user._id)) {
            return sendError(res, 400, "Foydalanuvchi ID noto'g'ri.");
        }

        const target = await User.findById(targetId);

        if (!target) {
            return sendError(res, 404, "Foydalanuvchi topilmadi.");
        }

        const pendingFaceChats = await Conversation.find({
            participants: { $all: [req.user._id, target._id], $size: 2 },
            "faceChat.required": true,
            "faceChat.status": "pending"
        });

        for (const conversation of pendingFaceChats) {
            await deleteFaceChatVideos(conversation);
            conversation.faceChat.status = "declined";
            await conversation.save();

            for (const userId of conversation.participants.map(String)) {
                io.to(`user:${userId}`).emit("face-chat:declined", {
                    conversationId: String(conversation._id)
                });
            }
        }

        await Block.updateOne(
            {
                blocker: req.user._id,
                blocked: target._id
            },
            {
                $setOnInsert: {
                    blocker: req.user._id,
                    blocked: target._id
                }
            },
            { upsert: true }
        );

        res.json({
            success: true,
            message: "Foydalanuvchi bloklandi."
        });
    })
);

app.delete(
    "/api/users/:id/block",
    requireAuth,
    asyncHandler(async (req, res) => {
        if (!isValidObjectId(req.params.id)) {
            return sendError(res, 400, "Foydalanuvchi ID noto'g'ri.");
        }

        await Block.deleteOne({
            blocker: req.user._id,
            blocked: req.params.id
        });

        res.json({
            success: true,
            message: "Blokdan chiqarildi."
        });
    })
);

app.post(
    "/api/users/:id/report",
    requireAuth,
    asyncHandler(async (req, res) => {
        const targetId = req.params.id;
        const reason = cleanText(req.body.reason, 1000);

        if (!isValidObjectId(targetId) || String(targetId) === String(req.user._id)) {
            return sendError(res, 400, "Foydalanuvchi ID noto'g'ri.");
        }

        if (!reason) {
            return sendError(res, 400, "Shikoyat sababini yozing.");
        }

        const target = await User.findById(targetId);

        if (!target) {
            return sendError(res, 404, "Foydalanuvchi topilmadi.");
        }

        await Report.create({
            reporter: req.user._id,
            reported: target._id,
            reason
        });

        res.status(201).json({
            success: true,
            message: "Shikoyatingiz qabul qilindi."
        });
    })
);

// ======================================================
// 15. NOT FOUND AND ERROR HANDLING
 // ======================================================
 // FACE-TO-CHAT — R2 VIDEO UPLOAD URL
 // ======================================================

app.post(
    "/api/face-chat/:conversationId/video/upload-url",
    requireAuth,
    asyncHandler(async (req, res) => {
        if (!isProfileComplete(req.user)) {
            return sendError(res, 403, "Video yuborishdan oldin profilingizni to'liq to'ldiring.");
        }

        const conversationId = req.params.conversationId;

        if (!isValidObjectId(conversationId)) {
            return sendError(res, 400, "Suhbat ID noto'g'ri.");
        }

        const contentType = String(req.body?.contentType || "")
            .split(";")[0]
            .trim()
            .toLowerCase();

        if (!["video/webm", "video/mp4"].includes(contentType)) {
            return sendError(res, 400, "Faqat WebM yoki MP4 video yuborish mumkin.");
        }

        const conversation = await Conversation.findOne({
            _id: conversationId,
            participants: req.user._id
        });

        if (!conversation) {
            return sendError(res, 404, "Suhbat topilmadi.");
        }

        if (
            !conversation.faceChat?.required ||
            conversation.faceChat.status !== "pending"
        ) {
            return sendError(res, 409, "Face-to-Chat hozir faol emas.");
        }

        if (await expireFaceChatIfNeeded(conversation)) {
            return sendError(res, 410, "Taklifning 24 soatlik muddati tugagan.");
        }

        const participant = conversation.faceChat.participants.find(
            item => String(item.user?._id || item.user) === String(req.user._id)
        );

        if (!participant) {
            return sendError(res, 403, "Face-to-Chat ishtirokchisi emassiz.");
        }

        const otherUser = conversation.participants.find(
            id => String(id) !== String(req.user._id)
        );

        if (!otherUser || await usersAreBlocked(req.user._id, otherUser)) {
            return sendError(res, 403, "Video yuborish mumkin emas.");
        }

        if (participant.videoKey) {
            return sendError(res, 409, "Videongiz allaqachon yuklangan.");
        }

        const extension = contentType === "video/mp4" ? "mp4" : "webm";
        const videoKey = [
            "face-chat",
            String(conversation._id),
            String(req.user._id),
            randomUUID() + "." + extension
        ].join("/");

        const command = new PutObjectCommand({
            Bucket: process.env.DEFAULT_BUCKET,
            Key: videoKey,
            ContentType: contentType
        });

        const uploadUrl = await getSignedUrl(
            getR2Client(),
            command,
            { expiresIn: 300 }
        );

        participant.pendingVideoKey = videoKey;
        await conversation.save();

        res.json({
            success: true,
            uploadUrl,
            headers: { "Content-Type": contentType },
            expiresIn: 300
        });
    })
);


// ======================================================


 // ======================================================
 // FACE-TO-CHAT — R2 VIDEO UPLOAD CONFIRMATION
 // ======================================================

app.post(
    "/api/face-chat/:conversationId/video/confirm",
    requireAuth,
    asyncHandler(async (req, res) => {
        if (!isProfileComplete(req.user)) {
            return sendError(res, 403, "Video tasdiqlashdan oldin profilingizni to'liq to'ldiring.");
        }

        const conversationId = req.params.conversationId;

        if (!isValidObjectId(conversationId)) {
            return sendError(res, 400, "Suhbat ID noto'g'ri.");
        }

        const conversation = await Conversation.findOne({
            _id: conversationId,
            participants: req.user._id
        });

        if (!conversation) {
            return sendError(res, 404, "Suhbat topilmadi.");
        }

        if (
            !conversation.faceChat?.required ||
            conversation.faceChat.status !== "pending"
        ) {
            return sendError(res, 409, "Face-to-Chat faol emas.");
        }

        if (await expireFaceChatIfNeeded(conversation)) {
            return sendError(res, 410, "Taklif muddati tugagan.");
        }

        const participant = conversation.faceChat.participants.find(
            item => String(item.user?._id || item.user) === String(req.user._id)
        );

        if (!participant) {
            return sendError(res, 403, "Face-to-Chat ishtirokchisi emassiz.");
        }

        if (participant.videoKey) {
            return sendError(res, 409, "Video avval tasdiqlangan.");
        }

        if (!participant.pendingVideoKey) {
            return sendError(res, 409, "Tasdiqlanishi kerak bo'lgan video topilmadi.");
        }

        const otherUser = conversation.participants.find(
            id => String(id) !== String(req.user._id)
        );

        if (!otherUser || await usersAreBlocked(req.user._id, otherUser)) {
            return sendError(res, 403, "Video tasdiqlash mumkin emas.");
        }

        const head = await getR2Client().send(
            new HeadObjectCommand({
                Bucket: process.env.DEFAULT_BUCKET,
                Key: participant.pendingVideoKey
            })
        );

        const size = Number(head.ContentLength || 0);
        const type = String(head.ContentType || "").toLowerCase();

        if (
            size <= 0 ||
            size > 15 * 1024 * 1024 ||
            !["video/webm", "video/mp4"].includes(type)
        ) {
            return sendError(res, 400, "Video hajmi yoki formati noto'g'ri.");
        }

        const hasEarlierVideo = conversation.faceChat.participants.some(
            item => Boolean(item.videoKey)
        );

        if (!hasEarlierVideo) {
            conversation.faceChat.startedBy = req.user._id;
        }

        participant.videoKey = participant.pendingVideoKey;
        participant.pendingVideoKey = "";
        participant.videoUploadedAt = new Date();

        // FACE-TO-CHAT: yangi video uchun qabul qiluvchining unread hisoblagichi
        const receiverKey = String(otherUser);
        const previousUnread = conversation.unreadCounts.get(receiverKey) || 0;
        conversation.unreadCounts.set(receiverKey, previousUnread + 1);

        await conversation.save();

        // FACE-TO-CHAT: ikkinchi ishtirokchiga video tayyorligi haqida xabar
        io.to(`user:${String(otherUser)}`).emit("face-chat:video-ready", {
            conversationId: String(conversation._id),
            senderId: String(req.user._id),
            createdAt: participant.videoUploadedAt
        });

        res.json({
            success: true,
            message: "Video R2 omborida tekshirildi va saqlandi."
        });
    })
);


 // ======================================================
 // FACE-TO-CHAT — PRIVATE VIDEO VIEW URL
 // ======================================================

app.get(
    "/api/face-chat/:conversationId/video/:userId",
    requireAuth,
    asyncHandler(async (req, res) => {
        if (!isProfileComplete(req.user)) {
            return sendError(res, 403, "Videoni ko'rishdan oldin profilingizni to'liq to'ldiring.");
        }

        const { conversationId, userId: targetUserId } = req.params;
        const viewerId = String(req.user._id);

        if (
            !isValidObjectId(conversationId) ||
            !isValidObjectId(targetUserId)
        ) {
            return sendError(res, 400, "ID noto'g'ri.");
        }

        const conversation = await Conversation.findOne({
            _id: conversationId,
            participants: req.user._id
        });

        if (!conversation) {
            return sendError(res, 404, "Suhbat topilmadi.");
        }

        if (
            !conversation.faceChat?.required ||
            !["pending", "unlocked"].includes(conversation.faceChat.status)
        ) {
            return sendError(res, 403, "Face-to-Chat video ko'rish uchun mavjud emas.");
        }

        if (await expireFaceChatIfNeeded(conversation)) {
            return sendError(res, 410, "Taklif muddati tugagan.");
        }

        const isTargetParticipant = conversation.participants.some(
            id => String(id) === String(targetUserId)
        );

        if (!isTargetParticipant) {
            return sendError(res, 403, "Bu foydalanuvchi suhbat ishtirokchisi emas.");
        }

        if (
            viewerId !== String(targetUserId) &&
            await usersAreBlocked(req.user._id, targetUserId)
        ) {
            return sendError(res, 403, "Bloklangan foydalanuvchi videosini ko'rib bo'lmaydi.");
        }

        const targetParticipant = conversation.faceChat.participants.find(
            item => String(item.user?._id || item.user) === String(targetUserId)
        );

        if (!targetParticipant?.videoKey) {
            return sendError(res, 404, "Suhbatdoshingiz videosi hali yuborilmagan.");
        }

        const extension = targetParticipant.videoKey.toLowerCase().endsWith(".mp4")
            ? "video/mp4"
            : "video/webm";

        const command = new GetObjectCommand({
            Bucket: process.env.DEFAULT_BUCKET,
            Key: targetParticipant.videoKey,
            ResponseContentType: extension,
            ResponseCacheControl: "private, no-store"
        });

        const videoUrl = await getSignedUrl(
            getR2Client(),
            command,
            { expiresIn: 180 }
        );

        res.json({
            success: true,
            videoUrl,
            expiresIn: 180
        });
    })
);


 // ======================================================
 // FACE-TO-CHAT — PARTICIPANT STATUS
 // ======================================================

app.get(
    "/api/face-chat/:conversationId/status",
    requireAuth,
    asyncHandler(async (req, res) => {
        if (!isProfileComplete(req.user)) {
            return sendError(res, 403, "Face-to-Chat holatini ko'rishdan oldin profilingizni to'liq to'ldiring.");
        }

        const conversationId = req.params.conversationId;

        if (!isValidObjectId(conversationId)) {
            return sendError(res, 400, "Suhbat ID noto'g'ri.");
        }

        const conversation = await Conversation.findOne({
            _id: conversationId,
            participants: req.user._id
        });

        if (!conversation) {
            return sendError(res, 404, "Suhbat topilmadi.");
        }

        const faceChat = conversation.faceChat;

        if (!faceChat?.required) {
            return sendError(res, 404, "Face-to-Chat talab qilinmaydi.");
        }

        if (faceChat.status === "pending") {
            await expireFaceChatIfNeeded(conversation);
        }

        const myId = String(req.user._id);

        const mine = faceChat.participants.find(
            item => String(item.user?._id || item.user) === myId
        );

        const theirs = faceChat.participants.find(
            item => String(item.user?._id || item.user) !== myId
        );

        if (!mine || !theirs) {
            return sendError(res, 409, "Face-to-Chat ishtirokchilari to'liq emas.");
        }

        if (await usersAreBlocked(req.user._id, theirs.user)) {
            return sendError(res, 403, "Bloklangan foydalanuvchi bilan tanishuv davom ettirilmaydi.");
        }

        res.json({
            success: true,
            faceChat: {
                status: faceChat.status,
                expiresAt: faceChat.expiresAt,
                isInitiator: String(faceChat.startedBy?._id || faceChat.startedBy) === myId,
                mine: {
                    videoUploaded: Boolean(mine.videoKey),
                    videoUploadedAt: mine.videoUploadedAt,
                    viewedTheirVideo: Boolean(mine.viewedAt),
                    consented: Boolean(mine.consentAt)
                },
                theirs: {
                    videoUploaded: Boolean(theirs.videoKey),
                    videoUploadedAt: theirs.videoUploadedAt,
                    viewedTheirVideo: Boolean(theirs.viewedAt),
                    consented: Boolean(theirs.consentAt)
                }
            }
        });
    })
);


 // ======================================================
 // FACE-TO-CHAT — MARK OPPONENT VIDEO AS VIEWED
 // ======================================================

app.post(
    "/api/face-chat/:conversationId/viewed",
    requireAuth,
    asyncHandler(async (req, res) => {
        if (!isProfileComplete(req.user)) {
            return sendError(res, 403, "Videoni ko'rishdan oldin profilingizni to'liq to'ldiring.");
        }

        const conversationId = req.params.conversationId;

        if (!isValidObjectId(conversationId)) {
            return sendError(res, 400, "Suhbat ID noto'g'ri.");
        }

        const conversation = await Conversation.findOne({
            _id: conversationId,
            participants: req.user._id
        });

        if (!conversation) {
            return sendError(res, 404, "Suhbat topilmadi.");
        }

        const faceChat = conversation.faceChat;

        if (!faceChat?.required || faceChat.status !== "pending") {
            return sendError(res, 409, "Face-to-Chat faol emas.");
        }

        if (await expireFaceChatIfNeeded(conversation)) {
            return sendError(res, 410, "Taklif muddati tugagan.");
        }

        const myId = String(req.user._id);

        const mine = faceChat.participants.find(
            item => String(item.user?._id || item.user) === myId
        );

        const theirs = faceChat.participants.find(
            item => String(item.user?._id || item.user) !== myId
        );

        if (!mine || !theirs || !theirs.videoKey) {
            return sendError(res, 409, "Suhbatdoshingiz videosi hali mavjud emas.");
        }

        if (await usersAreBlocked(req.user._id, theirs.user)) {
            return sendError(res, 403, "Bloklangan foydalanuvchi bilan tanishuv davom ettirilmaydi.");
        }

        mine.viewedAt = mine.viewedAt || new Date();

        await conversation.save();

        io.to(`user:${String(theirs.user)}`).emit("face-chat:video-viewed", {
            conversationId: String(conversation._id),
            viewerId: myId
        });

        res.json({
            success: true,
            viewedAt: mine.viewedAt
        });
    })
);


 // ======================================================
 // FACE-TO-CHAT — CONSENT AND UNLOCK
 // ======================================================

app.post(
    "/api/face-chat/:conversationId/consent",
    requireAuth,
    asyncHandler(async (req, res) => {
        if (!isProfileComplete(req.user)) {
            return sendError(res, 403, "Rozilik berishdan oldin profilingizni to'liq to'ldiring.");
        }

        const conversationId = req.params.conversationId;

        if (!isValidObjectId(conversationId)) {
            return sendError(res, 400, "Suhbat ID noto'g'ri.");
        }

        const conversation = await Conversation.findOne({
            _id: conversationId,
            participants: req.user._id
        });

        if (!conversation) {
            return sendError(res, 404, "Suhbat topilmadi.");
        }

        const faceChat = conversation.faceChat;

        if (!faceChat?.required || faceChat.status !== "pending") {
            return sendError(res, 409, "Face-to-Chat faol emas.");
        }

        if (await expireFaceChatIfNeeded(conversation)) {
            return sendError(res, 410, "Taklif muddati tugagan.");
        }

        const myId = String(req.user._id);

        const mine = faceChat.participants.find(
            item => String(item.user?._id || item.user) === myId
        );

        const theirs = faceChat.participants.find(
            item => String(item.user?._id || item.user) !== myId
        );

        if (!mine || !theirs) {
            return sendError(res, 409, "Ishtirokchilar topilmadi.");
        }

        if (String(faceChat.startedBy?._id || faceChat.startedBy) !== myId) {
            return sendError(res, 403, "Tanishuvga faqat birinchi video yuborgan foydalanuvchi ruxsat bera oladi.");
        }

        if (await usersAreBlocked(req.user._id, theirs.user)) {
            return sendError(res, 403, "Bloklangan foydalanuvchi bilan tanishuv davom ettirilmaydi.");
        }

        if (!mine.videoKey || !theirs.videoKey) {
            return sendError(res, 409, "Ikkala foydalanuvchi ham video yuborishi kerak.");
        }

        if (!mine.viewedAt) {
            return sendError(res, 409, "Avval suhbatdoshingiz videosini ko'ring.");
        }

        mine.consentAt = mine.consentAt || new Date();

        const bothConsented = Boolean(
            faceChat.startedBy &&
            String(faceChat.startedBy?._id || faceChat.startedBy) === myId &&
            mine.videoKey &&
            theirs.videoKey &&
            mine.viewedAt
        );

        let deletedVideoCount = 0;

        if (bothConsented) {
            faceChat.status = "unlocked";
            deletedVideoCount = await deleteFaceChatVideos(conversation);

            const welcome = await createFaceChatWelcomeMessage(
                conversation,
                faceChat.startedBy,
                theirs.user?._id || theirs.user
            );

            if (welcome.isNew) {
                io.to("user:" + welcome.response.receiverId).emit("message:new", welcome.response);
                io.to("user:" + welcome.response.senderId).emit("message:sent", welcome.response);
                io.to("conversation:" + String(conversation._id)).emit("conversation:updated", {
                    conversationId: String(conversation._id),
                    lastMessage: welcome.response
                });
            }
        } else {
            await conversation.save();
        }

        const participantIds = conversation.participants.map(String);

        if (bothConsented) {
            for (const userId of participantIds) {
                io.to(`user:${userId}`).emit("face-chat:unlocked", {
                    conversationId: String(conversation._id)
                });
            }
        } else {
            io.to(`user:${String(theirs.user)}`).emit("face-chat:consent-updated", {
                conversationId: String(conversation._id),
                userId: myId
            });
        }

        res.json({
            success: true,
            status: faceChat.status,
            myConsent: true,
            unlocked: bothConsented,
            videosDeleted: deletedVideoCount
        });
    })
);


 // ======================================================
 // FACE-TO-CHAT — DECLINE AND DELETE VIDEOS
 // ======================================================

app.post(
    "/api/face-chat/:conversationId/decline",
    requireAuth,
    asyncHandler(async (req, res) => {
        const conversationId = req.params.conversationId;

        if (!isValidObjectId(conversationId)) {
            return sendError(res, 400, "Suhbat ID noto'g'ri.");
        }

        const conversation = await Conversation.findOne({
            _id: conversationId,
            participants: req.user._id
        });

        if (!conversation) {
            return sendError(res, 404, "Suhbat topilmadi.");
        }

        const faceChat = conversation.faceChat;

        if (!faceChat?.required || faceChat.status !== "pending") {
            return sendError(res, 409, "Face-to-Chat faol emas.");
        }

        const myId = String(req.user._id);

        const mine = faceChat.participants.find(
            item => String(item.user?._id || item.user) === myId
        );

        const theirs = faceChat.participants.find(
            item => String(item.user?._id || item.user) !== myId
        );

        if (!mine || !theirs) {
            return sendError(res, 409, "Ishtirokchilar topilmadi.");
        }

        const videosDeleted = await deleteFaceChatVideos(conversation);
        faceChat.status = "declined";
        await conversation.save();

        for (const userId of conversation.participants.map(String)) {
            io.to(`user:${userId}`).emit("face-chat:declined", {
                conversationId: String(conversation._id)
            });
        }

        res.json({
            success: true,
            status: "declined",
            videosDeleted
        });
    })
);

// FACE-TO-CHAT — RESTART EXPIRED OR DECLINED INVITATION
app.post(
    "/api/face-chat/:conversationId/restart",
    requireAuth,
    asyncHandler(async (req, res) => {
        const conversationId = req.params.conversationId;

        if (!isValidObjectId(conversationId)) {
            return sendError(res, 400, "Suhbat ID noto'g'ri.");
        }

        const conversation = await Conversation.findOne({
            _id: conversationId,
            participants: req.user._id
        });

        if (!conversation) {
            return sendError(res, 404, "Suhbat topilmadi.");
        }

        const faceChat = conversation.faceChat;

        if (!faceChat?.required) {
            return sendError(res, 409, "Bu suhbatda Face-to-Chat talab qilinmaydi.");
        }

        if (faceChat.status === "pending") {
            await expireFaceChatIfNeeded(conversation);
        }

        if (!["expired", "declined"].includes(faceChat.status)) {
            return sendError(
                res,
                409,
                "Faqat muddati tugagan yoki rad etilgan taklifni qayta boshlash mumkin."
            );
        }

        const otherUserId = conversation.participants.find(
            id => String(id) !== String(req.user._id)
        );

        if (!otherUserId) {
            return sendError(res, 409, "Suhbatdoshingiz topilmadi.");
        }

        if (await usersAreBlocked(req.user._id, otherUserId)) {
            return sendError(res, 403, "Bloklangan foydalanuvchiga taklif yuborib bo'lmaydi.");
        }

        if (!Array.isArray(faceChat.participants) || faceChat.participants.length !== 2) {
            return sendError(res, 409, "Face-to-Chat ishtirokchilari noto'g'ri.");
        }

        await deleteFaceChatVideos(conversation);

        faceChat.status = "pending";
        faceChat.startedBy = req.user._id;
        faceChat.expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

        await conversation.save();

        const eventData = {
            conversationId: String(conversation._id),
            senderId: String(req.user._id),
            expiresAt: faceChat.expiresAt
        };

        for (const userId of conversation.participants.map(String)) {
            io.to(`user:${userId}`).emit("face-chat:restarted", eventData);
        }

        res.json({
            success: true,
            status: "pending",
            expiresAt: faceChat.expiresAt
        });
    })
);

app.get(
    "/api/cron/face-chat-cleanup",
    asyncHandler(async (req, res) => {
        const cronSecret = process.env.CRON_SECRET;

        if (!cronSecret) {
            return sendError(res, 503, "CRON_SECRET sozlanmagan.");
        }

        if (req.headers.authorization !== `Bearer ${cronSecret}`) {
            return sendError(res, 401, "Ruxsat berilmagan.");
        }

        const now = new Date();

        const expiredConversations = await Conversation.find({
            "faceChat.required": true,
            "faceChat.status": "pending",
            $or: [
                { "faceChat.expiresAt": { $lte: now } },
                { "faceChat.expiresAt": null },
                { "faceChat.expiresAt": { $exists: false } }
            ]
        })
            .sort({ "faceChat.expiresAt": 1 })
            .limit(100);

        let expired = 0;
        let failed = 0;

        for (const conversation of expiredConversations) {
            try {
                if (await expireFaceChatIfNeeded(conversation)) {
                    expired++;
                }
            } catch (error) {
                failed++;
                console.error(
                    "Face-to-Chat cleanup xatosi:",
                    String(conversation._id),
                    error
                );
            }
        }

        const revokedSessionCutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        const sessionCleanup = await AuthSession.deleteMany({
            $or: [
                { expiresAt: { $lte: now } },
                { revokedAt: { $lte: revokedSessionCutoff } }
            ]
        });
        const deviceCleanup = await TrustedDevice.deleteMany({
            revokedAt: { $lte: revokedSessionCutoff }
        });

        res.json({
            success: true,
            scanned: expiredConversations.length,
            expired,
            failed,
            expiredSessionsPurged: sessionCleanup.deletedCount,
            oldRevokedDevicesPurged: deviceCleanup.deletedCount
        });
    })
);


app.get(
    "/api/cron/live-room-expiry",
    asyncHandler(async (req, res) => {
        const cronSecret = process.env.CRON_SECRET;

        if (!cronSecret) {
            return sendError(res, 503, "CRON_SECRET sozlanmagan.");
        }

        if (req.headers.authorization !== `Bearer ${cronSecret}`) {
            return sendError(res, 401, "Ruxsat berilmagan.");
        }

        const now = new Date();

        const expiredRooms = await LiveRoom.find({
            roomMode: "open",
            status: { $in: ["active", "full"] },
            expiresAt: { $ne: null, $lte: now }
        })
            .select("_id")
            .sort({ expiresAt: 1 })
            .limit(100)
            .lean();

        let expired = 0;
        let deleted = 0;
        let failed = 0;

        for (const room of expiredRooms) {
            try {
                const result = await liveRoomsService.expireRoomIfDue(room._id);

                if (result.ended) {
                    expired++;
                    io.to(`live-room:${room._id}`).emit("live-room:ended", {
                        roomId: String(room._id)
                    });
                }
            } catch (error) {
                failed++;
                console.error(
                    "[LIVE ROOM EXPIRY] Xonani yakunlash xatosi:",
                    String(room._id),
                    error
                );
            }
        }

        const roomsToDelete = await LiveRoom.find({
            roomMode: "open",
            status: "ended",
            expiresAt: { $ne: null, $lte: now },
            liveKitDeletedAt: null
        })
            .select("_id")
            .sort({ expiresAt: 1 })
            .limit(100)
            .lean();

        for (const room of roomsToDelete) {
            try {
                await deleteLiveKitRoomIfExists(room._id);
                deleted++;
            } catch (error) {
                failed++;
                console.error(
                    "[LIVE ROOM EXPIRY] LiveKit o'chirish xatosi:",
                    String(room._id),
                    error
                );
            }
        }

        return res.json({
            success: true,
            scanned: expiredRooms.length + roomsToDelete.length,
            expired,
            liveKitDeleted: deleted,
            failed
        });
    })
);

app.use((req, res) => {
    res.status(404).json({
        success: false,
        message: "API manzili topilmadi.",
        path: req.originalUrl
    });
});

app.use((err, req, res, next) => {
    console.error("SERVER ERROR:", err);

    if (Number.isInteger(err.statusCode) && [400, 401, 403, 404, 409, 429, 503].includes(err.statusCode)) {
        return sendError(res, err.statusCode, err.message || "So‘rov bajarilmadi.");
    }

    if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
            return sendError(res, 400, "Rasm hajmi 5 MB dan oshmasligi kerak.");
        }

        return sendError(res, 400, "Rasmni yuklashda xatolik.");
    }

    if (err.message?.startsWith("CORS:")) {
        return sendError(res, 403, err.message);
    }

    if (err.name === "ValidationError") {
        return sendError(res, 400, "Kiritilgan ma'lumotlar noto'g'ri.");
    }

    if (err.code === 11000) {
        return sendError(res, 409, "Bu ma'lumot avval ro'yxatdan o'tgan.");
    }

    if (err.message?.includes("image")) {
        return sendError(res, 400, "Rasmni qayta ishlashda xatolik.");
    }

    res.status(500).json({
        success: false,
        message: IS_PRODUCTION
            ? "Serverda ichki xatolik yuz berdi."
            : err.message || "Serverda xatolik yuz berdi."
    });
});


 // ======================================================
// 16. START SERVER — LOCAL + VERCEL
// ======================================================

async function startServer() {
    try {
        await connectDB();
        await ensureRoomCatalog();

        console.log("MongoDB muvaffaqiyatli ulandi.");
        console.log("Live Rooms katalogi tayyor.");
        console.log("Database:", DB_NAME);
        console.log("Socket adapter:", socketMongoAdapterEnabled ? "MongoDB cluster" : "in-memory (single instance only)");
        console.log("Firebase push:", firebaseMessaging ? "configured" : "NOT CONFIGURED");

        server.listen(PORT, () => {
            console.log("------------------------------------");
            console.log("MULOQ BACKEND ISHGA TUSHDI");
            console.log(`Server: http://localhost:${PORT}`);
            console.log(`Health: http://localhost:${PORT}/health`);
            console.log("------------------------------------");
        });

    } catch (error) {
        console.error("Serverni ishga tushirishda xatolik:", error);
        process.exitCode = 1;
    }
}

// Lokal serverni xavfsiz to'xtatish.
async function shutdown(signal) {
    if (isShuttingDown) return;

    isShuttingDown = true;

    console.log(`\n${signal} signali qabul qilindi.`);
    console.log("Server to'xtatilmoqda...");

    try {
        await new Promise(resolve => {
            io.close(resolve);
        });

        await User.updateMany(
            { isOnline: true },
            {
                $set: {
                    isOnline: false,
                    lastSeen: new Date()
                }
            }
        );

        await mongoose.disconnect();

        console.log("MongoDB ulanishi yopildi.");
        console.log("Server muvaffaqiyatli to'xtatildi.");

    } catch (error) {
        console.error("Serverni to'xtatishda xatolik:", error);
        process.exitCode = 1;
    }
}

// Vercel serverni o'zi boshqaradi.
// Lokal kompyuterda esa mustaqil ishga tushiramiz.


export default server;
export { io };

if (!process.env.VERCEL) {
    process.once("SIGINT", () => shutdown("SIGINT"));
    process.once("SIGTERM", () => shutdown("SIGTERM"));

    startServer();
}
