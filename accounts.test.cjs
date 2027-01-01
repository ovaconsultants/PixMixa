// Standalone UI test. All Auth and API requests are intercepted in this browser.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const path = require("node:path");
async function test() {
  process.chdir(path.join(__dirname, "frontend"));
  process.env.VITE_PIX_ALLOW_GUEST = "true";
  process.env.VITE_SUPABASE_URL = "https://example.supabase.co";
  process.env.VITE_SUPABASE_ANON_KEY = "fixture";
  process.env.VITE_API_BASE_URL = "https://api.example.org";
  const { createServer } =
    await import("./frontend/node_modules/vite/dist/node/index.js");
  const server = await createServer({
    server: { host: "127.0.0.1", port: 5219 },
  });
  await server.listen();
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "chrome",
  });
  try {
    const p = await browser.newPage({ viewport: { width: 380, height: 800 } });
    p.setDefaultTimeout(12000);
    const failures = [];
    p.on("pageerror", (e) => failures.push(e.message));
    const origin = server.resolvedUrls.local[0];
    const user = {
      id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      email: "test@example.org",
      permissions: ["users", "dashboard"],
      roles: ["ADMIN"],
      expires: new Date(Date.now() + 3600000).toISOString(),
      created_at: new Date().toISOString(),
      last_login: new Date().toISOString(),
    };
    const encode = (data) =>
      Buffer.from(JSON.stringify(data)).toString("base64url");
    const tokens = {
      access_token:
        encode({ alg: "HS256" }) +
        "." +
        encode({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600 }) +
        ".YWJj",
      refresh_token: "fixture",
      expires_in: 3600,
      user,
      token_type: "bearer",
    };
    const events = [];
    await p.route("https://example.supabase.co/**", (r) => {
      const url = r.request().url();
      events.push(new URL(url).pathname);
      return r.fulfill({ json: url.includes("/verify") ? tokens : user });
    });
    await p.route("https://api.example.org/**", (r) => {
      const req = r.request(),
        endpoint = new URL(req.url()).pathname.split("account/")[1];
      events.push(endpoint);
      if (endpoint !== "login" && !req.headers().authorization)
        failures.push(endpoint + " missing bearer");
      return r.fulfill({
        json:
          endpoint === "login"
            ? tokens
            : endpoint === "me"
              ? user
              : endpoint === "admin/users"
                ? [user]
                : [],
      });
    });
    await p.goto(origin + "profile");
    await p.waitForURL("**/login");
    await p.getByText("Continue as guest").click();
    await p.locator(".choices").waitFor();
    await p.locator(".guestLinks a[href='/login']").click();
    await p.getByText("Continue as guest").click();
    await p.goto(origin + "video-editor");
    await p.locator("input[type=file]").first().waitFor({state: "attached"});
    await p.locator(".guestLinks a[href='/signup']").click();
    const fill = (key, value) => p.locator("[name=" + key + "]").fill(value);
    const submit = () => p.locator("form .primary").first().click();
    await fill("first_name", "Test");
    await fill("last_name", "Member");
    await fill("email", user.email);
    await fill("password", "Test1234!xyz");
    await fill("confirm", "different");
    await submit();
    await p.getByText("Passwords do not match.").waitFor();
    await fill("confirm", "Test1234!xyz");
    await submit();
    await p.getByText(/Check your inbox/).waitFor();
    await submit();
    await p.getByText(/Check your inbox/).waitFor();
    await p.goto(origin + "forgot");
    await fill("email", user.email);
    await submit();
    await p.getByText(/check your email/i).waitFor();
    await p.goto(origin + "reset#token_hash=fixture");
    await fill("password", "Test1234!xyz");
    await fill("confirm", "Test1234!xyz");
    await submit();
    await p.waitForURL("**/login");
    await fill("email", user.email);
    await fill("password", "Test1234!xyz");
    await submit();
    await p.locator(".choices").waitFor();
    await p.reload();
    await p.locator(".choices").waitFor();
    for (const [route, selector] of [
      ["profile", "input[name=first_name]"],
      ["contact", "textarea"],
      ["admin?section=users", "table"],
      ["photo-editor", "input[type=file]"],
      ["video-editor", "input[type=file]"],
    ]) {
      await p.goto(origin + route);
      await p.locator(selector).first().waitFor({ state: "attached" });
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        route + " overflow",
      );
    }
    user.permissions = [];
    await p.goto(origin + "admin");
    await p.locator(".choices").waitFor();
    await p.locator(".userMenu summary").click();
    await p.getByText("Log out", { exact: true }).click();
    await p.waitForURL("**/login");
    assert.ok(events.includes("/auth/v1/verify") && events.includes("logout"));
    assert.deepEqual(failures, []);
    console.log("Account browser smoke passed");
  } finally {
    await browser.close();
    await server.close();
  }
}
test().catch((error) => {
  console.error(error);
  process.exit(1);
});
