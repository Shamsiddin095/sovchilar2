import mongoose from "mongoose";

const { Schema } = mongoose;

// ==========================================
// LIVE ROOM
// ==========================================

const liveRoomSchema = new Schema({
    ownerId: {
        type: Schema.Types.ObjectId,
        ref: "User",
        default: null,
        index: true
    },

    // Doimiy katalog xonalarida catalogKey mavjud bo'ladi.
    // Foydalanuvchilar ilovadan xona yaratmaydi.
    catalogKey: {
        type: String,
        trim: true
    },

    isPermanent: {
        type: Boolean,
        default: false,
        index: true
    },

    sortOrder: {
        type: Number,
        default: 0,
        index: true
    },

    title: {
        type: String,
        required: true,
        trim: true,
        minlength: 3,
        maxlength: 80
    },

    roomNumber: {
        type: String,
        trim: true,
        default: null
    },

    description: {
        type: String,
        default: "",
        maxlength: 500
    },

    roomTypeCode: {
        type: String,
        default: ""
    },

    roomTypeName: {
        type: String,
        default: ""
    },

    roomMode: {
        type: String,
        enum: ["open", "private"],
        default: "open",
        index: true
    },

    openEntryFee: {
        type: Number,
        min: 0,
        default: 0
    },

    privateRoomFee: {
        type: Number,
        min: 0,
        default: 0
    },

    purchasePrice: {
        type: Number,
        min: 0,
        default: 0
    },

    visitorEntryFee: {
        type: Number,
        min: 0,
        default: 0
    },

    purchaseTransactionId: {
        type: Schema.Types.ObjectId,
        ref: "WalletTransaction",
        default: null
    },

    coverImage: {
        type: String,
        default: ""
    },

    entryMode: {
        type: String,
        enum: ["open", "approval"],
        default: "open",
        required: true
    },

    maxVideoParticipants: {
        type: Number,
        default: 6,
        min: 2,
        max: 6
    },

    activeVideoSeatNumbers: {
        type: [Number],
        default: [],
        select: false
    },

    activeViewerCount: {
        type: Number,
        default: 0,
        min: 0
    },

    maxViewers: {
        type: Number,
        default: 100,
        min: 0,
        max: 1000
    },

    isPrivate: {
        type: Boolean,
        default: false
    },

    status: {
        type: String,
        enum: ["active", "full", "ended"],
        default: "active",
        index: true
    },

    durationMinutes: {
        type: Number,
        min: 1,
        default: null
    },

    startedAt: {
        type: Date,
        default: null,
        index: true
    },

    expiresAt: {
        type: Date,
        default: null,
        index: true
    },

    endedAt: {
        type: Date,
        default: null
    },

    liveKitDeletedAt: {
        type: Date,
        default: null
    }
}, {
    timestamps: true,
    versionKey: false
});

liveRoomSchema.index({ status: 1, createdAt: -1 });
liveRoomSchema.index({ ownerId: 1, status: 1 });
liveRoomSchema.index({ isPermanent: 1, sortOrder: 1, status: 1 });
liveRoomSchema.index(
    { catalogKey: 1 },
    { unique: true, partialFilterExpression: { catalogKey: { $type: "string" } } }
);
liveRoomSchema.index(
    { roomNumber: 1 },
    {
        unique: true,
        sparse: true
    }
);

// ==========================================
// LIVE ROOM PARTICIPANT
// ==========================================

const liveRoomParticipantSchema = new Schema({
    roomId: {
        type: Schema.Types.ObjectId,
        ref: "LiveRoom",
        required: true
    },

    userId: {
        type: Schema.Types.ObjectId,
        ref: "User",
        required: true
    },

    role: {
        type: String,
        enum: ["owner", "moderator", "speaker", "viewer"],
        required: true
    },

    status: {
        type: String,
        enum: ["active", "left", "removed"],
        default: "active",
        required: true
    },

    seatNumber: {
        type: Number,
        min: 0,
        max: 5,
        default: null
    },

    isVideoParticipant: {
        type: Boolean,
        default: false
    },

    audioEnabled: {
        type: Boolean,
        default: false
    },

    videoEnabled: {
        type: Boolean,
        default: false
    },

    joinedAt: {
        type: Date,
        default: Date.now
    },

    // Socket heartbeat: ilova yopilsa yoki aloqa uzilsa bo'sh joyni tiklash uchun.
    lastHeartbeatAt: {
        type: Date,
        default: Date.now,
        index: true
    },

    leftAt: {
        type: Date,
        default: null
    },

    connectionStatus: {
        type: String,
        enum: ["pending", "connected", "failed"],
        default: "connected"
    },

    entryFee: {
        type: Number,
        min: 0,
        default: 0
    },

    debitTransactionId: {
        type: Schema.Types.ObjectId,
        ref: "WalletTransaction",
        default: null
    },

    ownerCreditAmount: {
        type: Number,
        min: 0,
        default: 0
    },

    platformRevenueAmount: {
        type: Number,
        min: 0,
        default: 0
    },

    ownerCreditTransactionId: {
        type: Schema.Types.ObjectId,
        ref: "WalletTransaction",
        default: null
    },

    platformRevenueEntryId: {
        type: Schema.Types.ObjectId,
        ref: "PlatformRevenue",
        default: null
    },

    refundedAt: {
        type: Date,
        default: null
    }
}, {
    timestamps: true,
    versionKey: false
});

