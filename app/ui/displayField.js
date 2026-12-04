const MAX_FIELD = 64;

const PLAIN = /^[A-Za-z0-9._@+-]+$/;
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g;

const displayField = function (value) {
    if (value === undefined || value === null || value === false) {
        return "";
    }
    let text = String(value).replace(INVISIBLE, "");
    if (text.length > MAX_FIELD) {
        text = text.slice(0, MAX_FIELD) + "…";
    }
    if (text === "" || PLAIN.test(text) || /^[A-Za-z0-9._@+-]+…$/.test(text)) {
        return text;
    }
    return JSON.stringify(text);
}

module.exports = { displayField, MAX_FIELD };
