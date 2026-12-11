import Joi from "joi";

const objectId = Joi.string().hex().length(24);

const purchaseRoomSchema = Joi.object({
    roomTypeCode: Joi.string()
        .valid("lyuks_2", "komfort_4", "start_6")
        .required(),

    roomMode: Joi.string()
        .valid("open", "private")
        .required(),

    durationMinutes: Joi.number()
        .integer()
        .valid(1, 5, 10, 15, 30, 45, 60)
        .required(),

    inviteeIds: Joi.when("roomMode", {
        is: "private",
        then: Joi.array().items(objectId).unique().min(1).max(5).required(),
        otherwise: Joi.array().items(objectId).unique().max(5).default([])
    })
}).unknown(false);

const joinPrivateSchema = Joi.object({
    code: Joi.string()
        .pattern(/^[a-f0-9]{36}$/i)
        .required()
}).unknown(false);

const validate = (schema, data) => {
    const result = schema.validate(data, {
        abortEarly: false,
        convert: true,
        stripUnknown: false
    });

    if (result.error) {
        return {
            valid: false,
            message: result.error.details.map(item => item.message).join("; ")
        };
    }

    return {
        valid: true,
        value: result.value
    };
};

export const validatePurchaseRoom = data =>
    validate(purchaseRoomSchema, data);

export const validateJoinPrivateRoom = data =>
    validate(joinPrivateSchema, data);
