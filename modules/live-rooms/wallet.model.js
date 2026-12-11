import mongoose from "mongoose";

const { Schema } = mongoose;

const isTenthDiamondAmount = value =>
    Number.isFinite(value) &&
    Number.isSafeInteger(Math.round(value * 10)) &&
    Math.abs(value * 10 - Math.round(value * 10)) < 1e-8;

const walletSchema = new Schema({
    userId: {
        type: Schema.Types.ObjectId,
        ref: "User",
        required: true,
        unique: true,
        index: true
    },

    balance: {
        type: Number,
        required: true,
        default: 0,
        min: 0,
        validate: {
            validator: isTenthDiamondAmount,
            message: "Olmos balansi 0.1 diamond qadamida bo'lishi kerak."
        }
    }
}, {
    timestamps: true,
    versionKey: false
});

const walletTransactionSchema = new Schema({
    userId: {
        type: Schema.Types.ObjectId,
        ref: "User",
        required: true,
        index: true
    },

    type: {
        type: String,
        enum: ["credit", "debit", "refund", "adjustment"],
        required: true
    },

    amount: {
        type: Number,
        required: true,
        min: 0.1,
        validate: {
            validator: isTenthDiamondAmount,
            message: "Tranzaksiya miqdori 0.1 diamond qadamida bo'lishi kerak."
        }
    },

    balanceAfter: {
        type: Number,
        required: true,
        min: 0,
        validate: {
            validator: isTenthDiamondAmount,
            message: "Tranzaksiyadan keyingi balans 0.1 diamond qadamida bo'lishi kerak."
        }
    },

    idempotencyKey: {
        type: String,
        required: true,
        trim: true,
        maxlength: 160
    },

    referenceType: {
        type: String,
        default: null,
        maxlength: 40
    },

    referenceId: {
        type: Schema.Types.ObjectId,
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

// Bitta amal uchun takroriy pul yechilishining oldini oladi.
walletTransactionSchema.index(
    { idempotencyKey: 1 },
    { unique: true }
);

walletTransactionSchema.index({
    userId: 1,
    createdAt: -1
});

export const Wallet =
    mongoose.models.Wallet ||
    mongoose.model("Wallet", walletSchema);

export const WalletTransaction =
    mongoose.models.WalletTransaction ||
    mongoose.model("WalletTransaction", walletTransactionSchema);
