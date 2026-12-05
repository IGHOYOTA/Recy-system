import { request, money, date, escape as e } from "./api.js";
import { start as startBarcodeScanner } from "./scanner-lib.js";
const app = document.querySelector("#app"),
  dialog = document.querySelector("#dialog");
let me = null,
  current = "",
  generation = 0,
  activeTab = "deposits",
  offset = 0,
  filters = {};
let promptBagDrop = false,
  bagDrop = null;
const PAGE = 20;
const paths = {
  home: "M3 10 12 3l9 7v10H3Zm6 10v-7h6v7",
  transactions: "M4 7h16M4 12h16M4 17h16m-3-3 3 3-3 3M7 4 4 7l3 3",
  wallet: "M3 6h17v14H3Zm0 0 14-3v3m-3 6h7v5h-7Z",
  bell: "M6 9a6 6 0 0 1 12 0v7l2 2H4l2-2Zm4 12h4",
  user: "M8 7a4 4 0 1 0 8 0 4 4 0 0 0-8 0M4 21a8 8 0 0 1 16 0",
  help: "M9 9a3 3 0 1 1 5 2c-2 1-2 2-2 3m0 3v1M2 12a10 10 0 1 0 20 0 10 10 0 0 0-20 0",
  arrow: "M5 12h14m-5-5 5 5-5 5",
  bottle: "M10 3h4v4l3 4v9H7v-9l3-4Zm-3 11h10",
  check: "m5 12 4 4L19 6",
  scan: "M4 7V4h3m10 0h3v3m0 10v3h-3M7 20H4v-3m2-5h12m-9-3v6m6-6v6",
  machine: "M5 2h14v20H5Zm4 4h6v6H9Zm0 11h6",
  truck:
    "M2 6h12v11H2Zm12 5h4l4 4v2h-8M5 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4m13 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4",
  pin: "M12 22S4 14 4 9a8 8 0 0 1 16 0c0 5-8 13-8 13m-11-13a3 3 0 1 0 6 0 3 3 0 0 0-6 0",
  review: "M5 3h14v18H5Zm4 5h6m-6 4h6m-6 4h3",
  settings:
    "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2",
};
const icon = (name) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name] || paths.review}"/></svg>`;
const logo = () =>
  `<a class="logo" href="#/"><img src="/assets/mark.svg" alt="">recy<span class="dot"></span></a>`;
const bottle = () =>
  `<svg class="bottle-art" viewBox="0 0 120 190" aria-hidden="true"><rect x="43" y="7" width="34" height="18" rx="4" fill="#28583b"/><path d="M47 25h26v19c0 11 22 18 22 39v82c0 10-7 17-17 17H42c-10 0-17-7-17-17V83c0-21 22-28 22-39Z" fill="#a9c48b" stroke="#718f58" stroke-width="2"/><path d="M33 91h54v50H33Z" fill="#f7f6e7"/><path d="m47 120 9-15 7 4m-9-2 2-5 8 1m10 19-1 10H55m4-4-5 4 5 5m-16-14-5-8 9-14m-1 5 2-6-7 1" fill="none" stroke="#42653d" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M36 154h48M36 161h48" stroke="#8aa971" stroke-width="2"/><path d="M39 63c-5 7-7 13-7 21" stroke="#d4e4b8" stroke-width="5" stroke-linecap="round"/></svg>`;
const label = (s) =>
  String(s || "pending")
    .replaceAll("_", " ")
    .replace(/^./, (x) => x.toUpperCase());
const badge = (s) =>
  `<span class="badge ${["needs_review", "pending", "processing", "almost_full", "investigating", "open", "scheduled", "collected", "in_transit", "delivered"].includes(s) ? "warn" : ["full", "rejected", "disabled", "cancelled"].includes(s) ? "bad" : ["active", "posted", "paid", "verified", "approved", "resolved", "normal"].includes(s) ? "" : "neutral"}">${e(label(s))}</span>`;
const localTimestamp = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19);
};
const short = (id) =>
  String(id || "")
    .slice(0, 8)
    .toUpperCase();
