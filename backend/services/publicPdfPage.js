function escapeHtml(value) {
    return String(value || "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

function safeLocalPath(value) {
    const path = String(value || "");
    return path.startsWith("/") && !path.startsWith("//") && !path.includes("\\")
        ? path
        : "#";
}

function renderPublicPdfPage({ title, fileName, fileUrl, downloadUrl }) {
    const safeTitle = escapeHtml(title || "SecurePro document");
    const safeName = escapeHtml(fileName || "document.pdf");
    const safeFileUrl = escapeHtml(safeLocalPath(fileUrl));
    const safeDownloadUrl = escapeHtml(safeLocalPath(downloadUrl));

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow,noarchive">
<title>${safeTitle} | SecurePro</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f1f5f9;color:#172033;font:16px/1.5 Arial,sans-serif}.top{background:#fff;border-bottom:1px solid #dbe4f0;padding:18px max(20px,calc((100vw - 1100px)/2));display:flex;align-items:center;justify-content:space-between;gap:16px}.brand{font-weight:800;letter-spacing:.02em;color:#17325b}.brand span{color:#2563eb}.wrap{max-width:1100px;margin:28px auto;padding:0 20px}.heading{display:flex;align-items:center;justify-content:space-between;gap:20px;margin-bottom:18px}.heading h1{font-size:clamp(20px,3vw,28px);margin:0}.filename{color:#64748b;font-size:14px;margin-top:4px;overflow-wrap:anywhere}.download{flex:0 0 auto;display:inline-flex;align-items:center;gap:9px;padding:12px 18px;border-radius:10px;background:#2458e8;color:#fff;text-decoration:none;font-weight:700;box-shadow:0 6px 18px #2458e833}.download:hover{background:#1748cf}.preview{height:min(75vh,900px);min-height:420px;background:#fff;border:1px solid #dbe4f0;border-radius:12px;overflow:hidden;box-shadow:0 10px 32px #17325b12}.preview iframe{display:block;width:100%;height:100%;border:0}.fallback{padding:22px}.foot{color:#64748b;font-size:13px;text-align:center;padding:18px}@media(max-width:600px){.top{padding:15px 18px}.wrap{margin:18px auto;padding:0 12px}.heading{align-items:flex-start;flex-direction:column}.download{width:100%;justify-content:center}.preview{height:70vh;min-height:340px}}
</style>
</head>
<body>
<header class="top"><div class="brand">S<span>O</span>Pro <span>System Solutions</span></div></header>
<main class="wrap">
<section class="heading"><div><h1>${safeTitle}</h1><div class="filename">${safeName}</div></div><a class="download" href="${safeDownloadUrl}" download>↓&nbsp; Download PDF</a></section>
<section class="preview" aria-label="PDF preview"><iframe src="${safeFileUrl}" title="${safeTitle} PDF preview"><p class="fallback">Your browser cannot preview this PDF. Use the Download PDF button above.</p></iframe></section>
<div class="foot">SecurePro System Solutions</div>
</main>
</body>
</html>`;
}

module.exports = { renderPublicPdfPage };
