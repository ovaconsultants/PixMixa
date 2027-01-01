const environment = import.meta.env || {};
const origin =
  environment.VITE_API_BASE_URL ||
  (environment.DEV
    ? "http://localhost:8000"
    : "https://pixmixa-api.vercel.app");

export function apiUrl(path) {
  return `${origin.replace(/\/+$/, "")}/api/${path.replace(/^\/+/, "")}`;
}
