const test = require("node:test");
const assert = require("node:assert/strict");
const {
    createPublicInvoiceToken,
    verifyPublicInvoiceToken,
    createPublicInvoiceUrl
} = require("./services/publicInvoiceLink");

const invoiceId = "85c87359-5a29-4c3e-9f6b-5719369cfb5a";

test("short public invoice tokens are scoped to an invoice and expire", () => {
    const previousSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = "test-public-invoice-signing-secret";
    try {
        const now = 1_800_000_000;
        const token = createPublicInvoiceToken(invoiceId, 3600, now);
        assert.equal(token.length, 50);
        assert.deepEqual(verifyPublicInvoiceToken(token, now), {
            invoiceId,
            expiresAt: now + 3600
        });
        assert.equal(verifyPublicInvoiceToken(token, now + 3600), null);
    } finally {
        if (previousSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousSecret;
    }
});

test("public invoice tokens reject tampering and malformed invoice IDs", () => {
    const previousSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = "test-public-invoice-signing-secret";
    try {
        const token = createPublicInvoiceToken(invoiceId, 3600, 1_800_000_000);
        const [payload, signature] = token.split(".");
        const last = signature.endsWith("A") ? "B" : "A";
        assert.equal(verifyPublicInvoiceToken(`${payload}.${signature.slice(0, -1)}${last}`, 1_800_000_001), null);
        assert.throws(() => createPublicInvoiceToken("not-an-invoice-id", 3600, 1_800_000_000));
    } finally {
        if (previousSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousSecret;
    }
});

test("short invoice links use the configured public origin", () => {
    const previousSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = "test-public-invoice-signing-secret";
    try {
        const url = createPublicInvoiceUrl(invoiceId, "https://sopro.my/", 3600);
        assert.match(url, /^https:\/\/sopro\.my\/api\/invoices\/p\//);
        assert.ok(url.length < 100);
    } finally {
        if (previousSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousSecret;
    }
});
