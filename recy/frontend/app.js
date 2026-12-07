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
function authPage(type) {
  const signup = type === "signup";
  app.innerHTML = publicHeader() +
    `<main class="auth-layout"><section class="card"><div data-error></div><h1>${signup ? "Create your Recy account" : "Welcome back"}</h1><p class="intro">${signup ? "Join Recy and start tracking bag drop-off rewards." : "Sign in to manage your bag drop-offs and wallet."}</p><form id="auth-form" data-type="${type}">${signup ? `<div class="field-row">${field("first_name", "First name", "text", 'required maxlength="100" autocomplete="given-name"')}${field("last_name", "Last name", "text", 'required maxlength="100" autocomplete="family-name"')}</div>${field("phone", "Phone number", "tel", 'required placeholder="+16045550123" autocomplete="tel"')}` : ""}${field(signup ? "email" : "identifier", signup ? "Email address" : "Email or phone", "text", `required maxlength="254" autocomplete="${signup ? "email" : "username"}"`)}${field("password", "Password", "password", 'required minlength="8" maxlength="1024" autocomplete="' + (signup ? "new-password" : "current-password") + '"')}<button class="button" type="submit">${signup ? "Create account" : "Log in"}</button></form><p class="auth-switch">${signup ? 'Already have an account? <a href="#/login">Log in</a>' : 'New to Recy? <a href="#/signup">Create account</a>'}</p></section></main>` + publicFooter();
  const form = document.querySelector("#auth-form");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    form.closest(".card").querySelector("[data-error]").innerHTML = "";
    try {
      const values = formData(form);
      if (signup) {
        await request("/auth/signup", { method: "POST", body: values, key: crypto.randomUUID() });
        form.closest(".card").innerHTML = `<h1>Check your email</h1><p class="intro">Your account was created. Confirm the verification email, then sign in.</p><div class="form-actions"><a class="button" href="#/login">Continue to login</a></div>`;
      } else {
        await request("/auth/login", { method: "POST", body: values, key: crypto.randomUUID() });
        location.hash = "#/overview";
      }
    } catch (error) {
      errorMessage(error, form.closest(".card"));
    } finally {
      if (submit) submit.disabled = false;
    }
  });
}
async function route(hash) {
  const [base] = (hash || location.hash).slice(2).split("/");
  document.body.classList.remove("logged-in", "logged-out");
  if (base === "login") {
    try {
      await request("/me");
      location.hash = "#/overview";
    } catch (error) {
      if (error.status === 401) authPage("login");
      else throw error;
    }
  } else if (base === "signup") authPage("signup");
  else {
    app.innerHTML = `<div class="splash">${bottle()}<h1>Welcome to Recy</h1><p>Sign in to continue</p><div class="splash-actions"><a class="button" href="#/login">Log in</a><a class="button secondary" href="#/signup">Create account</a></div></div>`;
  }
}
route();
