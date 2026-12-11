import mongoose from "mongoose";

const { Schema } = mongoose;

const isTenthDiamondAmount = value =>
    Number.isFinite(value) &&
    value >= 0.1 &&
    Number.isSafeInteger(Math.round(value * 10)) &&
    Math.abs(value * 10 - Math.round(value * 10)) < 1e-8;

const platformRevenueSchema = new Schema({
    type: {
        type: String,
        enum: ["credit", "reversal"],
        required: true
    },

    amount: {
        type: Number,
        required: true,
        min: 0.1,
        validate: {
            validator: isTenthDiamondAmount,
            message: "Platform daromadi 0.1 diamond qadamida bo'lishi kerak."
        }
    },

    idempotencyKey: {
        type: String,
        required: true,
        trim: true,
        maxlength: 180
    },

    roomId: {
        type: Schema.Types.ObjectId,
        ref: "LiveRoom",
        required: true,
        index: true
    },

    participantId: {
        type: Schema.Types.ObjectId,
        ref: "LiveRoomParticipant",
        required: false,
        default: null,
        index: true
    },

    ownerId: {
        type: Schema.Types.ObjectId,
        ref: "User",
        required: true,
        index: true
    },

    guestId: {
        type: Schema.Types.ObjectId,
        ref: "User",
        required: false,
        default: null,
        index: true
    },

    originalEntryId: {
        type: Schema.Types.ObjectId,
        ref: "PlatformRevenue",
        default: null
    },

    description: {
        type: String,
        default: "",
        maxlength: 300
    },

    metadata: {
        type: Schema.Types.Mixed,
        default: {}
    }
}, {
    timestamps: true,
    versionKey: false
});

// Har bir daromad yoki qaytarish yozuvi faqat bir marta yoziladi.
platformRevenueSchema.index(
    { idempotencyKey: 1 },
    { unique: true }
);

platformRevenueSchema.index({
    createdAt: -1,
    type: 1
});

export const PlatformRevenue =
    mongoose.models.PlatformRevenue ||
    mongoose.model("PlatformRevenue", platformRevenueSchema);