// Bitta xonada bir foydalanuvchining faqat bitta faol yozuvi.
liveRoomParticipantSchema.index(
    { roomId: 1, userId: 1 },
    {
        unique: true,
        partialFilterExpression: { status: "active" }
    }
);

// Bir foydalanuvchining boshqa katalog xonalariga kirishini service tranzaksiyasi
// nazorat qiladi. Eski userId_1 global indeks katalog migratsiyasida olib tashlanadi.
// Bitta xonadagi faol video joyi ikki marta band qilinmaydi.
liveRoomParticipantSchema.index(
    { roomId: 1, seatNumber: 1 },
    {
        unique: true,
        partialFilterExpression: {
            status: "active",
            seatNumber: { $type: "number" }
        }
    }
);

// Faol qatnashchilarni tez topish.
liveRoomParticipantSchema.index({ roomId: 1, status: 1, role: 1 });
liveRoomParticipantSchema.index({ userId: 1, status: 1, role: 1 });

// ==========================================
// LIVE ROOM JOIN REQUEST
// ==========================================

const liveRoomJoinRequestSchema = new Schema({
    roomId: {
        type: Schema.Types.ObjectId,
        ref: "LiveRoom",
        required: true
    },

    userId: {
        type: Schema.Types.ObjectId,
        ref: "User",
        required: true
    },

    requestedRole: {
        type: String,
        enum: ["speaker", "viewer"],
        default: "speaker"
    },

    status: {
        type: String,
        enum: [
            "pending",
            "approved",
            "rejected",
            "cancelled",
            "expired"
        ],
        default: "pending",
        required: true
    },

    respondedBy: {
        type: Schema.Types.ObjectId,
        ref: "User",
        default: null
    },

    respondedAt: {
        type: Date,
        default: null
    },

    expiresAt: {
        type: Date,
        required: true
    }
}, {
    timestamps: true,
    versionKey: false
});

// Bir foydalanuvchining bir xonada faqat bitta kutilayotgan so'rovi.
liveRoomJoinRequestSchema.index(
    { roomId: 1, userId: 1 },
    {
        unique: true,
        partialFilterExpression: { status: "pending" }
    }
);

liveRoomJoinRequestSchema.index({ roomId: 1, status: 1, createdAt: 1 });
liveRoomJoinRequestSchema.index({ userId: 1, status: 1 });

// ==========================================
// LIVE ROOM INVITATION
// ==========================================

const liveRoomInvitationSchema = new Schema({
    roomId: {
        type: Schema.Types.ObjectId,
        ref: "LiveRoom",
        required: true,
        index: true
    },

    inviterId: {
        type: Schema.Types.ObjectId,
        ref: "User",
        required: true
    },

    inviteeId: {
        type: Schema.Types.ObjectId,
        ref: "User",
        required: true
    },

    // Faqat SHA-256 xesh saqlanadi, asl kod saqlanmaydi.
    codeHash: {
        type: String,
        required: true,
        unique: true,
        select: false
    },

    status: {
        type: String,
        enum: ["pending", "accepted", "expired", "revoked"],
        default: "pending",
        required: true
    },

    expiresAt: {
        type: Date,
        required: true
    },

    acceptedAt: {
        type: Date,
        default: null
    },

    usedAt: {
        type: Date,
        default: null
    },

    telegramSentAt: {
        type: Date,
        default: null
    }
}, {
    timestamps: true,
    versionKey: false
});

// Bitta xonada bitta foydalanuvchiga faqat bitta faol taklif.
liveRoomInvitationSchema.index(
    { roomId: 1, inviteeId: 1 },
    {
        unique: true,
        partialFilterExpression: { status: "pending" }
    }
);

liveRoomInvitationSchema.index({ inviteeId: 1, status: 1 });
liveRoomInvitationSchema.index({ roomId: 1, status: 1, expiresAt: 1 });

// ==========================================
// MODELS
// ==========================================

export const LiveRoom =
    mongoose.models.LiveRoom ||
    mongoose.model("LiveRoom", liveRoomSchema);

export const LiveRoomParticipant =
    mongoose.models.LiveRoomParticipant ||
    mongoose.model("LiveRoomParticipant", liveRoomParticipantSchema);

export const LiveRoomJoinRequest =
    mongoose.models.LiveRoomJoinRequest ||
    mongoose.model("LiveRoomJoinRequest", liveRoomJoinRequestSchema);

export const LiveRoomInvitation =
    mongoose.models.LiveRoomInvitation ||
    mongoose.model("LiveRoomInvitation", liveRoomInvitationSchema);
