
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
import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
// ES Module uchun __dirname muqobili
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);


// ======================================================
// 1. CONFIGURATION
// ======================================================

const app = express();
const server = http.createServer(app);

const PORT = Number(process.env.PORT) || 5000;
const MONGO_URI = process.env.MONGO_URI;
const DB_NAME = process.env.DB_NAME || "chat";
const JWT_SECRET = process.env.JWT_SECRET;

// ======================================================
// FIREBASE CLOUD MESSAGING
// ======================================================

const firebaseServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT
    ? JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)
    : null;

const firebaseApp = firebaseServiceAccount
    ? (getApps().length
        ? getApps()[0]
        : initializeApp({
            credential: cert(firebaseServiceAccount)
        }))
    : null;

const firebaseMessaging = firebaseApp
    ? getMessaging(firebaseApp)
    : null;


if (!MONGO_URI) {
    throw new Error("XATO: MONGO_URI environment variable mavjud emas.");
}

if (!JWT_SECRET || JWT_SECRET.length < 32) {
    throw new Error("XATO: JWT_SECRET kamida 32 belgidan iborat bo'lishi kerak.");
}
// ======================================================
// MONGODB CONNECTION — LOCAL + VERCEL
// ======================================================

let dbConnectionPromise = null;

async function connectDB() {
    if (mongoose.connection.readyState === 1) {
        return mongoose.connection;
    }

    if (!dbConnectionPromise) {
        dbConnectionPromise = mongoose.connect(MONGO_URI, {
            dbName: DB_NAME,
            serverSelectionTimeoutMS: 10000
        }).catch(error => {
            dbConnectionPromise = null;
            throw error;
        });
    }

    return dbConnectionPromise;
}

const FRONTEND_ORIGIN = [
    ...(process.env.FRONTEND_ORIGIN || "http://127.0.0.1:5000")
        .split(",")
        .map(value => value.trim()),
    "https://localhost"
];
const IS_PRODUCTION =
    process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);

const COOKIE_NAME = "muloq_token";
const TOKEN_EXPIRES_IN = "7d";
const COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

const io = new Server(server, {
    cors: {
        origin: FRONTEND_ORIGIN,
        credentials: true
    }
});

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

function createToken(userId) {
    return jwt.sign(
        { userId: String(userId) },
        JWT_SECRET,
        { expiresIn: TOKEN_EXPIRES_IN }
    );
}

function setAuthCookie(res, token) {
    res.cookie(COOKIE_NAME, token, {
        httpOnly: true,
        secure: IS_PRODUCTION,
        sameSite: "none",
        maxAge: COOKIE_MAX_AGE,
        path: "/"
    });
}

function clearAuthCookie(res) {
    res.clearCookie(COOKIE_NAME, {
        httpOnly: true,
        secure: IS_PRODUCTION,
        sameSite: "none",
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

function publicUser(user) {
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
        bio: user.bio,
        interests: user.interests || [],
        languages: user.languages || [],
        intention: user.intention,
        avatar: user.avatar?.data
            ? `/api/users/${user._id}/avatar`
            : null,
        online: Boolean(user.isOnline),
        lastSeen: user.lastSeen,
        createdAt: user.createdAt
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
        required: true
    },

    gender: {
        type: String,
        enum: ["male", "female", "other"],
        required: true
    },

    region: {
        type: String,
        required: true,
        maxlength: 100
    },

    district: {
        type: String,
        default: "",
        maxlength: 100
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
    }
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
        enum: ["text", "image"],
        default: "text"
    },

    text: {
        type: String,
        default: "",
        maxlength: 5000
    },

    image: avatarSchema,

    isRead: {
        type: Boolean,
        default: false
    },

    readAt: {
        type: Date,
        default: null
    }
}, {
    timestamps: true
});

messageSchema.index({ conversation: 1, createdAt: 1 });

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

const User = mongoose.model("User", userSchema);
const Conversation = mongoose.model("Conversation", conversationSchema);
const Message = mongoose.model("Message", messageSchema);
const Block = mongoose.model("Block", blockSchema);
const Report = mongoose.model("Report", reportSchema);


// ======================================================
// SEND FIREBASE PUSH NOTIFICATION
// ======================================================

