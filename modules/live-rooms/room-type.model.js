import mongoose from "mongoose";

const { Schema } = mongoose;

export const DEFAULT_ROOM_TYPES = [
    { code: "two_person", name: "2 kishilik", capacity: 2, openEntryFee: 3, privateRoomFee: 3, durationMinutes: 60, sortOrder: 1 },
    { code: "four_person", name: "4 kishilik", capacity: 4, openEntryFee: 2, privateRoomFee: 2, durationMinutes: 60, sortOrder: 2 },
    { code: "six_person", name: "6 kishilik", capacity: 6, openEntryFee: 1, privateRoomFee: 1, durationMinutes: 60, sortOrder: 3 }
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
    openEntryFee: {
        type: Number,
        required: true,
        min: 1
    },
    privateRoomFee: {
        type: Number,
        required: true,
        min: 1
    },
    durationMinutes: {
        type: Number,
        required: true,
        min: 1,
        default: 30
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
                    paymentMode: "",
                    durationPolicy: ""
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
