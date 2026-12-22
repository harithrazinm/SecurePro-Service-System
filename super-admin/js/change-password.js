const PASSWORD_API_BASE = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? "http://localhost:5001/api" : "/api";
const PORTALS = [
    { role: "admin", tokenKey: "securepro_admin_token", userKey: "securepro_admin_user", login: "../admin/login.html" },
    { role: "technician", tokenKey: "securepro_technician_token", userKey: "securepro_technician_user", login: "../technician/login.html" },
    { role: "super_admin", tokenKey: "securepro_super_admin_token", userKey: "securepro_super_admin_user", login: "login.html" }
];
const portal = PORTALS.find(item => localStorage.getItem(item.tokenKey));
const form = document.querySelector("#passwordForm");
const errorBox = document.querySelector("#passwordError");
const saveButton = document.querySelector("#savePassword");
let account = {};

if (!portal) {
    location.replace("login.html");
} else {
    try { account = JSON.parse(localStorage.getItem(portal.userKey) || "{}"); } catch (_) {}
    document.querySelector("#accountIdentity").textContent = account.email || account.name || "Staff account";
    document.querySelector("#signInLink").href = portal.login;
}

form.addEventListener("submit", async event => {
    event.preventDefault();
    errorBox.hidden = true;
    const newPassword = document.querySelector("#newPassword").value;
    const confirmPassword = document.querySelector("#confirmPassword").value;
    if (!portal) return;
    saveButton.disabled = true;
    saveButton.textContent = "Updating…";
    try {
        const response = await fetch(`${PASSWORD_API_BASE}/auth/change-password`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${localStorage.getItem(portal.tokenKey)}`
            },
            body: JSON.stringify({ new_password: newPassword, confirm_password: confirmPassword })
        });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || "Unable to update the password.");
        if (window.PasswordCredential && navigator.credentials?.store && account.email) {
            try {
                await navigator.credentials.store(new PasswordCredential({
                    id: account.email,
                    name: account.name || account.email,
                    password: newPassword
                }));
            } catch (_) {}
        }
        localStorage.removeItem(portal.tokenKey);
        localStorage.removeItem(portal.userKey);
        document.querySelector("#changePanel").hidden = true;
        document.querySelector("#completePanel").hidden = false;
    } catch (error) {
        errorBox.textContent = error.message || "Unable to update the password.";
        errorBox.hidden = false;
    } finally {
        saveButton.disabled = false;
        saveButton.textContent = "Update password";
    }
});
