const test = require("node:test");
const assert = require("node:assert/strict");
const { renderPublicPdfPage } = require("./services/publicPdfPage");

test("public PDF landing page includes a download action and inline preview", () => {
    const html = renderPublicPdfPage({
        title: "Your SecurePro Invoice",
        fileName: "invoice.pdf",
        fileUrl: "/api/invoices/p/example?file=1",
        downloadUrl: "/api/invoices/p/example?download=1"
    });
    assert.match(html, /Download PDF/);
    assert.match(html, /\/api\/invoices\/p\/example\?download=1/);
    assert.match(html, /iframe/);
    assert.match(html, /\/api\/invoices\/p\/example\?file=1/);
});

test("public PDF landing page escapes user-supplied labels and URLs", () => {
    const html = renderPublicPdfPage({
        title: `<script>alert("x")</script>`,
        fileName: `a"b.pdf`,
        fileUrl: `javascript:alert(1)`,
        downloadUrl: `javascript:alert(2)`
    });
    assert.doesNotMatch(html, /<script>alert/);
    assert.match(html, /&lt;script&gt;/);
    assert.doesNotMatch(html, /href="javascript:/);
});
