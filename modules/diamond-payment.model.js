import mongoose from "mongoose";

const { Schema } = mongoose;

const receiptSchema = new Schema({
    key: { type: String, required: true, maxlength: 500 },
    contentType: { type: String, required: true, enum: ["image/jpeg"] },
    size: { type: Number, required: true, min: 1, max: 4 * 1024 * 1024 },
    sha256: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
    uploadedAt: { type: Date, required: true }
}, { _id: false });

const ocrResultSchema = new Schema({
    rawText: { type: String, default: "", maxlength: 30000 },
    detectedAmount: { type: Number, default: null, min: 0 },
    transactionId: { type: String, default: "", maxlength: 160 },
    transactionDate: { type: Date, default: null },
    sender: { type: String, default: "", maxlength: 300 },
    receiver: { type: String, default: "", maxlength: 300 },
    paymentStatus: { type: String, default: "", maxlength: 80 },
    bankName: { type: String, default: "", maxlength: 100 },
    confidence: { type: Number, default: null, min: 0, max: 100 },
    amountMatches: { type: Boolean, default: false },
    receiverMatches: { type: Boolean, default: false },
    successfulStatusDetected: { type: Boolean, default: false },
    transactionDateMatches: { type: Boolean, default: false },
    duplicateTransaction: { type: Boolean, default: false },
    missingFields: { type: [String], default: [] },
    warnings: { type: [String], default: [] },
    processedAt: { type: Date, default: null }
}, { _id: false });

const paymentOrderSchema = new Schema({
    orderId: { type: String, required: true, unique: true, index: true, maxlength: 80 },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    diamonds: { type: Number, required: true, min: 5, max: 100000, validate: Number.isSafeInteger },
    pricePerDiamond: { type: Number, required: true, immutable: true },
    requiredAmount: { type: Number, required: true, min: 1000, validate: Number.isSafeInteger },
    currency: { type: String, enum: ["UZS"], default: "UZS", immutable: true },
    status: {
        type: String,
        enum: ["awaiting_payment", "receipt_uploaded", "processing", "pending_verification", "verified", "paid", "rejected", "cancelled", "expired"],
        default: "awaiting_payment",
        index: true
    },
    activeKey: { type: Schema.Types.ObjectId, default: undefined },
    createdAt: { type: Date, default: Date.now, immutable: true },
    expiresAt: { type: Date, required: true, index: true },
    cancelledAt: { type: Date, default: null },
    receiptFile: { type: receiptSchema, default: undefined },
    receiptSha256: { type: String, default: undefined },
    ocrStatus: { type: String, enum: ["not_started", "processing", "passed", "review", "failed"], default: "not_started" },
    ocrResult: { type: ocrResultSchema, default: undefined },
    transactionId: { type: String, default: undefined, maxlength: 160 },
    detectedAmount: { type: Number, default: null, min: 0 },
    transactionDate: { type: Date, default: null },
    sender: { type: String, default: "", maxlength: 300 },
    receiver: { type: String, default: "", maxlength: 300 },
    bankVerificationStatus: { type: String, enum: ["unavailable", "pending", "verified_manual", "verified_api", "failed"], default: "unavailable" },
    paymentProvider: { type: String, enum: ["manual", "hamyon"], default: "manual" },
    providerPaymentId: { type: String, default: undefined, maxlength: 120 },
    providerStatus: { type: String, default: undefined, maxlength: 40 },
    providerCard: { type: String, default: undefined, maxlength: 40 },
    providerExpiresAt: { type: Date, default: null },
    providerPaidAt: { type: Date, default: null },
    verifiedAt: { type: Date, default: null },
    creditedAt: { type: Date, default: null },
    adminId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    adminNote: { type: String, default: "", maxlength: 1000 },
    refundReviewStatus: { type: String, enum: ["none", "manual_review"], default: "none" }
}, { timestamps: true, versionKey: false, collection: "diamond_payment_orders" });

paymentOrderSchema.index(
    { activeKey: 1 },
    { unique: true, partialFilterExpression: { activeKey: { $type: "objectId" } }, name: "one_active_diamond_order_per_user" }
);
paymentOrderSchema.index(
    { transactionId: 1 },
    { unique: true, partialFilterExpression: { transactionId: { $type: "string" } }, name: "unique_diamond_payment_transaction_id" }
);
paymentOrderSchema.index(
    { receiptSha256: 1 },
    { unique: true, partialFilterExpression: { receiptSha256: { $type: "string" } }, name: "unique_diamond_payment_receipt_hash" }
);
paymentOrderSchema.index(
    { providerPaymentId: 1 },
    { unique: true, partialFilterExpression: { providerPaymentId: { $type: "string" } }, name: "unique_hamyon_payment_id" }
);
paymentOrderSchema.index({ userId: 1, createdAt: -1 }, { name: "diamond_payment_user_history" });

const paymentAdminAuditSchema = new Schema({
    orderId: { type: Schema.Types.ObjectId, ref: "DiamondPaymentOrder", required: true, index: true },
    adminId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    action: { type: String, enum: ["approved", "rejected", "reviewed"], required: true },
    note: { type: String, default: "", maxlength: 1000 },
    metadata: { type: Schema.Types.Mixed, default: {} },
    createdAt: { type: Date, default: Date.now, immutable: true }
}, { versionKey: false, collection: "diamond_payment_admin_audit" });
paymentAdminAuditSchema.index({ orderId: 1, createdAt: -1 });

export const DiamondPaymentOrder = mongoose.models.DiamondPaymentOrder || mongoose.model("DiamondPaymentOrder", paymentOrderSchema);
export const DiamondPaymentAdminAudit = mongoose.models.DiamondPaymentAdminAudit || mongoose.model("DiamondPaymentAdminAudit", paymentAdminAuditSchema);