async function sendPushNotification(receiverId, senderId, senderName, messageText) {
    if (!firebaseMessaging) return;

    try {
        const receiver = await User.findById(receiverId).select("pushTokens");

        if (!receiver || !receiver.pushTokens?.length) return;

        const tokens = receiver.pushTokens;

        const response = await firebaseMessaging.sendEachForMulticast({
            tokens,
            notification: {
                title: senderName,
                body: messageText
            },
            android: {
                priority: "high",
                notification: {
                    channelId: "chat_messages",
                    sound: "default"
                }
            },
            data: {
                type: "new_message",
                senderId: String(senderId)
            }
        });

        const invalidTokens = [];

        response.responses.forEach((result, index) => {
            if (
                !result.success &&
                [
                    "messaging/registration-token-not-registered",
                    "messaging/invalid-registration-token"
                ].includes(result.error?.code)
            ) {
                invalidTokens.push(tokens[index]);
            }
        });

        if (invalidTokens.length) {
            await User.updateOne(
                { _id: receiverId },
                { $pull: { pushTokens: { $in: invalidTokens } } }
            );
        }

        console.log(
            `Push yuborildi: ${response.successCount}, xato: ${response.failureCount}`
        );

    } catch (error) {
        console.error("Push notification xatosi:", error.message);
    }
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

    const user = await User.findById(decoded.userId);

    if (!user || !user.isActive) {
        clearAuthCookie(res);
        return sendError(res, 401, "Foydalanuvchi topilmadi.");
    }

    req.user = user;
    next();
});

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
        const user = await User.findById(decoded.userId);

        if (!user || !user.isActive) {
            return next(new Error("USER_NOT_FOUND"));
        }

        socket.userId = String(user._id);
        next();
    } catch (_) {
        next(new Error("INVALID_TOKEN"));
    }
});
const onlineSockets = new Map();
let isShuttingDown = false;
function disconnectUserSockets(userId) {
    const sockets = onlineSockets.get(String(userId));

    if (!sockets) return;

    for (const socketId of [...sockets]) {
        const socket = io.sockets.sockets.get(socketId);

        if (socket) {
            socket.disconnect(true);
        }
    }
}
async function updateOnlineStatus(userId, online) {
    const user = await User.findByIdAndUpdate(
        userId,
        {
            isOnline: online,
            lastSeen: online ? undefined : new Date()
        },
       { returnDocument: "after" }
    );

    if (user) {
        io.emit("user:status", {
            userId: String(user._id),
            online: user.isOnline,
            lastSeen: user.lastSeen
        });
    }
}

