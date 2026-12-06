const crypto = require("crypto");

const TOKEN_BYTES = 20;
const SIGNATURE_BYTES = 16;
const DEFAULT_TTL_SECONDS = 7 * 24 * 60 * 60;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getSigningSecret() {
    const secret = process.env.MEDIA_SIGNING_SECRET || process.env.JWT_SECRET;
    if (!secret) throw new Error("MEDIA_SIGNING_SECRET or JWT_SECRET must be configured.");
    return secret;
}

function signPayload(payload) {
    return crypto
        .createHmac("sha256", getSigningSecret())
        .update(`securepro-public-invoice-v1\n${payload}`)
        .digest()
        .subarray(0, SIGNATURE_BYTES);
}

function createPublicInvoiceToken(invoiceId, ttlSeconds = DEFAULT_TTL_SECONDS, nowSeconds = Math.floor(Date.now() / 1000)) {
    const normalizedId = String(invoiceId || "").toLowerCase();
    if (!UUID_PATTERN.test(normalizedId)) throw new Error("Invoice ID is invalid.");

    const expiry = nowSeconds + Math.max(60, Math.min(Number(ttlSeconds) || DEFAULT_TTL_SECONDS, 30 * 24 * 60 * 60));
    const payloadBytes = Buffer.alloc(TOKEN_BYTES);
    payloadBytes.set(Buffer.from(normalizedId.replaceAll("-", ""), "hex"), 0);
    payloadBytes.writeUInt32BE(expiry, 16);

    const payload = payloadBytes.toString("base64url");
    const signature = signPayload(payload).toString("base64url");
    return `${payload}.${signature}`;
}

function verifyPublicInvoiceToken(token, nowSeconds = Math.floor(Date.now() / 1000)) {
    const [payload, suppliedSignature, ...extra] = String(token || "").split(".");
    if (!payload || !suppliedSignature || extra.length) return null;

    let payloadBytes;
    let suppliedBytes;
    try {
        payloadBytes = Buffer.from(payload, "base64url");
        suppliedBytes = Buffer.from(suppliedSignature, "base64url");
    } catch {
        return null;
    }

    if (
        payloadBytes.length !== TOKEN_BYTES ||
        suppliedBytes.length !== SIGNATURE_BYTES ||
        payloadBytes.toString("base64url") !== payload ||
        suppliedBytes.toString("base64url") !== suppliedSignature
    ) return null;

    let expected;
    try {
        expected = signPayload(payload);
    } catch {
        return null;
    }

    if (!crypto.timingSafeEqual(expected, suppliedBytes)) return null;

    const expiry = payloadBytes.readUInt32BE(16);
    if (expiry <= nowSeconds) return null;

    const hexId = payloadBytes.subarray(0, 16).toString("hex");
    const invoiceId = `${hexId.slice(0, 8)}-${hexId.slice(8, 12)}-${hexId.slice(12, 16)}-${hexId.slice(16, 20)}-${hexId.slice(20)}`;
    return { invoiceId, expiresAt: expiry };
}

function createPublicInvoiceUrl(invoiceId, origin = "", ttlSeconds = DEFAULT_TTL_SECONDS) {
    const token = createPublicInvoiceToken(invoiceId, ttlSeconds);
    const base = String(origin || "").replace(/\/+$/, "");
    return `${base}/api/invoices/p/${token}`;
}

module.exports = {
    DEFAULT_TTL_SECONDS,
    createPublicInvoiceToken,
    verifyPublicInvoiceToken,
    createPublicInvoiceUrl
};
