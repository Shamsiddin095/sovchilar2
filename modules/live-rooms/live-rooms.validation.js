import Joi from "joi";

const objectId = Joi.string().hex().length(24);

const validate = (schema, data) => {
    const result = schema.validate(data, { abortEarly: false, convert: true, stripUnknown: false });
    if (result.error) {
        return { valid: false, message: result.error.details.map(item => item.message).join("; ") };
    }
    return { valid: true, value: result.value };
};

// Faqat katalogda mavjud xona identifikatorlari bilan ishlash uchun parametr tekshiruvi.
export const validateRoomId = value => validate(
    Joi.object({ roomId: objectId.required() }).unknown(false),
    { roomId: value }
);
