const test = require("node:test");
const assert = require("node:assert/strict");
const { createPublicQuotationToken, verifyPublicQuotationToken, createPublicQuotationUrl } = require("./services/publicQuotationLink");

const quotationId = "37b252df-d69d-499a-b850-fcd03b7ab206";

test("public quotation tokens identify one quotation and expire", () => {
    const previousSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = "test-public-quotation-secret";
    try {
        const token = createPublicQuotationToken(quotationId, 3600, 1000);
        assert.deepEqual(verifyPublicQuotationToken(token, 1001), { quotationId, expiresAt: 4600 });
        assert.equal(verifyPublicQuotationToken(token, 4600), null);
    } finally {
        if (previousSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousSecret;
    }
});

test("public quotation tokens reject tampering and malformed IDs", () => {
    const previousSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = "test-public-quotation-secret";
    try {
        const token = createPublicQuotationToken(quotationId, 3600, 1000);
        assert.equal(verifyPublicQuotationToken(`${token.slice(0, -1)}x`, 1001), null);
        assert.throws(() => createPublicQuotationToken("not-a-uuid"), /Quotation ID is invalid/);
    } finally {
        if (previousSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousSecret;
    }
});

test("public quotation URLs use the configured public origin", () => {
    const previousSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = "test-public-quotation-secret";
    try {
        const url = createPublicQuotationUrl(quotationId, "https://sopro.my/", 3600);
        assert.match(url, /^https:\/\/sopro\.my\/api\/quotations\/p\//);
        assert.ok(url.length < 100);
    } finally {
        if (previousSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = previousSecret;
    }
});
