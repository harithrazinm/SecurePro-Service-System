const ACCOUNTS_API_BASE = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? "http://localhost:5001/api" : "/api";
const ACCOUNTS_TOKEN_KEY = "securepro_super_admin_token";
const rows = document.querySelector("#accountRows");
const countLabel = document.querySelector("#accountCount");
const notice = document.querySelector("#accountNotice");
const accountDialog = document.querySelector("#accountDialog");
const credentialDialog = document.querySelector("#credentialDialog");
const accountForm = document.querySelector("#accountForm");
let accounts = [];
let editingId = null;

function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

function showNotice(message, isError = false) {
    notice.textContent = message;
    notice.classList.toggle("error", isError);
    notice.hidden = false;
}

async function api(path, options = {}) {
    const response = await fetch(`${ACCOUNTS_API_BASE}/super-admin/accounts${path}`, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem(ACCOUNTS_TOKEN_KEY)}`,
            ...(options.headers || {})
        }
    });
    const result = await response.json().catch(() => ({}));
    if (response.status === 401 || response.status === 403) location.replace("login.html");
    if (!response.ok || !result.success) throw new Error(result.message || "The request could not be completed.");
    return result;
}

function renderAccounts() {
    countLabel.textContent = `${accounts.length} account${accounts.length === 1 ? "" : "s"} · login username is the email address`;
    if (!accounts.length) {
        rows.innerHTML = '<tr><td colspan="6" class="empty-row">No accounts found.</td></tr>';
        return;
    }
    rows.innerHTML = accounts.map(account => {
        const id = escapeHtml(account.id);
        const self = Boolean(account.is_self);
        const needsChange = Boolean(account.must_change_password);
        const roleLabel = account.role === "super_admin" ? "Super Admin" : account.role === "admin" ? "Admin" : "Technician";
        return `<tr>
            <td><strong>${escapeHtml(account.name)}</strong>${self ? '<small>Your account</small>' : ""}</td>
            <td>${escapeHtml(account.email)}</td>
            <td><span class="role-pill ${account.role === "super_admin" ? "super" : ""}">${roleLabel}</span></td>
            <td><span class="status-pill ${escapeHtml(account.status)}">${account.status === "active" ? "Active" : "Inactive"}</span></td>
            <td><span class="security-pill ${needsChange ? "" : "ready"}">${needsChange ? "Change required" : "Password set"}</span></td>
            <td><div class="row-actions"><button class="row-button" type="button" data-action="edit" data-id="${id}">Edit</button><button class="row-button" type="button" data-action="reset" data-id="${id}">Reset password</button>${!self && account.role !== "super_admin" ? `<button class="row-button ${account.status === "active" ? "danger" : ""}" type="button" data-action="toggle" data-id="${id}">${account.status === "active" ? "Deactivate" : "Activate"}</button>` : ""}</div></td>
        </tr>`;
    }).join("");
}

async function loadAccounts() {
    if (!localStorage.getItem(ACCOUNTS_TOKEN_KEY)) {
        location.replace("login.html");
        return;
    }
    rows.innerHTML = '<tr><td colspan="6" class="empty-row">Loading accounts…</td></tr>';
    try {
        const result = await api("");
        accounts = result.data || [];
        const currentUser = JSON.parse(localStorage.getItem("securepro_super_admin_user") || "{}");
        const name = currentUser.name || "Super Admin";
        document.querySelector("#adminName").textContent = name;
        renderAccounts();
    } catch (error) {
        rows.innerHTML = `<tr><td colspan="6" class="empty-row">${escapeHtml(error.message)}</td></tr>`;
        countLabel.textContent = "Unable to load accounts";
    }
}

function openCreateDialog() {
    editingId = null;
    accountForm.reset();
    document.querySelector("#accountDialogTitle").textContent = "Add account";
    document.querySelector("#formEyebrow").textContent = "NEW STAFF ACCOUNT";
    document.querySelector("#saveAccount").textContent = "Create account";
    document.querySelector("#accountRole").disabled = false;
    document.querySelector("#accountStatus").disabled = false;
    document.querySelector("#statusField").hidden = false;
    document.querySelector("#selfEditHint").hidden = true;
    document.querySelector("#formError").hidden = true;
    accountDialog.showModal();
}

function openEditDialog(account) {
    editingId = account.id;
    accountForm.reset();
    document.querySelector("#accountDialogTitle").textContent = "Edit account";
    document.querySelector("#formEyebrow").textContent = "ACCOUNT DETAILS";
    document.querySelector("#saveAccount").textContent = "Save changes";
    document.querySelector("#accountName").value = account.name;
    document.querySelector("#accountEmail").value = account.email;
    document.querySelector("#accountRole").value = account.role;
    document.querySelector("#accountStatus").value = account.status;
    document.querySelector("#accountRole").disabled = Boolean(account.is_self);
    document.querySelector("#accountStatus").disabled = Boolean(account.is_self);
    document.querySelector("#statusField").hidden = Boolean(account.is_self);
    document.querySelector("#selfEditHint").hidden = !account.is_self;
    document.querySelector("#formError").hidden = true;
    accountDialog.showModal();
}

function revealTemporaryPassword(password, isSelf = false, title = "Temporary password") {
    document.querySelector("#credentialTitle").textContent = title;
    document.querySelector("#temporaryPassword").textContent = password;
    document.querySelector("#selfCredentialNote").hidden = !isSelf;
    credentialDialog.dataset.selfReset = isSelf ? "true" : "false";
    credentialDialog.showModal();
}

document.querySelector("#addAccountButton").addEventListener("click", openCreateDialog);
document.querySelector("#refreshAccounts").addEventListener("click", loadAccounts);
document.querySelector("#logoutButton").addEventListener("click", () => {
    localStorage.removeItem(ACCOUNTS_TOKEN_KEY);
    localStorage.removeItem("securepro_super_admin_user");
    location.replace("login.html");
});

document.querySelectorAll("[data-close-dialog]").forEach(button => button.addEventListener("click", () => {
    button.closest("dialog").close();
}));
credentialDialog.addEventListener("close", () => {
    if (credentialDialog.dataset.selfReset !== "true") return;
    localStorage.removeItem(ACCOUNTS_TOKEN_KEY);
    localStorage.removeItem("securepro_super_admin_user");
    location.replace("login.html");
});

accountForm.addEventListener("submit", async event => {
    event.preventDefault();
    const errorBox = document.querySelector("#formError");
    const saveButton = document.querySelector("#saveAccount");
    errorBox.hidden = true;
    const account = accounts.find(item => String(item.id) === String(editingId));
    const payload = {
        name: document.querySelector("#accountName").value.trim(),
        email: document.querySelector("#accountEmail").value.trim(),
        role: account?.is_self ? account.role : document.querySelector("#accountRole").value,
        status: account?.is_self ? account.status : document.querySelector("#accountStatus").value
    };
    saveButton.disabled = true;
    try {
        const result = editingId
            ? await api(`/${encodeURIComponent(editingId)}`, { method: "PATCH", body: JSON.stringify(payload) })
            : await api("", { method: "POST", body: JSON.stringify(payload) });
        accountDialog.close();
        if (result.data?.temporary_password) revealTemporaryPassword(result.data.temporary_password, false, "Account created");
        else if (account?.is_self) {
            showNotice("Your account details were saved. Your session has been signed out for security; sign in again using the updated email address.");
            setTimeout(() => {
                localStorage.removeItem(ACCOUNTS_TOKEN_KEY);
                localStorage.removeItem("securepro_super_admin_user");
                location.replace("login.html");
            }, 1800);
        } else {
            showNotice("Account details updated. Existing sessions for this account were signed out.");
            await loadAccounts();
        }
    } catch (error) {
        errorBox.textContent = error.message;
        errorBox.hidden = false;
    } finally {
        saveButton.disabled = false;
    }
});

rows.addEventListener("click", async event => {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const account = accounts.find(item => String(item.id) === String(button.dataset.id));
    if (!account) return;
    if (button.dataset.action === "edit") {
        openEditDialog(account);
        return;
    }
    if (button.dataset.action === "reset") {
        const selfText = account.is_self ? " This will sign you out." : " The user will be signed out everywhere.";
        if (!window.confirm(`Generate a temporary password for ${account.name}?${selfText}`)) return;
        try {
            const result = await api(`/${encodeURIComponent(account.id)}/reset-password`, { method: "POST", body: "{}" });
            revealTemporaryPassword(result.data.temporary_password, Boolean(result.data.is_self), "Temporary password reset");
            if (!result.data.is_self) await loadAccounts();
        } catch (error) {
            showNotice(error.message, true);
        }
        return;
    }
    if (button.dataset.action === "toggle") {
        const nextStatus = account.status === "active" ? "inactive" : "active";
        const verb = nextStatus === "inactive" ? "deactivate" : "activate";
        if (!window.confirm(`${verb[0].toUpperCase()}${verb.slice(1)} ${account.name}? ${nextStatus === "inactive" ? "They will be signed out and unable to use the staff portal." : "They will be able to sign in again."}`)) return;
        try {
            await api(`/${encodeURIComponent(account.id)}`, { method: "PATCH", body: JSON.stringify({ name: account.name, email: account.email, role: account.role, status: nextStatus }) });
            showNotice(`Account ${nextStatus === "inactive" ? "deactivated" : "activated"}.`);
            await loadAccounts();
        } catch (error) {
            showNotice(error.message, true);
        }
    }
});

document.querySelector("#copyPassword").addEventListener("click", async event => {
    const password = document.querySelector("#temporaryPassword").textContent;
    try {
        await navigator.clipboard.writeText(password);
        event.currentTarget.textContent = "Copied";
    } catch (_) {
        event.currentTarget.textContent = "Select and copy";
    }
});

loadAccounts();
