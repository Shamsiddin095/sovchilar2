import mongoose from "mongoose";

const { Schema } = mongoose;

export const DEFAULT_ROOM_TYPES = [
    { code: "lyuks_2", name: "Lyuks", capacity: 2, purchasePrice: 3, privateRoomFee: 1, sortOrder: 1 },
    { code: "komfort_4", name: "Komfort", capacity: 4, purchasePrice: 2, privateRoomFee: 1, sortOrder: 2 },
    { code: "start_6", name: "Start", capacity: 6, purchasePrice: 1, privateRoomFee: 1, sortOrder: 3 }
];

const roomTypeSchema = new Schema({
    code: {
        type: String,
        required: true,
        unique: true,
        trim: true
    },
    name: {
        type: String,
        required: true,
        trim: true
    },
    capacity: {
        type: Number,
        required: true,
        min: 2,
        max: 6
    },
    purchasePrice: {
        type: Number,
        required: true,
        min: 0.1,
        default: 1
    },
    openEntryFee: {
        type: Number,
        default: 0,
        min: 0
    },
    privateRoomFee: {
        type: Number,
        required: true,
        min: 1
    },
    sortOrder: {
        type: Number,
        required: true,
        default: 0
    },
    isActive: {
        type: Boolean,
        default: true
    }
}, {
    timestamps: true,
    versionKey: false
});

roomTypeSchema.index({ isActive: 1, sortOrder: 1 });

export const RoomType =
    mongoose.models.RoomType ||
    mongoose.model("RoomType", roomTypeSchema);

// Mavjud katalog hujjatlarini ham yangi tariflarga o'tkazadi.
export async function seedDefaultRoomTypes() {
    const operations = DEFAULT_ROOM_TYPES.map(room => ({
        updateOne: {
            filter: { code: room.code },
            update: {
                $set: {
                    ...room,
                    isActive: true
                },
                $unset: {
                    entryFee: "",
                    openEntryFee: "",
                    paymentMode: "",
                    durationPolicy: "",
                    durationMinutes: ""
                }
            },
            upsert: true
        }
    }));

    const activeCodes = DEFAULT_ROOM_TYPES.map(room => room.code);

    await RoomType.updateMany(
        { code: { $nin: activeCodes } },
        { $set: { isActive: false } }
    );

    return RoomType.bulkWrite(operations);
}
