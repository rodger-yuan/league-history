// Shared by the Trophy Room and the analytics page.
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}

// ---------- Password ----------
// Pages marked <html data-gate> ask for the league password once per device.
// This keeps casual visitors out; it is not encryption, and the data behind
// the page is still public to anyone who goes looking for it.
const GATE_HASH = "300ad68b35309930242378a88e92f2237db8cf67218fd71e1123b5f33a93c04f";
const GATE_KEY = "trophy-room-pass";
async function passHash(text) {
  const bytes = new TextEncoder().encode(`trophy-room:${text.trim().toLowerCase()}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function remembered() {
  try {
    return localStorage.getItem(GATE_KEY) === GATE_HASH;
  } catch {
    return false;
  }
}
function askPassword() {
  return new Promise((done) => {
    const input = h("input", {
      type: "password",
      id: "gate-pass",
      autocomplete: "current-password",
      autocapitalize: "none",
      spellcheck: "false",
      required: true,
      "aria-describedby": "gate-msg",
    });
    const msg = h("p", { class: "gate-msg", id: "gate-msg", role: "alert" });
    const form = h(
      "form",
      { class: "gate-card" },
      h("p", { class: "gate-icon", "aria-hidden": "true" }, "🔒"),
      h("h2", {}, "Members only"),
      h("label", { for: "gate-pass" }, "Enter the league password"),
      input,
      msg,
      h("button", { type: "submit" }, "Enter the Trophy Room"),
    );
    const gate = h("div", { class: "gate" }, form);
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      if ((await passHash(input.value)) !== GATE_HASH) {
        msg.textContent = "That's not it. Try again.";
        form.classList.remove("shake");
        void form.offsetWidth;
        form.classList.add("shake");
        input.select();
        return;
      }
      try {
        localStorage.setItem(GATE_KEY, GATE_HASH);
      } catch {}
      gate.remove();
      document.documentElement.classList.remove("is-locked");
      done();
    });
    document.documentElement.classList.add("is-locked");
    document.body.append(gate);
    input.focus();
  });
}


// Resolves once the page may be shown.
export async function unlock() {
  if (document.documentElement.hasAttribute("data-gate") && !remembered()) await askPassword();
}
