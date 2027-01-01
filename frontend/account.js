import { createClient } from "@supabase/supabase-js";
import { apiUrl, configureApi } from "./api.mjs";
const { VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: key } = import.meta.env;
export const allowGuest = import.meta.env.VITE_PIX_ALLOW_GUEST === "true";
export let guest =
  import.meta.env.VITE_PIX_GUEST_MODE === "true" ||
  (!url && !key && import.meta.env.VITE_PIX_GUEST_MODE !== "false");
export const auth =
  !guest && url && key
    ? createClient(url, key, { auth: { flowType: "pkce" } }).auth
    : null;
export let member = null;
export const page =
  location.pathname.split("/")[1].split("-")[0] || "dashboard";
const moduleName = [
  "photo",
  "passport",
  "video",
  "dashboard",
  "profile",
  "contact",
  "admin",
].includes(page)
  ? page
  : "auth";

async function token() {
  const session = (await auth?.getSession())?.data.session;
  if (member && session?.user.id !== member.id) {
    location.replace("/login");
    throw Error("Sign in again.");
  }
  return session?.access_token;
}
if (!guest) configureApi(token, () => location.replace("/login"));
export function enterGuest() {
  guest = true;
  configureApi(undefined, undefined);
}
export async function account(path, data) {
  const access = await token();
  const headers = access ? { Authorization: "Bearer " + access } : {};
  const upload = data instanceof FormData;
  if (data && !upload) headers["Content-Type"] = "application/json";
  const response = await fetch(apiUrl("account/" + path), {
    headers,
    method: data ? "POST" : "GET",
    body: upload ? data : JSON.stringify(data),
    keepalive: !upload && ["event", "outcome", "fault"].includes(path),
  });
  if (!response.ok) {
    if (response.status === 401 && member) await logout(false);
    const detail = (await response.json().catch(() => ({}))).detail;
    throw Error(
      typeof detail === "string" ? detail : "Request failed. Please try again.",
    );
  }
  return path === "avatar" && !data ? response.blob() : response.json();
}
export async function refresh() {
  member = await account("me");
  return member;
}
export let leaving = false;
export async function logout(record = true) {
  if (leaving) return;
  leaving = true;
  if (record) await account("logout", {}).catch(() => {});
  member = null;
  await auth.signOut({ scope: "local" }).catch(() => {});
  location.replace("/login");
}
export function track(kind) {
  if (member) account("event", { module: moduleName, kind }).catch(() => {});
}
export function fault(code, module = moduleName) {
  if (auth) account("fault", { module, code }).catch(() => {});
}
window.addEventListener("error", () => fault("EXCEPTION"));
window.addEventListener("unhandledrejection", () => fault("REJECTION"));
export function beginPrompt(text) {
  if (guest) return { finish() {} };
  const start = performance.now();
  const category = /background|backdrop|sky/i.test(text)
    ? /remove|erase/i.test(text)
      ? "background removal"
      : "background replacement"
    : /erase|remove/i.test(text)
      ? "object removal"
      : /color|brightness/i.test(text)
        ? "color"
        : /enhance|sharpen/i.test(text)
          ? "enhancement"
          : "general";
  const pending = account("prompt", {
    category,
    text:
      member?.consent_at && !text.startsWith("Attached ")
        ? text.slice(0, 4000)
        : "",
  }).catch(() => null);
  return {
    pending,
    model: "assistant",
    status: "SUCCESS",
    finish() {
      const ms = Math.round(performance.now() - start);
      pending
        .then(
          (row) =>
            row &&
            account("outcome", {
              id: row.id,
              status: this.status,
              model: this.model,
              ms,
            }),
        )
        .catch(() => {});
    },
  };
}
