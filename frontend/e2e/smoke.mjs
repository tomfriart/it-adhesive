/**
 * Browser smoke test: login → create document → edit with TipTap → save → delete.
 *
 * Requires the stack running (http://localhost:8080 by default) and a break-glass
 * admin. Run:
 *   BASE_URL=http://localhost:8080 ADMIN_EMAIL=... ADMIN_PASSWORD=... npm run test:e2e
 *
 * Uses an existing organization (the first one) and cleans up the document.
 */
import { chromium } from "playwright";

const base = process.env.BASE_URL || "http://localhost:8080";
const email = process.env.ADMIN_EMAIL || process.env.ITADHESIVE_ADMIN_EMAIL;
const password = process.env.ADMIN_PASSWORD || process.env.ITADHESIVE_ADMIN_PASSWORD;

if (!email || !password) {
  console.error("Set ADMIN_EMAIL and ADMIN_PASSWORD (or ITADHESIVE_ADMIN_*) to run the smoke test.");
  process.exit(1);
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));

try {
  await page.goto(`${base}/login/local`, { waitUntil: "domcontentloaded" });
  await page.fill('input[type="email"]', email);
  await page.fill('input[type="password"]', password);
  await page.click('button:has-text("Sign in")');
  await page.waitForURL((url) => !url.pathname.startsWith("/login") && !url.pathname.startsWith("/mfa"), {
    timeout: 20_000,
  });

  const context = await page.evaluate(async () => {
    const orgs = await (await fetch("/api/organizations/")).json();
    return orgs[0] ? { orgId: orgs[0].id } : { error: "No organization exists" };
  });
  if (context.error) throw new Error(context.error);

  const created = await page.evaluate(
    async ({ orgId }) => {
      await fetch("/api/auth/csrf", { credentials: "include" });
      const token = decodeURIComponent((document.cookie.match(/csrftoken=([^;]+)/) || [])[1] || "");
      const res = await fetch("/api/documents/", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", "X-CSRFToken": token },
        body: JSON.stringify({
          organization: orgId,
          title: "E2E smoke document",
          body: "<p>Hello</p>",
          visibility: "internal",
        }),
      });
      return { status: res.status, body: await res.json() };
    },
    { orgId: context.orgId }
  );
  if (created.status >= 300) throw new Error(`Could not create document: ${JSON.stringify(created.body)}`);
  const docId = created.body.id;

  try {
    await page.goto(`${base}/organizations/${context.orgId}/documents/${docId}`, { waitUntil: "networkidle" });
    await page.click('button:has-text("Edit")');
    const editor = page.locator(".ProseMirror");
    await editor.waitFor({ state: "visible", timeout: 20_000 });
    await editor.click();
    await page.keyboard.press("End");
    const marker = `E2E marker ${Date.now()}`;
    await page.keyboard.type(marker);
    await page.click('button:has-text("Save")');
    await page.waitForTimeout(1_200);

    const saved = await page.evaluate(async (id) => {
      const res = await fetch(`/api/documents/${id}/`);
      return res.json();
    }, docId);
    if (!(saved.body || "").includes(marker)) throw new Error("Editor content was not saved");
    console.log("Editor save verified.");
  } finally {
    // Clean up the generated document (and its attachments/versions).
    await page.evaluate(
      async ({ id, orgId }) => {
        await fetch("/api/auth/csrf", { credentials: "include" });
        const token = decodeURIComponent((document.cookie.match(/csrftoken=([^;]+)/) || [])[1] || "");
        await fetch(`/api/documents/${id}/?organization=${orgId}`, {
          method: "DELETE",
          credentials: "include",
          headers: { "X-CSRFToken": token },
        });
      },
      { id: docId, orgId: context.orgId }
    );
  }

  if (errors.length) throw new Error(errors.join("\n"));
  console.log("E2E smoke passed.");
} finally {
  await browser.close();
}
