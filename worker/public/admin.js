// Admin page: approve, reject or turn off accounts, and set a new password for someone who forgot theirs.
// The server checks admin rights on every call; this page only shows what the server allows.
"use strict";

const $ = (id) => document.getElementById(id);

// The admin key is kept only for this browser tab (sessionStorage) and sent with every admin request.
const KEY_STORE = "mm_admin_key";
const adminKey = () => { try { return sessionStorage.getItem(KEY_STORE) || ""; } catch { return ""; } };

async function api(path, body) {
  const headers = { "x-admin-key": adminKey() };
  if (body) headers["content-type"] = "application/json";
  const res = await fetch(path, {
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  let data = {};
  try { data = await res.json(); } catch { /* empty */ }
  return { ok: res.ok, status: res.status, data };
}

function setMessage(text, kind) {
  $("message").textContent = text || "";
  $("message").className = "msg" + (kind ? " " + kind : "");
}

function button(label, onClick, cls = "btn sm primary") {
  const b = document.createElement("button");
  b.className = cls;
  b.textContent = label;
  b.addEventListener("click", onClick);
  return b;
}

async function act(user, action, body) {
  const { ok, data } = await api(`/api/admin/users/${user.id}/${action}`, body || {});
  if (!ok && (data.error === "bad_admin_key" || data.error === "admin_key_not_set")) return askForKey(data);
  if (!ok) return setMessage(data.message || `Could not ${action.replace("-", " ")} ${user.email}.`, "error");
  setMessage(action === "reset-password" ? `New password set for ${user.email}. Tell them what it is.` : action === "set-tier" ? `${user.email} is now ${data.tier === "premium" ? "Premium" : "Free"}.` : `${user.email}: ${data.status}.${data.emailed === true ? " Approval email sent." : data.emailed === false ? " The approval email could not be sent; let them know yourself." : ""}`, "ok");
  load();
}

function resetRow(user, cell) {
  cell.innerHTML = "";
  const input = document.createElement("input");
  input.type = "text";
  input.placeholder = "New password (10+ characters)";
  input.autocomplete = "off";
  cell.append(input, button("Save", () => act(user, "reset-password", { password: input.value })), button("Cancel", load, "btn sm"));
  input.focus();
}

async function load() {
  const { ok, status, data } = await api("/api/admin/users");
  const tbody = $("users");
  tbody.innerHTML = "";
  if (status === 401) {
    setMessage("You need to sign in as the admin first. ", "error");
    const link = document.createElement("a");
    link.href = "/?next=admin";
    link.textContent = "Sign in";
    $("message").append(link);
    return;
  }
  if (status === 403 && (data.error === "bad_admin_key" || data.error === "admin_key_not_set")) return askForKey(data);
  if (status === 403) return setMessage("This account is not an admin.", "error");
  $("keyBox").classList.add("hidden");
  $("usersPanel").classList.remove("hidden");
  if (!ok) return setMessage("Could not load accounts.", "error");

  for (const user of data.users) {
    const tr = document.createElement("tr");
    const email = document.createElement("td");
    email.textContent = user.email + (user.is_admin ? " (admin)" : "");
    const status = document.createElement("td");
    const pill = document.createElement("span");
    pill.className = "pill " + user.status;
    pill.textContent = user.status;
    status.append(pill);
    const created = document.createElement("td");
    created.textContent = new Date(user.created_at.replace(" ", "T") + "Z").toLocaleString();
    const actions = document.createElement("td");
    const row = document.createElement("div");
    row.className = "row-actions";
    if (!user.is_admin) {
      if (user.status !== "approved") row.append(button("Approve", () => act(user, "approve")));
      if (user.status === "pending") row.append(button("Reject", () => act(user, "reject"), "btn sm"));
      if (user.status === "approved") row.append(button("Turn off", () => act(user, "disable"), "btn sm"));
    }
    if (user.status === "approved" && !user.is_admin) {
      const premium = user.tier === "premium";
      row.append(button(premium ? "Make Free" : "Make Premium", () => act(user, "set-tier", { tier: premium ? "free" : "premium" }), premium ? "btn sm" : "btn sm primary"));
    }
    row.append(button("Set password", () => resetRow(user, row), "btn sm"));
    actions.append(row);
    const plan = document.createElement("td");
    const tierPill = document.createElement("span");
    const isPremium = user.tier === "premium" || user.is_admin;
    tierPill.className = "pill " + (isPremium ? "approved" : "no");
    tierPill.textContent = isPremium ? "Premium" : "Free";
    plan.append(tierPill, document.createTextNode(` ${user.scans_24h ?? 0} scans in 24h`));
    tr.append(email, status, plan, created, actions);
    tbody.append(tr);
  }
}

function askForKey(data) {
  $("usersPanel").classList.add("hidden");
  $("keyBox").classList.remove("hidden");
  if (data.error === "admin_key_not_set") {
    setMessage("The admin key has not been set up yet. Set it with: npx wrangler secret put ADMIN_KEY", "error");
    return;
  }
  setMessage(adminKey() ? "That admin key is not right." : "", adminKey() ? "error" : "");
  try { sessionStorage.removeItem(KEY_STORE); } catch { /* ignore */ }
  $("keyInput").value = "";
  $("keyInput").focus();
}

$("keyForm").addEventListener("submit", (e) => {
  e.preventDefault();
  try { sessionStorage.setItem(KEY_STORE, $("keyInput").value); } catch { /* ignore */ }
  setMessage("");
  load();
});

load();
