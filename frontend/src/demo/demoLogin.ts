/**
 * Demo-only login page chrome.
 *
 * The demo runs the real app, so the login page is the real LoginPage. To make
 * the demo self-explanatory we decorate that page with prefilled demo
 * credentials, a "Demo:" note and the AI/static-demo footer. The SSO button is
 * the real app's button (blue, with the shield icon) — this module does not
 * restyle or duplicate it.
 *
 * This module only runs inside the static demo bundle; the real app is untouched.
 */
const DEMO_EMAIL = "alex.morgan@northwind.example";
const DEMO_PASSWORD = "demo-demo-demo";

function setNativeValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) {
    input.value = value;
  } else {
    setter.call(input, value);
  }
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function decorateLogin() {
  const form = document.querySelector<HTMLFormElement>("#root form");
  if (!form) return;
  const email = form.querySelector<HTMLInputElement>('input[type="email"]');
  const password = form.querySelector<HTMLInputElement>('input[type="password"]');
  if (!email || !password) return;

  const card = form.closest<HTMLElement>(".card");
  if (!card) return;

  // Match the previous demo login card: 14 px radius and slightly tighter padding.
  card.style.borderRadius = "14px";
  card.style.padding = "22px";

  // Prefill the demo credentials without clobbering whatever the visitor typed.
  if (!form.dataset.demoPrefilled) {
    form.dataset.demoPrefilled = "1";
    if (!email.value) setNativeValue(email, DEMO_EMAIL);
    if (!password.value) setNativeValue(password, DEMO_PASSWORD);
  }

  // Demo note below the form, inside the card.
  if (!card.querySelector("[data-demo-note]")) {
    const note = document.createElement("div");
    note.dataset.demoNote = "1";
    note.style.cssText =
      "margin-top:14px;border:1px dashed #30363d;border-radius:9px;padding:9px 12px;" +
      "text-align:center;font-size:11px;line-height:1.55;color:#9198a1";
    note.innerHTML =
      '<b style="color:#e6edf3">Demo:</b> any credentials work. Nothing is sent, checked or stored.';
    form.insertAdjacentElement("afterend", note);
  }

  // Footer line below the branding tagline.
  const container = card.parentElement;
  if (container && !container.querySelector("[data-demo-footer]")) {
    const footer = document.createElement("p");
    footer.dataset.demoFooter = "1";
    footer.textContent = "Static demo · fictional data · AI-generated";
    footer.style.cssText =
      "margin-top:6px;text-align:center;font-size:11.5px;color:rgba(255,255,255,.45)";
    container.appendChild(footer);
  }
}

export function installDemoLogin() {
  const run = () => window.requestAnimationFrame(decorateLogin);
  const observer = new MutationObserver(run);
  observer.observe(document.body, { childList: true, subtree: true });
  window.setInterval(decorateLogin, 600);
  run();
}