io.on("connection", async socket => {
    const userId = socket.userId;

    socket.join(`user:${userId}`);

    const currentSockets = onlineSockets.get(userId) || new Set();
    currentSockets.add(socket.id);
    onlineSockets.set(userId, currentSockets);

    if (currentSockets.size === 1) {
        await updateOnlineStatus(userId, true);
    }

    // Foydalanuvchi suhbat xonasiga ulanadi.
    socket.on("conversation:join", async conversationId => {
        if (!isValidObjectId(conversationId)) return;

        const conversation = await Conversation.findOne({
            _id: conversationId,
            participants: userId
        });

        if (conversation) {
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

        if (conversation) {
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

        if (conversation) {
            socket.to(`conversation:${conversationId}`).emit("typing:update", {
                conversationId,
                userId,
                typing: false
            });
        }
    });

  socket.on("disconnect", async () => {
    const sockets = onlineSockets.get(userId);

    if (!sockets) return;

    sockets.delete(socket.id);

    if (sockets.size === 0) {
        onlineSockets.delete(userId);

        // Server yopilayotgan bo'lsa, DB ga qo'shimcha so'rov yubormaymiz.
        if (!isShuttingDown) {
            await updateOnlineStatus(userId, false);
        }
    }
});
});

// ======================================================
// 8. HEALTH CHECK
// ======================================================

app.get("/health", (req, res) => {
    res.json({
        success: true,
        app: "Muloq API",
        database: mongoose.connection.readyState === 1 ? "connected" : "disconnected",
        time: new Date()
    });
});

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

        res.json({
            success: true,
            message: "Push token saqlandi."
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
// ======================================================
// 9. AUTH ROUTES
// ======================================================

app.post(
    "/api/auth/register",
    authLimiter,
    upload.single("avatar"),
    asyncHandler(async (req, res) => {
        const name = cleanText(req.body.name || req.body.fullName, 60);
        const password = String(req.body.password || "");
        const age = Number(req.body.age);
        const gender = cleanText(req.body.gender, 20);
        const region = cleanText(req.body.region, 100);
        const district = cleanText(req.body.district, 100);

        const email = normalizeEmail(req.body.email);
        const phone = cleanText(req.body.phone, 30);
        const username = cleanText(req.body.username, 30).toLowerCase();
      
        if (!name || !password || !age || !gender || !region) {
            return sendError(res, 400, "Majburiy maydonlarni to'ldiring.");
        }

        if (password.length < 8) {
            return sendError(res, 400, "Parol kamida 8 belgidan iborat bo'lishi kerak.");
        }

        if (!Number.isInteger(age) || age < 18 || age > 100) {
            return sendError(res, 400, "Yosh 18 dan 100 gacha bo'lishi kerak.");
        }

        if (!["male", "female", "other"].includes(gender)) {
            return sendError(res, 400, "Jins qiymati noto'g'ri.");
        }

        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return sendError(res, 400, "Email manzili noto'g'ri.");
        }

        const conditions = [];

        if (email) conditions.push({ email });
        if (phone) conditions.push({ phone });
        if (username) conditions.push({ username });

        if (conditions.length) {
            const existing = await User.findOne({ $or: conditions });

            if (existing) {
                return sendError(res, 409, "Bu email, telefon yoki username avval ro'yxatdan o'tgan.");
            }
        }

        const hashedPassword = await bcrypt.hash(password, 12);
        const avatar = await processAvatar(req.file);

        const user = await User.create({
            name,
            username: username || undefined,
            email: email || undefined,
            phone: phone || undefined,
            password: hashedPassword,
            age,
            gender,
            region,
            district,
            bio: cleanText(req.body.bio, 1000),
            interests: parseArray(req.body.interests),
            languages: parseArray(req.body.languages),
            intention: ["friendship", "communication", "serious", "other"]
                .includes(req.body.intention)
                ? req.body.intention
                : "communication",
            avatar
        });

io.emit("user:created", {
    user: publicUser(user)
});
        const token = createToken(user._id);
        setAuthCookie(res, token);

        return res.status(201).json({
            success: true,
            message: "Ro'yxatdan muvaffaqiyatli o'tdingiz.",
            user: publicUser(user)
        });
    })
);

app.post(
    "/api/auth/login",
    authLimiter,
    asyncHandler(async (req, res) => {
        const identifier = cleanText(
            req.body.identifier || req.body.email || req.body.phone || req.body.username || req.body.name,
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
        }).select("+password");

        if (!user) {
            return sendError(res, 401, "Login yoki parol noto'g'ri.");
        }

        const passwordCorrect = await bcrypt.compare(password, user.password);

        if (!passwordCorrect) {
            return sendError(res, 401, "Login yoki parol noto'g'ri.");
        }

        const token = createToken(user._id);
        setAuthCookie(res, token);

        return res.json({
            success: true,
            message: "Tizimga muvaffaqiyatli kirdingiz.",
            user: publicUser(user)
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

app.post("/api/auth/logout", requireAuth, asyncHandler(async (req, res) => {
    const userId = String(req.user._id);

    disconnectUserSockets(userId);

    clearAuthCookie(res);

    res.json({
        success: true,
        message: "Tizimdan chiqdingiz."
    });
}));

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
    asyncHandler(async (req, res) => {
        if (!isValidObjectId(req.params.id)) {
            return sendError(res, 400, "Foydalanuvchi ID noto'g'ri.");
        }

        const user = await User.findById(req.params.id).select("avatar");

        if (!user || !user.avatar?.data) {
            return sendError(res, 404, "Rasm topilmadi.");
        }

        res.set("Content-Type", user.avatar.contentType || "image/webp");
       res.set("Cache-Control", "no-cache");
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
            isActive: true,
            age: { $gte: minAge, $lte: maxAge }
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
                .sort({ isOnline: -1, lastSeen: -1 })
                .skip((page - 1) * limit)
                .limit(limit),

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
        });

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

app.get(
    "/api/conversations",
    requireAuth,
    asyncHandler(async (req, res) => {
        const conversations = await Conversation.find({
            participants: req.user._id
        })
            .populate("participants", "name age region district avatar isOnline lastSeen")
            .populate("lastMessage")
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

                return {
                    id: String(conversation._id),
                    _id: String(conversation._id),
                    user: publicUser(otherUser),
                    participants: conversation.participants.map(publicUser),
                    lastMessage: conversation.lastMessage
                        ? {
                            id: String(conversation.lastMessage._id),
                            text: conversation.lastMessage.text,
                            type: conversation.lastMessage.type,
                            sender: String(conversation.lastMessage.sender),
                            createdAt: conversation.lastMessage.createdAt,
                            isRead: conversation.lastMessage.isRead
                        }
                        : null,
                    lastMessageText: conversation.lastMessageText,
                    lastMessageAt: conversation.lastMessageAt,
                    unreadCount: conversation.unreadCounts?.get(String(req.user._id)) || 0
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
            imageUrl: message.image?.data
                ? `/api/messages/${message._id}/image`
                : null,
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

        res.set("Content-Type", message.image.contentType || "image/webp");
        res.send(message.image.data);
    })
);

// Matnli xabar yuborish.

app.post(
    "/api/messages",
    requireAuth,
    upload.single("image"),
    asyncHandler(async (req, res) => {
        const conversationId = req.body.conversationId;
        const text = cleanText(req.body.text, 5000);
        const file = req.file;

        if (!isValidObjectId(conversationId)) {
            return sendError(res, 400, "Suhbat ID noto'g'ri.");
        }

        if (!text && !file) {
            return sendError(res, 400, "Xabar yoki rasm yuborilishi kerak.");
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

        if (file) {
            image = await processAvatar(file);
        }

        const messageType = file ? "image" : "text";

        const message = await Message.create({
            conversation: conversation._id,
            sender: req.user._id,
            receiver,
            type: messageType,
            text: file ? "" : text,
            image,
            isRead: false,
            readAt: null
        });

        const previewText = file ? "📷 Rasm" : text;

        conversation.lastMessage = message._id;
        conversation.lastMessageText = previewText;
        conversation.lastMessageAt = message.createdAt;

        const receiverId = String(receiver);
        const previousUnread =
            conversation.unreadCounts.get(receiverId) || 0;

        conversation.unreadCounts.set(
            receiverId,
            previousUnread + 1
        );

        await conversation.save();

        const responseMessage = {
            id: String(message._id),
            _id: String(message._id),
            conversationId: String(conversation._id),
            senderId: String(req.user._id),
            receiverId,
            type: messageType,
            text: message.text,
            imageUrl: file
                ? `/api/messages/${message._id}/image`
                : null,
            isRead: false,
            createdAt: message.createdAt
        };

        io.to(`user:${receiverId}`).emit(
            "message:new",
            responseMessage
        );

        io.to(`user:${String(req.user._id)}`).emit(
            "message:sent",
            responseMessage
        );

        io.to(`conversation:${conversationId}`).emit(
            "conversation:updated",
            {
                conversationId,
                lastMessage: responseMessage
            }
        );
        await sendPushNotification(
            receiverId,
            req.user._id,
            req.user.name,
            file ? "📷 Rasm yubordi" : text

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

        conversation.lastMessage = message._id;
        conversation.lastMessageText = "Rasm";
        conversation.lastMessageAt = message.createdAt;

        const receiverId = String(receiver);
        const previousUnread = conversation.unreadCounts.get(receiverId) || 0;

        conversation.unreadCounts.set(receiverId, previousUnread + 1);

        await conversation.save();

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
            createdAt: message.createdAt
        };

        io.to(`user:${receiverId}`).emit("message:new", responseMessage);
        io.to(`user:${String(req.user._id)}`).emit("message:sent", responseMessage);

        await sendPushNotification(
            receiverId,
            req.user._id,
            req.user.name,
            "📷 Rasm yubordi"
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

        const unreadMessages = await Message.find({
            conversation: conversation._id,
            receiver: req.user._id,
            isRead: false
        }).select("_id sender");

        if (unreadMessages.length === 0) {
            conversation.unreadCounts.set(userId, 0);
            await conversation.save();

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

        conversation.unreadCounts.set(userId, 0);
        await conversation.save();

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

app.use((req, res) => {
    res.status(404).json({
        success: false,
        message: "API manzili topilmadi.",
        path: req.originalUrl
    });
});

app.use((err, req, res, next) => {
    console.error("SERVER ERROR:", err);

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

        console.log("MongoDB muvaffaqiyatli ulandi.");
        console.log("Database:", DB_NAME);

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

if (!process.env.VERCEL) {
    process.once("SIGINT", () => shutdown("SIGINT"));
    process.once("SIGTERM", () => shutdown("SIGTERM"));

    startServer();
}

