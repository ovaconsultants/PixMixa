let getToken, denied;
export function configureApi(provider, onDenied) {
  getToken = provider;
  denied = onDenied;
}
export async function apiFetch(url, options = {}) {
  if (!getToken) return fetch(url, options);
  const token = await getToken();
  if (!token) throw Error("Sign in again.");
  const response = await fetch(url, {
    ...options,
    headers: { ...options.headers, Authorization: "Bearer " + token },
  });
  if (response.status === 401) denied();
  return response;
}
const environment = import.meta.env || {};
const origin =
  environment.VITE_API_BASE_URL ||
  (environment.DEV
    ? "http://localhost:8000"
    : "https://pixmixa-api.vercel.app");

export function apiUrl(path) {
  return `${origin.replace(/\/+$/, "")}/api/${path.replace(/^\/+/, "")}`;
}
