import Joi from "joi";

const createRoomSchema = Joi.object({
    title: Joi.string().trim().min(3).max(80).required(),

    description: Joi.string()
        .trim()
        .max(500)
        .allow("")
        .default(""),

    maxVideoParticipants: Joi.number()
        .integer()
        .min(2)
        .max(6)
        .default(6),

    maxViewers: Joi.number()
        .integer()
        .min(0)
        .max(1000)
        .default(100),

    isPrivate: Joi.boolean().default(false)
}).unknown(false);

const updateRoomSchema = Joi.object({
    title: Joi.string().trim().min(3).max(80),

    description: Joi.string()
        .trim()
        .max(500)
        .allow(""),

    maxViewers: Joi.number()
        .integer()
        .min(0)
        .max(1000),

    isPrivate: Joi.boolean()
}).min(1).unknown(false);

const joinRoomSchema = Joi.object({
    requestedRole: Joi.string()
        .valid("speaker", "viewer")
        .default("speaker")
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
            message: result.error.details
                .map(item => item.message)
                .join("; ")
        };
    }

    return {
        valid: true,
        value: result.value
    };
};

export const validateCreateRoom = data =>
    validate(createRoomSchema, data);

export const validateUpdateRoom = data =>
    validate(updateRoomSchema, data);

export const validateJoinRoom = data =>
    validate(joinRoomSchema, data);