const can = (role) => me?.roles?.includes(role);
const ops = () => can("administrator") || can("operations_reviewer");
const finance = () => can("administrator") || can("payout_processor");
const staff = () => Boolean(me?.roles?.length);
const field = (name, title, type = "text", extra = "", value = "") =>
  `<label class="field"><span>${title}</span><input name="${name}" type="${type}" value="${e(value)}" ${extra}></label>`;
const textarea = (name, title, required = true) =>
  `<label class="field"><span>${title}</span><textarea name="${name}" maxlength="2000" ${required ? "required" : ""}></textarea></label>`;
const select = (name, title, options) =>
  `<label class="field"><span>${title}</span><select name="${name}" aria-label="${e(title)}" required>${options}</select></label>`;
const option = (value, name) =>
  `<option value="${e(value)}">${e(name)}</option>`;
const details = (obj) =>
  `<dl class="details-grid">${Object.entries(obj)
    .map(([k, v]) => `<div><dt>${e(k)}</dt><dd>${e(v ?? "—")}</dd></div>`)
    .join("")}</dl>`;
const empty = (
  title = "Nothing here yet",
  description = "Your records will appear here when there is activity.",
) =>
  `<div class="empty">${icon("bottle")}<h3>${e(title)}</h3><p>${e(description)}</p></div>`;
