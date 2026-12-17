const API_BASE =
    /^(localhost|127\.0\.0\.1)$/.test(
        location.hostname
    )
        ? "http://localhost:5001/api"
        : "/api";
const token = localStorage.getItem("securepro_admin_token");
const user = JSON.parse(localStorage.getItem("securepro_admin_user") || "null");
if (!token || !user || user.role !== "admin") window.location.href = "login.html";

const $ = id => document.getElementById(id);
const invoiceBody = $("invoiceTableBody");
const errorBox = $("invoiceError");
const successBox = $("invoiceSuccess");
let invoices = [];
let proofs = [];
let enquiryProofs = [];
let referralUsages = [];
let selectedInvoiceStatus = "all";

if (user?.name) $("topbarAdminName").textContent = user.name;
$("logoutButton").onclick = () => {
    localStorage.removeItem("securepro_admin_token");
    localStorage.removeItem("securepro_admin_user");
    window.location.href = "login.html";
};

function message(box, text) { box.textContent = text || ""; box.hidden = !text; }
function esc(v) { return String(v ?? "").replace(/[&<>'"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#039;", '"': "&quot;" }[c])); }
function date(v) { if (!v) return "—"; const d = new Date(v); return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("en-MY", { dateStyle: "medium", timeStyle: "short" }); }
function status(s) { return `<span class="status-badge ${esc(s)}">${esc(String(s || "").replaceAll("_", " "))}</span>`; }
function enquiryProofStatus(s) {
    const value = String(s || "").toLowerCase();
    const label = value === "proof_uploaded" ? "Proof Uploaded" : value.replaceAll("_", " ") || "Received";
    return `<span class="status-badge ${esc(value || "proof_uploaded")}">${esc(label)}</span>`;
}

async function api(path, options = {}) {
    const response = await fetch(`${API_BASE}${path}`, {
        ...options,
        headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) }
    });
    if (response.status === 401 || response.status === 403) {
        localStorage.removeItem("securepro_admin_token");
        localStorage.removeItem("securepro_admin_user");
        window.location.href = "login.html";
        return null;
    }
    const result = await response.json().catch(() => ({ success: false, message: "Invalid server response." }));
    if (!response.ok || !result.success) throw new Error(result.message || `Request failed (${response.status}).`);
    return result;
}

async function loadRequests() {
    const result = await api("/admin/requests");
    const select = $("requestId");
    select.innerHTML = `<option value="">Select a service request</option>`;
    const existing = new Set(invoices.map(i => i.request_id));
    (result?.data || []).forEach(r => {
        /*
         * Only requests that have reached the final invoice stage
         * should appear here. Troubleshooting & Repair reaches this
         * stage directly after Admin approves the technician report.
         */
        if (r.status !== "awaiting_payment") return;

        const name = r.customer?.name || r.customer_name || "Unknown customer";
        const opt = document.createElement("option");
        opt.value = r.id;
        opt.textContent = `${r.request_code} — ${name}`;
        if (existing.has(r.id)) {
            opt.disabled = true;
            opt.textContent += " — Already has invoice";
        }
        select.appendChild(opt);
    });
}

function renderInvoices() {
    $("totalInvoices").textContent = invoices.length;
    $("sentInvoices").textContent = invoices.filter(i => i.status === "sent").length;
    $("submittedInvoices").textContent = invoices.filter(i => i.status === "payment_submitted").length;
    $("paidInvoices").textContent = invoices.filter(i => i.status === "paid").length;

    const enquiryProofsByRequest = new Map();
    enquiryProofs.filter(q => q.payment_proof_url).forEach(quotation => {
        const key = String(quotation.request_id);
        if (!enquiryProofsByRequest.has(key)) enquiryProofsByRequest.set(key, []);
        enquiryProofsByRequest.get(key).push(quotation);
    });

    const records = invoices.map(invoice => {
        const key = String(invoice.request_id);
        const invoicePayments = proofs.filter(p => String(p.invoice_id) === String(invoice.id));
        const requestEnquiryProofs = enquiryProofsByRequest.get(key) || [];
        return {
            invoice,
            invoicePayments,
            enquiryProofs: requestEnquiryProofs,
            sortDate: Math.max(
                new Date(invoice.created_at || 0).getTime() || 0,
                ...invoicePayments.map(p => new Date(p.submitted_at || 0).getTime() || 0),
                ...requestEnquiryProofs.map(q => new Date(q.payment_proof_uploaded_at || 0).getTime() || 0)
            )
        };
    });

    records.sort((a, b) => b.sortDate - a.sortDate);

    const search = ($("invoiceSearch")?.value || "").trim().toLocaleLowerCase();
    const filteredRecords = records.filter(record => {
        const invoice = record.invoice;
        if (selectedInvoiceStatus !== "all" && String(invoice.status || "").toLowerCase() !== selectedInvoiceStatus) {
            return false;
        }
        if (!search) return true;
        const searchable = [
            invoice.invoice_number,
            invoice.customer_name,
            invoice.customer_email,
            invoice.customer_phone,
            invoice.request_code
        ].filter(Boolean).join(" ").toLocaleLowerCase();
        return searchable.includes(search);
    });

    renderInvoiceFilters(records);
    const summary = $("invoiceFilterSummary");
    if (summary) summary.textContent = `Showing ${filteredRecords.length} of ${records.length} invoices`;

    if (!filteredRecords.length) {
        const emptyMessage = records.length
            ? "No invoices match these filters."
            : "No final invoices uploaded yet.";
        invoiceBody.innerHTML = `<tr><td colspan="5" class="empty-state">${emptyMessage}</td></tr>`;
        return;
    }

    invoiceBody.innerHTML = filteredRecords.map(record => {
        const i = record.invoice;
        const referral = referralUsages.find(r => String(r.request_id) === String(i.request_id));
        const referralHtml = referral
            ? `<div class="invoice-referral ${referral.status === "rewarded" ? "applied" : "pending"}">
                    <div><strong>🎁 Referral Reward</strong><span>${esc(referral.referral_code || "—")}</span></div>
                    <div class="muted">Reward: ${esc(referral.reward_type === "percentage" ? `${Number(referral.reward_value || 0)}%` : `RM ${Number(referral.reward_value || 0).toFixed(2)}`)}</div>
                    ${referral.status === "rewarded"
                ? `<span class="referral-applied">✓ Reward Applied</span>`
                : `<button type="button" class="action-button success" data-apply-referral="${esc(referral.id)}">Mark Reward as Applied</button>`}
               </div>`
            : "";

        const enquiryProofHtml = record.enquiryProofs.map(q => `<div class="combined-proof-item enquiry-proof-item">
                    <strong class="combined-proof-kind">Enquiry payment proof</strong>
                    <div class="combined-proof-file">
                        <a class="action-button" href="${esc(q.payment_proof_url)}" target="_blank" rel="noopener">View Proof</a>
                        <span class="muted file-name">${esc(q.payment_proof_name || "Payment proof")}</span>
                    </div>
                    <div class="combined-proof-meta">
                        ${enquiryProofStatus(q.payment_status)}
                        <span class="muted">${date(q.payment_proof_uploaded_at)}</span>
                    </div>
                </div>`).join("");
        const invoiceProofHtml = record.invoicePayments.map(p => `<div class="combined-proof-item invoice-proof-item">
                    <strong class="combined-proof-kind">Final invoice payment proof</strong>
                    <div class="combined-proof-file">
                        <a class="action-button" href="${esc(p.payment_proof_url)}" target="_blank" rel="noopener">View Proof</a>
                        <span class="muted file-name">${esc(p.payment_proof_name || "Payment proof")}</span>
                    </div>
                    <div class="combined-proof-meta">
                        ${status(p.status)}
                        <span class="muted">${date(p.submitted_at)}</span>
                    </div>
                    ${p.status === "pending"
                        ? `<div class="action-group combined-proof-actions">
                                <button class="action-button success" data-approve="${esc(p.id)}">Confirm</button>
                                <button class="action-button danger" data-reject="${esc(p.id)}">Reject</button>
                           </div>`
                        : ""}
                </div>`).join("");
        const proofHtml = [enquiryProofHtml, invoiceProofHtml].filter(Boolean).join("") ||
            `<span class="muted">No payment proof submitted</span>`;

        return `<tr>
        <td><strong>${esc(i.invoice_number)}</strong><div class="muted file-name">${esc(i.invoice_file_name)}</div>${referralHtml}</td>
        <td><strong>${esc(i.customer_name)}</strong><div class="muted">${esc(i.request_code)}</div><div class="muted">${esc(i.customer_email || i.customer_phone || "—")}</div></td>
        <td>${status(i.status)}<div class="muted combined-invoice-date">Uploaded ${date(i.created_at)}</div></td>
        <td><div class="combined-proof-list">${proofHtml}</div></td>
        <td><div class="action-group">
            ${i.invoice_file_url ? `<a class="action-button" href="${esc(i.invoice_file_url)}" target="_blank" rel="noopener">View PDF</a>` : ""}
            ${i.customer_phone && i.invoice_file_url ? `<button class="action-button" data-wa="${esc(i.id)}">WhatsApp</button>` : ""}
            ${i.customer_email ? `<button class="action-button" data-email="${esc(i.id)}">Email</button>` : ""}
        </div></td>
    </tr>`;
    }).join("");
}

function renderInvoiceFilters(records) {
    const filters = $("invoiceStatusFilters");
    if (!filters) return;
    const counts = new Map();
    records.forEach(record => {
        const current = String(record.invoice.status || "").toLowerCase();
        counts.set(current, (counts.get(current) || 0) + 1);
    });
    filters.querySelectorAll("[data-invoice-status]").forEach(button => {
        const value = button.dataset.invoiceStatus;
        const count = value === "all" ? records.length : (counts.get(value) || 0);
        const countElement = button.querySelector("[data-filter-count]");
        if (countElement) countElement.textContent = String(count);
        const active = value === selectedInvoiceStatus;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
    });
}

/*
 * The table is filtered client-side so search and status filters compose
 * without another API request. `load()` refreshes the same filtered view.
 */
$("invoiceSearch")?.addEventListener("input", renderInvoices);
$("invoiceStatusFilters")?.addEventListener("click", event => {
    const button = event.target.closest("[data-invoice-status]");
    if (!button) return;
    selectedInvoiceStatus = button.dataset.invoiceStatus || "all";
    renderInvoices();
});

async function loadInvoiceOptions() {
    const select = $("invoiceId");
    select.innerHTML = `<option value="">Select an invoice</option>`;
    invoices.filter(i => i.status !== "paid").forEach(i => {
        const opt = document.createElement("option");
        opt.value = i.id;
        opt.textContent = `${i.invoice_number} — ${i.customer_name}`;
        select.appendChild(opt);
    });
}

async function load() {
    try {
        message(errorBox, "");
        const [invoiceResult, proofResult, referralResult, quotationResult] = await Promise.all([
            api("/invoices"),
            api("/invoices/payments"),
            api("/referrals/usages"),
            api("/quotations")
        ]);
        invoices = invoiceResult?.data || [];
        proofs = proofResult?.data || [];
        referralUsages = referralResult?.data || [];
        enquiryProofs = quotationResult?.data || [];
        renderInvoices();
        await loadRequests();
        await loadInvoiceOptions();
    } catch (e) {
        message(errorBox, e.message);
    }
}

$("invoiceForm").addEventListener("submit", async e => {
    e.preventDefault();
    message(errorBox, "");
    message(successBox, "");
    const requestId = $("requestId").value;
    const file = $("invoiceFile").files[0];
    if (!requestId || !file) return message(errorBox, "Please select a service request and invoice PDF.");
    if (file.type !== "application/pdf") return message(errorBox, "Invoice must be a PDF file.");

    const data = new FormData();
    data.append("invoice_file", file);
    const button = $("uploadInvoiceButton");
    button.disabled = true;
    button.textContent = "Uploading...";
    try {
        const result = await api(`/invoices/request/${encodeURIComponent(requestId)}`, { method: "POST", body: data });
        message(successBox, result.message);
        e.target.reset();
        await load();
    } catch (err) {
        message(errorBox, err.message);
    } finally {
        button.disabled = false;
        button.textContent = "Upload Invoice";
    }
});

$("proofForm").addEventListener("submit", async e => {
    e.preventDefault();
    message(errorBox, "");
    message(successBox, "");
    const invoiceId = $("invoiceId").value;
    const file = $("proofFile").files[0];
    if (!invoiceId || !file) return message(errorBox, "Please select an invoice and payment proof.");
    const allowed = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
    if (!allowed.includes(file.type)) return message(errorBox, "Payment proof must be PDF, JPG, JPEG, PNG or WEBP.");

    const data = new FormData();
    data.append("payment_proof", file);
    const button = $("uploadProofButton");
    button.disabled = true;
    button.textContent = "Uploading...";
    try {
        const result = await api(`/invoices/${encodeURIComponent(invoiceId)}/payment-proof`, { method: "POST", body: data });
        message(successBox, result.message);
        e.target.reset();
        await load();
    } catch (err) {
        message(errorBox, err.message);
    } finally {
        button.disabled = false;
        button.textContent = "Upload Payment Proof";
    }
});

invoiceBody.addEventListener("click", async e => {
    const wa = e.target.closest("[data-wa]");
    const email = e.target.closest("[data-email]");
    const applyReferral = e.target.closest("[data-apply-referral]");
    const approve = e.target.closest("[data-approve]");
    const reject = e.target.closest("[data-reject]");

    if (approve) {
        if (!confirm("Confirm that this customer payment has been received and verified? The service request will be marked as completed.")) return;
        await verifyPayment(approve.dataset.approve, "approve", "");
        return;
    }
    if (reject) {
        const remarks = prompt("Reason for rejecting this payment proof:");
        if (remarks === null) return;
        if (!remarks.trim()) return alert("A rejection reason is required.");
        await verifyPayment(reject.dataset.reject, "reject", remarks);
        return;
    }

    if (applyReferral) {
        if (!confirm("Mark this referral reward as applied?\n\nMake sure the reward has been considered when preparing the final invoice.")) return;
        applyReferral.disabled = true;
        applyReferral.textContent = "Saving...";
        try {
            const result = await api(`/referrals/usages/${encodeURIComponent(applyReferral.dataset.applyReferral)}/status`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    status: "rewarded",
                    remarks: "Referral reward applied during final invoice preparation."
                })
            });
            message(successBox, result.message);
            await load();
        } catch (err) {
            message(errorBox, err.message);
            applyReferral.disabled = false;
            applyReferral.textContent = "Mark Reward as Applied";
        }
        return;
    }
    if (wa) {
        message(errorBox, "");
        message(successBox, "");
        const i = invoices.find(x => x.id === wa.dataset.wa);
        if (!i) return;
        let phone = String(i.customer_phone || "").replace(/\D/g, "");
        if (phone.startsWith("0")) phone = "60" + phone.slice(1);
        if (!phone.startsWith("60")) phone = `60${phone}`;
        if (!phone || phone.length < 9) {
            message(errorBox, "This customer does not have a valid WhatsApp phone number.");
            return;
        }
        let customerInvoiceUrl = "";
        try {
            customerInvoiceUrl = i.customer_invoice_url
                ? new URL(i.customer_invoice_url, location.origin).toString()
                : "";
        } catch {
            customerInvoiceUrl = "";
        }
        const customerLinkHost = customerInvoiceUrl ? new URL(customerInvoiceUrl).hostname : "";
        const localOnlyLink = !customerInvoiceUrl || ["localhost", "127.0.0.1", "::1"].includes(customerLinkHost);
        if (!customerInvoiceUrl && !localOnlyLink) {
            message(errorBox, "A secure customer invoice link is unavailable. Refresh the page and try again.");
            return;
        }
        const msg = `Hello ${i.customer_name || "Customer"},\n\nYour SecurePro final invoice ${i.invoice_number} is ready.${localOnlyLink ? " Please find the invoice PDF attached." : `\n\nView your invoice securely here:\n${customerInvoiceUrl}`}\n\nThank you for choosing SecurePro System Solutions.`;
        const whatsappWindow = window.open(`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`, "_blank");
        if (!whatsappWindow) {
            message(errorBox, "Allow pop-ups for this site so WhatsApp can open. The invoice is still Draft.");
            return;
        }
        whatsappWindow.opener = null;

        if (localOnlyLink) {
            message(errorBox, "WhatsApp opened with a prepared message. Because this is a local test, attach the invoice PDF manually; the customer cannot open a localhost link. The invoice remains Draft.");
            return;
        }

        wa.disabled = true;
        try {
            const result = await api(`/invoices/${encodeURIComponent(i.id)}/mark-sent`, { method: "PATCH" });
            message(successBox, `${result.message} WhatsApp opened; complete the send in WhatsApp.`);
            await load();
        } catch (err) {
            message(errorBox, err.message);
            wa.disabled = false;
        }
        return;
    }
    if (email) {
        email.disabled = true;
        try {
            const r = await api(`/invoices/${encodeURIComponent(email.dataset.email)}/email`, { method: "POST" });
            message(successBox, r.message);
            await load();
        } catch (err) {
            message(errorBox, err.message);
        } finally {
            email.disabled = false;
        }
    }
});

async function verifyPayment(id, action, remarks) {
    try {
        const result = await api(`/invoices/payments/${encodeURIComponent(id)}/verify`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action, remarks })
        });
        message(successBox, result.message);
        await load();
    } catch (e) {
        message(errorBox, e.message);
    }
}

$("refreshButton").onclick = load;
load();
