const durations = {
  error: 5000,
  warning: 4000,
  info: 4000,
  success: 3000,
};

let entries = [];
let nextId = 0;
const subscribers = new Set();
const recent = new Map();
const removals = new Map();

function publish() {
  for (const subscriber of subscribers) subscriber();
}

function enqueue(type, message) {
  const text = String(message ?? "").trim();
  if (!text) return;

  const now = Date.now();
  const duplicate = entries.find(
    (entry) => !entry.leaving && entry.type === type && entry.message === text,
  );
  if (duplicate) return duplicate.id;

  const key = type + "\0" + text;
  if (now - (recent.get(key) || 0) < 5000) return;
  recent.set(key, now);
  if (recent.size > 50) recent.delete(recent.keys().next().value);

  const id = ++nextId;
  entries = [
    { id, type, message: text, duration: durations[type], leaving: false },
    ...entries.filter((entry) => !entry.leaving),
  ].slice(0, 5);
  publish();
  return id;
}

export const toast = Object.freeze({
  error: (message) => enqueue("error", message),
  warning: (message) => enqueue("warning", message),
  info: (message) => enqueue("info", message),
  success: (message) => enqueue("success", message),
});

export function friendlyError(error, fallback) {
  const message =
    typeof error === "string" ? error.trim() : error?.message?.trim();
  if (
    !message ||
    message.length > 220 ||
    /failed to fetch|networkerror|stack trace|traceback|node_modules|file:\/\/|https?:\/\/|\b[A-Z]:\\|\/(?:home|users|app|var|usr|tmp)\//i.test(
      message,
    ) ||
    /\b(?:localhost|127\.0\.0\.1)(?::\d+)?\b|(?:^|\b)(?:typeerror|referenceerror|syntaxerror|rangeerror|securityerror|invalidstateerror|timeouterror|aborterror)\b|\bat\s+[\w.$]+\s*\(|cannot read propert|is not a function|undefined is not\b|\b(?:internal server error|http\s*5\d\d|status code \d{3}|api key|access[_ -]?key|bearer|authorization|password|secret|token|cookie|sql|database credentials)\b|err_[a-z_]+/i.test(
      message,
    )
  )
    return fallback;
  return message;
}

export function subscribeToasts(subscriber) {
  subscribers.add(subscriber);
  return () => subscribers.delete(subscriber);
}

export function getToasts() {
  return entries;
}

export function dismissToast(id) {
  const entry = entries.find((item) => item.id === id);
  if (!entry || entry.leaving) return;
  entries = entries.map((item) =>
    item.id === id ? { ...item, leaving: true } : item,
  );
  publish();
  removals.set(
    id,
    setTimeout(() => {
      entries = entries.filter((item) => item.id !== id);
      removals.delete(id);
      publish();
    }, 220),
  );
}