const table = (headers, rows) =>
  rows.length
    ? `<div class="table-wrap"><table><thead><tr>${headers.map((x) => `<th>${x}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`
    : empty();
const pageHeading = (title, description, action = "") =>
  `<div class="page-heading"><div><h1>${e(title)}</h1><p>${e(description)}</p></div><div class="heading-actions">${action}</div></div>`;
const button = (text, action, cls = "secondary", attributes = "") =>
  `<button class="button ${cls}" data-action="${action}" ${attributes}>${text}</button>`;
const number = (value) =>
  new Intl.NumberFormat("en-CA").format(Number(value || 0));
function toast(message) {
  const t = document.querySelector("#toast");
  t.textContent = message;
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 5000);
}
function errorHTML(error) {
  return `<div class="alert error" role="alert">${e(error.message)}${error.code === "reauthentication_required" ? '<br><a href="#/login">Log in again to confirm this action.</a>' : ""}${error.reference ? `<br><small>Reference: ${e(error.reference)}</small>` : ""}</div>`;
}
function errorMessage(error, root = dialog) {
  const target = root.querySelector("[data-error]");
  if (target) target.innerHTML = errorHTML(error);
  else toast(error.message);
}
function formData(form) {
  return Object.fromEntries(new FormData(form));
}
function modal(title, body, onSubmit) {
  dialog.innerHTML = `<div class="dialog-heading"><h2 id="dialog-title">${e(title)}</h2><button class="close" data-action="close-dialog" aria-label="Close">×</button></div><div data-error></div>${body}`;
  dialog.showModal();
  const form = dialog.querySelector("form");
  if (form) {
    form.dataset.key = crypto.randomUUID();
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const submit = form.querySelector("[type=submit]");
      submit.disabled = true;
      dialog.querySelector("[data-error]").innerHTML = "";
      try {
        await onSubmit(formData(form), form.dataset.key, form);
        dialog.close();
        toast("Saved successfully");
        await route();
      } catch (error) {
        errorMessage(error);
      } finally {
        submit.disabled = false;
      }
    });
  }
}
function stopBagCamera() {
  if (bagDrop?.idleTimer) clearTimeout(bagDrop.idleTimer);
  if (bagDrop?.stopScanner) bagDrop.stopScanner();
  if (bagDrop) bagDrop.stopScanner = null;
}
dialog.addEventListener("close", () => {
  const active = bagDrop;
  stopBagCamera();
  bagDrop = null;
  if (active && !active.finished)
    request(`/bag-drops/${active.id}/cancel`, { method: "POST", body: {} }).catch(() => {});
});
async function bagDropPrompt() {
  await bagDropCountForm();
}
async function bagDropCountForm() {
  try {
    const session = await request("/bag-drops", {
      method: "POST",
      key: crypto.randomUUID(),
      body: {},
    });
    bagDropScanner(session);
  } catch (error) {
    dialog.innerHTML = `<div class="dialog-heading"><h2 id="dialog-title">Bottle bag drop-off</h2><button class="close" data-action="close-dialog" aria-label="Close">×</button></div><div data-error></div>`;
    dialog.showModal();
    errorMessage(error, dialog);
  }
}
function resetBagIdleTimer() {
  if (!bagDrop) return;
  if (bagDrop.idleTimer) clearTimeout(bagDrop.idleTimer);
  bagDrop.idleTimer = setTimeout(async () => {
    if (!bagDrop) return;
    if (bagDrop.codes.length > 0) {
      await submitBagDrop();
    } else {
      await request(`/bag-drops/${bagDrop.id}/cancel`, { method: "POST", body: {} }).catch(() => {});
      bagDrop.finished = true;
      stopBagCamera();
      dialog.close();
      toast("Camera closed. No bag barcodes were detected.");
    }
  }, 30000);
}
function updateBagProgress() {
  if (!bagDrop) return;
  const progress = dialog.querySelector("#bag-progress");
  if (!progress) return;
  progress.innerHTML = `<strong>${bagDrop.codes.length} bag${bagDrop.codes.length === 1 ? "" : "s"} scanned</strong><ul>${bagDrop.codes.map((code) => `<li>${e(code)} ${icon("check")}</li>`).join("")}</ul>`;
}
async function recordBagCode(value) {
  const code = String(value || "").trim().toUpperCase();
  if (!code || !bagDrop || bagDrop.busy || bagDrop.codes.includes(code)) return;
  if (!/^[A-Z0-9-]{4,80}$/.test(code))
    throw new Error("This barcode does not contain a valid bag label. Scan the barcode printed on the issued bag label.");
  bagDrop.busy = true;
  try {
    await request(`/bag-drops/${bagDrop.id}/bags`, {
      method: "POST",
      body: { code },
    });
    bagDrop.codes.push(code);
    resetBagIdleTimer();
    const error = dialog.querySelector("[data-error]");
    if (error) error.innerHTML = "";
    updateBagProgress();
  } finally {
    bagDrop.busy = false;
  }
}
function bagDropScanner(session) {
  stopBagCamera();
  bagDrop = {
    id: session.id,
    codes: [],
    lastDecodedValue: null,
    stopScanner: null,
    idleTimer: null,
    busy: false,
  };
  dialog.innerHTML = `<div class="dialog-heading"><h2 id="dialog-title">Deposit bag barcodes</h2><button class="close" data-action="close-dialog" aria-label="Close">×</button></div><p class="supporting">The camera will close after 30 seconds without detecting a barcode.</p><div data-error></div><div class="bag-camera"><video id="bag-camera" autoplay muted playsinline aria-label="Camera preview for bag barcode"></video><span class="bag-camera-status">Starting camera…</span></div><div class="bag-code-entry"><form id="bag-code-form">${field("code", "Bag label code", "text", 'required maxlength="80" autocomplete="off"')}<button class="button secondary" type="submit">Add code manually</button></form></div><div id="bag-progress" class="bag-progress"></div><button class="bag-end-button" data-action="bag-drop-submit">${icon("check")}<span>End drop-off</span></button>`;
  dialog.showModal();
  dialog.querySelector("#bag-code-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const input = form.elements.code;
    try {
      await recordBagCode(input.value);
      if (bagDrop?.codes.includes(input.value.trim().toUpperCase())) input.value = "";
      input.focus();
    } catch (error) {
      errorMessage(error, dialog);
    }
  });
  updateBagProgress();
  resetBagIdleTimer();
  startBagCamera().catch((error) => errorMessage(error, dialog));
}
async function startBagCamera() {
  if (!bagDrop || !window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    throw new Error("Camera access is not available. Enter each label code below.");
  }
  const video = dialog.querySelector("#bag-camera");
  const status = dialog.querySelector(".bag-camera-status");
  const activeDrop = bagDrop;
  try {
    const stopScanner = await startBarcodeScanner(video, (value) => {
      if (bagDrop !== activeDrop) return;
      const normalized = String(value || "").trim().toUpperCase();
      if (!normalized || normalized === bagDrop?.lastDecodedValue) return;
      if (bagDrop) bagDrop.lastDecodedValue = normalized;
      recordBagCode(value).catch((error) => errorMessage(error, dialog));
    });
    if (bagDrop !== activeDrop || !dialog.open) {
      stopScanner();
      return;
    }
    bagDrop.stopScanner = stopScanner;
    if (status) status.textContent = "Scanning barcode…";
  } catch (error) {
    stopBagCamera();
    throw error;
  }
}
async function submitBagDrop() {
  if (!bagDrop || bagDrop.codes.length < 1 || bagDrop.submitting) {
    if (bagDrop?.codes.length === 0) toast("Scan at least one bag barcode before ending the drop-off.");
    return;
  }
  bagDrop.submitting = true;
  try {
    await request(`/bag-drops/${bagDrop.id}/submit`, { method: "POST", body: {} });
    bagDrop.finished = true;
    stopBagCamera();
    dialog.close();
    toast("Bag drop-off submitted for processing.");
    await route();
  } finally {
    if (bagDrop) bagDrop.submitting = false;
  }
}
const submitButton = (name = "Save") =>
  `<div class="form-actions"><button class="button" type="submit">${name}</button><button class="button secondary" type="button" data-action="close-dialog">Cancel</button></div>`;
const pager = (count) =>
  `<div class="table-footer"><span>Showing ${offset + 1}–${offset + count} · ${PAGE} per page</span><div><button data-action="previous" ${offset === 0 ? "disabled" : ""}>Previous</button> <button data-action="next" ${count < PAGE ? "disabled" : ""}>Next</button></div></div>`;
const query = () =>
  `?limit=${PAGE}&offset=${offset}${Object.entries(filters)
    .filter(([, v]) => v)
    .map(([k, v]) => `&${k}=${encodeURIComponent(v)}`)
    .join("")}`;
function publicHeader() {
  return `<header class="public-header">${logo()}<nav><a class="link how-link" href="#/how-it-works">How it works</a><a class="link" href="#/login">Log in</a><a class="button" href="#/signup">Create account ${icon("arrow")}</a></nav></header>`;
}
const publicFooter = () =>
  `<footer class="public-footer"><span>Recy · Make every bottle count.</span><span>All rewards in CAD · <a href="#/help">Help</a></span></footer>`;
function landing() {
  app.innerHTML =
    publicHeader() +
    `<main class="landing"><section class="hero"><div><p class="eyebrow">A little return. A bigger difference.</p><h1>Good for the planet.<br><em>Good for your pocket.</em></h1><p>Drop off labeled bags of recyclable bottles, track processing results, and receive rewards for accepted contents.</p><div class="form-actions"><a class="button" href="#/signup">Start your recycling journey ${icon("arrow")}</a><a class="link" href="#/how-it-works">See how it works</a></div><p class="supporting">7¢ per accepted bottle after processing.</p></div><div class="hero-art">${bottle()}<div class="reward-label"><strong>+$0.07</strong><small>for every accepted bottle</small></div></div></section><section class="how-it-works" id="how-it-works"><p class="eyebrow">Small habits, real rewards</p><h2>Your next return starts here.</h2><div class="grid three">${[
      [
        "01",
        "Drop off your bags",
        "Start a session, scan each unique bag label, then hand over the complete drop-off.",
      ],
      [
        "02",
        "Follow processing",
        "See accepted and rejected contents recorded for each bag at the processing location.",
      ],
      [
        "03",
        "Request your withdrawal",
        "Withdraw $5 or more to your Interac email. No fees, with manual processing within 24 hours.",
      ],
    ]
      .map(
        ([n, t, d]) =>
          `<article class="card step"><span class="step-number">${n}</span><h3>${t}</h3><p>${d}</p></article>`,
      )
      .join("")}</div></section></main>` +
    publicFooter();
}
function shell(title) {
  const admin = current.startsWith("admin/");
  const customer = [
    ["overview", "home", "Overview"],
    ["transactions", "transactions", "Transactions"],
    ["withdraw", "wallet", "Withdraw"],
    ["notifications", "bell", "Notifications"],
    ["support", "help", "Support"],
    ["account", "user", "Account"],
  ];
  const adminNav = [
    ...(ops()
      ? [
          ["admin/overview", "home", "Overview"],
          ["admin/reviews", "review", "Deposit reviews"],
          ["admin/bag-drops", "bottle", "Bag processing"],
        ]
      : []),
    ...(finance() ? [["admin/withdrawals", "wallet", "Withdrawals"]] : []),
    ...(ops() ? [["admin/machines", "machine", "Machines"]] : []),
    ...(ops() || can("collector") || can("depot_receiver")
      ? [
          ["admin/evacuations", "truck", "Evacuations"],
          ["admin/depots", "pin", "Receiving depots"],
        ]
      : []),
    ...(finance() ? [["admin/support", "help", "Support queue"]] : []),
    ...(ops() ? [["admin/audit", "review", "Audit log"]] : []),
    ...(can("administrator")
      ? [["admin/settings", "settings", "Staff & machines"]]
      : []),
  ];
  const initial =
    (me.user.first_name?.[0] || "") + (me.user.last_name?.[0] || "");
  app.innerHTML = `<div class="app-shell"><aside class="sidebar">${logo()}<p class="eyebrow nav-label">${admin ? "Back office" : "Your space"}</p><nav class="nav">${(admin ? adminNav : customer).map(([href, i, name]) => `<a href="#/${href}" class="${current === href ? "active" : ""}" ${current === href ? 'aria-current="page"' : ""}>${icon(i)}${name}</a>`).join("")}</nav><div class="sidebar-footer"><div class="recycle-note">${icon("bottle")}<strong>Small returns. Lasting habits.</strong>Every accepted bottle is another step toward a circular future.</div><div class="user-chip"><div class="avatar">${e(initial)}</div><div><strong>${e(me.user.first_name + " " + me.user.last_name)}</strong><small>${admin ? "Staff workspace" : "Recy member"}</small></div></div></div></aside><section class="workspace"><header class="topbar"><div><button class="mobile-menu" data-action="menu" aria-label="Open navigation">☰</button><span class="breadcrumb">${admin ? "Back office" : "My Recy"} <span aria-hidden="true"> / </span> ${e(title)}</span></div><div class="top-actions">${staff() ? `<a class="link" href="#/${admin ? "overview" : ops() ? "admin/overview" : finance() ? "admin/withdrawals" : "admin/evacuations"}">${admin ? "Customer view" : "Staff workspace"}</a>` : ""}${!admin ? `<button class="button bag-drop-action" data-action="bag-drop-start" title="Start bottle bag drop-off" aria-label="Start bottle bag drop-off">${icon("scan")}<span class="bag-drop-label">Start bag drop-off</span></button>` : ""}<button data-action="refresh" aria-label="Refresh this page">${icon("transactions")}</button><a href="#/notifications" aria-label="Notifications">${icon("bell")}</a><button data-action="logout">Log out</button><span class="avatar">${e(initial)}</span></div></header><main class="main" id="view"><div class="loading" role="status">Loading ${e(title.toLowerCase())}…</div></main></section></div>`;
}
function stat(title, value, note, i = "wallet", featured = false) {
  return `<article class="card stat ${featured ? "featured" : ""}"><div class="stat-top">${title}<span class="stat-icon">${icon(i)}</span></div><span class="value number">${value}</span><p>${note}</p></article>`;
}
function depositRows(items) {
  function bagDropRows(items) {
    return items.map((s) =>
      `<tr><td><strong>Bottle bag drop-off</strong><small>#${short(s.id)}</small></td><td>${e(date(s.submitted_at || s.created_at))}</td><td>${number(s.scanned_bag_count ?? s.expected_bag_count)} bags</td><td>${s.accepted_content_count == null ? "Awaiting processing" : `${number(s.accepted_content_count)} accepted · ${number(s.rejected_content_count)} rejected`}</td><td>${money(s.reward_amount_cents)}</td><td>${badge(s.status)}</td><td><button class="link" data-action="bag-drop-detail" data-id="${s.id}">View ${icon("arrow")}</button></td></tr>`,
    );
  }
  return items.map(
    (s) =>
      `<tr><td><strong>Bottle deposit</strong><small>#${short(s.id)}</small></td><td>${e(date(s.ended_at || s.started_at))}</td><td>${e(s.machine_code || short(s.machine_id))}</td><td>${s.accepted_count ?? "—"} <small>accepted</small></td><td>${money(s.review_amount_cents || s.reward_total_cents)}</td><td>${badge(s.review_resolution || s.reconciliation_status)}</td><td><button class="link" data-action="deposit-detail" data-id="${s.id}">View ${icon("arrow")}</button></td></tr>`,
  );
}
function payoutRows(items, admin = false) {
  return items.map(
    (p) =>
      `<tr><td><strong>${money(p.amount_cents)}</strong><small>#${short(p.id)}</small></td><td>${e(p.destination_email)}</td><td>${e(date(p.requested_at))}</td><td>${badge(p.status)}</td><td>${e(date(p.processing_due_at))}</td><td><button class="link" data-action="${admin ? "admin-payout-detail" : "payout-detail"}" data-id="${p.id}">View ${icon("arrow")}</button></td></tr>`,
  );
}
async function overview() {
  const [wallet, summary, records, bagDrops] = await Promise.all([
    request("/wallet"),
    request("/me/summary"),
    request("/collection-sessions?limit=5"),
    request("/bag-drops?limit=5"),
  ]);
  const recent = [...records.items.map((row) => ({ ...row, historyType: "machine" })),
    ...bagDrops.items.map((row) => ({ ...row, historyType: "bag" }))]
    .sort((a, b) => new Date(b.submitted_at || b.ended_at || b.created_at || b.started_at) - new Date(a.submitted_at || a.ended_at || a.created_at || a.started_at))
    .slice(0, 5);
  return (
    pageHeading(
      `Welcome back, ${me.user.first_name}.`,
      "A little progress, with every return.",
      `${button(`${icon("scan")}Start bag drop-off`, "bag-drop-start") }<a class="button secondary" href="#/withdraw">Request withdrawal ${icon("arrow")}</a>`,
    ) +
    `<div class="grid three">${stat("Available balance", money(wallet.available_cents) + '<span class="currency">CAD</span>', "Ready to withdraw · $5 minimum", "wallet", true)}${stat("Reserved for withdrawals", money(wallet.reserved_cents), "Held while your request is processed", "transactions")}${stat("Bottles accepted", number(summary.accepted_bottles), "Across all your recycling sessions", "bottle")}</div>` +
    `<div class="journey section-gap"><article class="rewards-banner"><div><span class="eyebrow">Your next good habit</span><h2>Every bottle has<br>another chapter.</h2><p>Earn 7¢ for each bottle accepted during processing. Your next bag drop-off is a step forward.</p><a class="link" href="#/transactions">See your recycling history ${icon("arrow")}</a></div>${bottle()}</article><article class="card"><div class="card-title"><h2>Your rewards, at a glance</h2>${icon("bottle")}</div><div class="mini-stat"><span>Completed bottle deposits</span><strong>${number(summary.completed_sessions)}</strong></div><div class="mini-stat"><span>Withdrawals paid</span><strong>${money(summary.paid_withdrawals_cents)}</strong></div><div class="mini-stat"><span>Total wallet balance</span><strong>${money(Number(wallet.available_cents) + Number(wallet.reserved_cents))}</strong></div></article></div>` +
    `<section class="card table-card section-gap"><div class="card-title"><h2>Recent bottle deposits</h2><a class="link" href="#/transactions">View all transactions ${icon("arrow")}</a></div>${table(["Activity", "Date", "Drop-off", "Contents", "Reward", "Status", ""], recent.map((row) => row.historyType === "bag"
      ? `<tr><td><strong>Bottle bag drop-off</strong><small>#${short(row.id)}</small></td><td>${e(date(row.submitted_at || row.created_at))}</td><td>${number(row.scanned_bag_count ?? row.expected_bag_count)} bags</td><td>${row.accepted_content_count == null ? "Awaiting processing" : `${number(row.accepted_content_count)} accepted · ${number(row.rejected_content_count)} rejected`}</td><td>${money(row.reward_amount_cents)}</td><td>${badge(row.status)}</td><td><button class="link" data-action="bag-drop-detail" data-id="${row.id}">View ${icon("arrow")}</button></td></tr>`
      : depositRows([row])[0]))}</section><div class="footer-note"><span>Make every bottle count.</span><span>Rewards are in Canadian dollars · Updated just now</span></div>`
  );
}
const filterToolbar = (statuses) =>
  `<form id="filters" class="toolbar"><label>From (UTC)<input name="from" type="date" value="${e(filters.from || "")}"></label><label>To (UTC)<input name="to" type="date" value="${e(filters.to || "")}"></label><label>Status<select name="status"><option value="">All statuses</option>${statuses.map((s) => `<option value="${s}" ${filters.status === s ? "selected" : ""}>${label(s)}</option>`).join("")}</select></label><button class="button secondary small" type="submit">Apply filters</button><button type="button" class="link" data-action="reset-filters">Reset</button></form>`;
async function transactions() {
  let content, items;
  if (activeTab === "deposits") {
    const [legacy, bags] = await Promise.all([
      request("/collection-sessions" + query()),
      request("/bag-drops" + query()),
    ]);
    items = [...legacy.items.map((row) => ({ ...row, historyType: "machine" })),
      ...bags.items.map((row) => ({ ...row, historyType: "bag" }))]
      .sort((a, b) => new Date(b.submitted_at || b.ended_at || b.created_at || b.started_at) - new Date(a.submitted_at || a.ended_at || a.created_at || a.started_at))
      .slice(0, 100);
    content = `<div class="card-title"><h2>Bottle deposits</h2><a class="link" href="#/transactions">View all transactions ${icon("arrow")}</a></div>${table(["Activity", "Date", "Drop-off", "Contents", "Reward", "Status", ""], items.map((row) => row.historyType === "bag"
      ? `<tr><td><strong>Bottle bag drop-off</strong><small>#${short(row.id)}</small></td><td>${e(date(row.submitted_at || row.created_at))}</td><td>${number(row.scanned_bag_count ?? row.expected_bag_count)} bags</td><td>${row.accepted_content_count == null ? "Awaiting processing" : `${number(row.accepted_content_count)} accepted · ${number(row.rejected_content_count)} rejected`}</td><td>${money(row.reward_amount_cents)}</td><td>${badge(row.status)}</td><td><button class="link" data-action="bag-drop-detail" data-id="${row.id}">View ${icon("arrow")}</button></td></tr>`
      : depositRows([row])[0]))}`;
  } else {
    const response = await request("/bag-drops" + query());
    items = response.items;
    content = items.length
      ? table(["Activity", "Date", "Bags", "Contents", "Reward", "Status", ""], items.map((s) => `<tr><td><strong>Bottle bag drop-off</strong><small>#${short(s.id)}</small></td><td>${e(date(s.submitted_at || s.created_at))}</td><td>${number(s.scanned_bag_count ?? s.expected_bag_count)} bags</td><td>${s.accepted_content_count == null ? "Awaiting processing" : `${number(s.accepted_content_count)} accepted · ${number(s.rejected_content_count)} rejected`}</td><td>${money(s.reward_amount_cents)}</td><td>${badge(s.status)}</td><td><button class="link" data-action="bag-drop-detail" data-id="${s.id}">View ${icon("arrow")}</button></td></tr>`))
      : empty("No recent bag drops", "Your bag drop-offs will appear here when there is activity.");
  }
  return (
    `<div class="page-heading"><div><h1>${e(activeTab === "deposits" ? "Bottle deposits" : "Bag drop-offs")}</h1><p>${e(activeTab === "deposits" ? "Track your bottle deposits and rewards." : "Manage and review your bag drop-offs.")}</p></div><div class="heading-actions">${staff() && activeTab === "deposits" ? button("Start bag drop-off", "bag-drop-start") : ""}</div></div>` +
    (activeTab === "deposits" ? filterToolbar(["pending", "processing", "completed", "cancelled"]) : "") +
    `<div class="section-gap">${content}</div>` +
    (items.length === PAGE && items.length > 0 ? pager(items.length) : "")
  );
}
async function route(routing) {
  if (routing) history.pushState(null, "", `#/${routing}`);
  const [path, queryString] = location.hash.slice(1).split("?");
  const [base, action] = (path || "").split("/");
  current = base;
  app.className = base;
  if (base === "login" || base === "signup") document.body.classList.add("public");
  else document.body.classList.remove("public");
  document.querySelectorAll("main > *").forEach((x) => (x.style.display = "none"));
  const title = document.title.split(" | ")[0];
  document.title = `${title}${base === "" ? "" : " | "}${base === "404" ? "Page not found" : base === "login" ? "Log in" : base === "signup" ? "Create account" : base === "how-it-works" ? "How it works" : base === "support" ? "Support" : base.charAt(0).toUpperCase() + base.slice(1)}`;
  try {
    if (base === "" || base === "home") return landing();
    if (base === "logout") return request("/logout", { method: "POST" }).then(() => location.reload());
    if (base === "bag-drop-detail") {
      const s = await request(`/bag-drops/${action}`);
      dialog.innerHTML = `<div class="dialog-heading"><h2 id="dialog-title">Bottle bag drop-off details</h2><button class="close" data-action="close-dialog" aria-label="Close">×</button></div>${details(s)}<div class="form-actions"><button class="button secondary" data-action="close-dialog">Close</button></div>`;
      dialog.showModal();
      return;
    }
    if (base === "deposit-detail") {
      const s = await request(`/collection-sessions/${action}`);
      dialog.innerHTML = `<div class="dialog-heading"><h2 id="dialog-title">Bottle deposit details</h2><button class="close" data-action="close-dialog" aria-label="Close">×</button></div>${details(s)}<div class="form-actions"><button class="button secondary" data-action="close-dialog">Close</button></div>`;
      dialog.showModal();
      return;
    }
    if (base === "admin") {
      const s = await request(`/admin/overview`);
      return shell("Admin overview");
    }
    if (base === "admin/overview") {
      const s = await request(`/admin/overview`);
      return shell("Admin overview");
    }
    if (base === "admin/reviews") {
      const s = await request(`/admin/reviews`);
      dialog.innerHTML = `<div class="dialog-heading"><h2 id="dialog-title">Deposit reviews</h2><button class="close" data-action="close-dialog" aria-label="Close">×</button></div><div class="section-gap">${table(["Date", "Deposit", "Contents", "Status", ""], s.items.map((row) => `<tr><td>${e(date(row.created_at))}</td><td><strong>#${short(row.id)}</strong></td><td>${number(row.accepted_content_count)} accepted, ${number(row.rejected_content_count)} rejected</td><td>${badge(row.status)}</td><td><button class="link" data-action="deposit-detail" data-id="${row.id}">View ${icon("arrow")}</button></td></tr>`))}</div>`;
      dialog.showModal();
      return;
    }
    if (base === "admin/bag-drops") {
      const s = await request(`/admin/bag-drops`);
      return shell("Bag processing");
    }
    if (base === "admin/machines") {
      const s = await request(`/admin/machines`);
      return shell("Machines");
    }
    if (base === "admin/evacuations") {
      const s = await request(`/admin/evacuations`);
      return shell("Evacuations");
    }
    if (base === "admin/depots") {
      const s = await request(`/admin/depots`);
      return shell("Receiving depots");
    }
    if (base === "admin/support") {
      const s = await request(`/admin/support`);
      return shell("Support queue");
    }
    if (base === "admin/audit") {
      const s = await request(`/admin/audit`);
      return shell("Audit log");
    }
    if (base === "admin/settings") {
      const s = await request(`/admin/settings`);
      return shell("Staff & machines");
    }
    if (base === "login") {
      const s = await request("/me");
      if (s) location.hash = "#/overview";
      else document.querySelector("main > #login").style.display = "block";
    } else if (base === "signup") document.querySelector("main > #signup").style.display = "block";
    else if (base === "how-it-works") document.querySelector("main > #how-it-works").style.display = "block";
    else if (base === "support") document.querySelector("main > #support").style.display = "block";
    else if (base === "404") document.querySelector("main > #404").style.display = "block";
    else if (base === "overview") {
      const s = await request("/me");
      return shell("Overview");
    } else if (base === "transactions") {
      activeTab = "transactions";
      return shell("Transactions");
    } else if (base === "wallet") {
      activeTab = "wallet";
      return shell("Withdraw");
    } else if (base === "notifications") {
      activeTab = "notifications";
      return shell("Notifications");
    } else if (base === "account") {
      activeTab = "account";
      return shell("Account");
    } else if (base === "bag-drop-start") return bagDropPrompt();
    throw new Error("Page not found");
  } catch (error) {
    console.error(error);
    document.querySelector("main > #404").style.display = "block";
  }
}
window.addEventListener("popstate", route);
route();
