import React, { useState, useEffect, lazy, Suspense } from "react";
import { CircleUserRound, Clapperboard } from "lucide-react";
import {
  guest,
  allowGuest,
  enterGuest,
  leaving,
  auth,
  account,
  refresh,
  logout,
  track,
  fault,
  page,
} from "./account";
import "./accounts.css";
const Admin = lazy(() => import("./Admin"));
export const sections = {
  dashboard: "Admin Dashboard",
  users: "User Management",
  roles: "Roles and Permissions",
  reports: "Activity Reports",
  prompts: "AI Prompt Analytics",
  errors: "Error Logs",
  messages: "Contact Messages",
};
const titles = {
  login: "Log in",
  signup: "Create account",
  forgot: "Forgot password",
  reset: "Reset password",
};
const redirect = location.origin;
const recovery = new URLSearchParams(location.hash.slice(1)).get("token_hash");
if (page === "reset" && recovery) history.replaceState(null, "", "/reset");
function checked(result) {
  if (result.error) {
    fault("AUTH", "auth");
    throw Error(
      result.error.status === 429
        ? "Too many requests. Please wait and try again."
        : "Could not verify this request. Check your details or request a new email link.",
    );
  }
  return result.data;
}
export function Form({ onSave, children, label, success = "" }) {
  const [busy, setBusy] = useState(false),
    [note, setNote] = useState("");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const form = e.currentTarget;
        setBusy(true);
        setNote("");
        try {
          const result = await onSave(
            Object.fromEntries(new FormData(form)),
            form,
          );
          setNote(typeof result === "string" ? result : success);
        } catch (err) {
          setNote(
            err instanceof TypeError
              ? "Connection failed. Please try again."
              : err.message,
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      {children}
      <button className="primary" disabled={busy}>
        {busy ? "Working…" : label}
      </button>
      {note && <p role="status">{note}</p>}
    </form>
  );
}
export function Field({
  label,
  name,
  type = "text",
  required = true,
  ...props
}) {
  return (
    <label>
      {label}
      <input name={name} type={type} required={required} {...props} />
    </label>
  );
}
const phone = (
  <Field
    label="Phone (optional)"
    name="phone"
    type="tel"
    required={false}
    maxLength={24}
  />
);
function Password() {
  return (
    <>
      <Field
        label="New password"
        name="password"
        type="password"
        minLength={12}
        maxLength={128}
        autoComplete="new-password"
      />
      <small>
        Use at least 12 characters with uppercase, lowercase, a number and a
        symbol.
      </small>
      <Field
        label="Confirm password"
        name="confirm"
        type="password"
        autoComplete="new-password"
      />
    </>
  );
}
function validate({ password, confirm }) {
  if (password !== confirm) throw Error("Passwords do not match.");
  if (
    !/[A-Z]/.test(password) ||
    !/[a-z]/.test(password) ||
    !/[0-9]/.test(password) ||
    !/[^\w\s]/.test(password) ||
    password.length < 12
  )
    throw Error("Use all four character types and at least 12 characters.");
}
async function submit(data) {
  const { email, password } = data;
  if (page === "login") {
    const session = await account("login", { email, password });
    checked(await auth.setSession(session));
    location.replace("/");
  } else if (page === "forgot") {
    checked(
      await auth.resetPasswordForEmail(email, {
        redirectTo: redirect + "/reset",
      }),
    );
    return "If your account exists, check your email for a reset link.";
  } else {
    validate(data);
    if (page === "signup") {
      if (data.phone && !/^\+?[0-9 ()-]{7,24}$/.test(data.phone))
        throw Error("Check your phone number.");
      const result = checked(
        await auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: redirect + "/login",
            data: {
              first_name: data.first_name.trim(),
              last_name: data.last_name.trim(),
              phone: data.phone,
            },
          },
        }),
      );
      if (result.session) location.replace("/");
      return "Check your inbox to confirm your email. If you already have an account, log in or reset your password.";
    }
    if (!recovery) throw Error("Request a fresh password reset email.");
    checked(await auth.verifyOtp({ token_hash: recovery, type: "recovery" }));
    checked(await auth.updateUser({ password }));
    await refresh();
    await account("event", { kind: "PASSWORD_CHANGE", module: "auth" });
    await logout();
  }
}
function Public() {
  return (
    <main className="account publicAccount">
      <section>
        <b>
          <span className="logo">
            <Clapperboard />
          </span>
          PixMixa
        </b>
        <h1>{titles[page]}</h1>
        <Form
          label={page === "forgot" ? "Send reset link" : titles[page]}
          onSave={submit}
        >
          {page !== "reset" && (
            <Field
              name="email"
              label="Email"
              type="email"
              autoComplete="email"
              maxLength={254}
            />
          )}
          {page === "login" && (
            <Field
              name="password"
              label="Password"
              type="password"
              autoComplete="current-password"
            />
          )}
          {page === "signup" && (
            <>
              <Field label="First name" name="first_name" maxLength={70} autoComplete="given-name" pattern=".*\S.*" />
              <Field label="Last name" name="last_name" maxLength={70} autoComplete="family-name" pattern=".*\S.*" />
              {phone}
            </>
          )}
          {["signup", "reset"].includes(page) && <Password />}
          {page === "signup" && (
            <small>
              We record sign-ins, feature use and errors. Prompt text for AI
              improvement is optional and off by default. Manage this in My
              Profile. Keep secrets out of prompts.
            </small>
          )}
        </Form>
        <div className="links">
          {["login", "signup", "forgot"]
            .filter((key) => key !== page)
            .map((key) => (
              <a key={key} href={"/" + key}>
                {key === "signup" ? "Sign up" : titles[key]}
              </a>
            ))}
        </div>
        {allowGuest && (
          <div className="guestEntry">
            <a href="/">Continue as guest</a>
            <small>Try the editors. Guest projects stay in this browser, separate from your account.</small>
          </div>
        )}
      </section>
    </main>
  );
}
export function Gate({ children }) {
  const [user, set] = useState(null),
    [browsing, browse] = useState(false),
    [problem, warn] = useState("");
  useEffect(() => {
    if (!auth || page === "reset") return;
    let live = true,
      timer,
      checking = false;
    async function check() {
      if (checking) return;
      checking = true;
      try {
        const session = (await auth.getSession()).data.session;
        if (!live) return;
        if (!session) {
          if (allowGuest && ["dashboard", "photo", "video", "passport"].includes(page)) {
            enterGuest();
            browse(true);
          } else if (!titles[page]) location.replace("/login");
          return;
        }
        if (guest) {
          location.reload();
          return;
        }
        const profile = await refresh();
        if (!live) return;
        if (titles[page]) {
          location.replace("/");
          return;
        }
        if (
          page === "admin" &&
          !Object.keys(sections).some((k) => profile.permissions.includes(k))
        ) {
          location.replace("/");
          return;
        }
        clearTimeout(timer);
        timer = setTimeout(
          () => logout(false),
          Math.max(0, Date.parse(profile.expires) - Date.now()),
        );
        set((previous) => {
          if (
            previous &&
            previous.permissions.join() !== profile.permissions.join()
          )
            location.reload();
          return previous || profile;
        });
        warn("");
      } catch (e) {
        if (live) {
          if (e.message.startsWith("Sign in again")) await logout(false);
          else
            warn(
              "Could not verify your session. Check your connection and reload.",
            );
        }
      } finally {
        checking = false;
      }
    }
    check();
    const interval = setInterval(() => {
      if (!document.hidden) check();
    }, 60000);
    document.addEventListener("visibilitychange", check);
    const { data } = auth.onAuthStateChange((event, session) => {
      if (guest && session) location.reload();
      if (!leaving && event === "SIGNED_OUT" && !titles[page])
        location.replace("/login");
    });
    return () => {
      live = false;
      clearInterval(interval);
      clearTimeout(timer);
      data.subscription.unsubscribe();
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  useEffect(() => {
    if (user) track("PAGE_VIEW");
  }, [user]);
  if (browsing) return children(null);
  if (guest && !auth) {
    if (titles[page] || ["profile", "contact", "admin"].includes(page)) {
      return (
        <main className="account">
          Accounts are optional while setup is in progress.{" "}
          <a href="/">Continue to PixMixa</a>
        </main>
      );
    }
    return children(null);
  }
  if (!auth)
    return (
      <main className="account">
        Sign-in is unavailable. Configure Supabase to open PixMixa.
      </main>
    );
  if (titles[page]) return <Public />;
  if (!user)
    return (
      <main className="account" role="status">
        {problem || "Checking your session…"}
      </main>
    );
  return (
    <>
      {problem && <div role="alert">{problem}</div>}
      <div
        hidden={!!problem}
        inert={!!problem}
        style={problem ? undefined : { display: "contents" }}
      >
        {children(user)}
      </div>
    </>
  );
}
export function Menu({ user }) {
  return (
    <details className="userMenu">
      <summary aria-label="Account and workspace">
        <CircleUserRound />
      </summary>
      <div>
        <div className="accountIdentity">
          <strong>{[user.first_name, user.last_name].filter(Boolean).join(" ") || "My account"}</strong>
          <small>{user.email}</small>
        </div>
        {Object.entries({
          "/": "Dashboard",
          "/photo-editor": "Image Editor",
          "/video-editor": "Video Editor",
          "/photo-editor#assistant": "AI Assistant",
          "/profile": "My Profile",
          "/contact": "Contact Us",
        }).map(([url, label]) => (
          <a href={url} key={url}>
            {label}
          </a>
        ))}
        {Object.entries(sections)
          .filter(([key]) => user.permissions.includes(key))
          .map(([key, label]) => (
            <a href={"/admin?section=" + key} key={key}>
              {label}
            </a>
          ))}
        <button onClick={() => logout()}>Log out</button>
      </div>
    </details>
  );
}
function Profile({ user }) {
  const [image, setImage] = useState(null),
    [consent, setConsent] = useState(!!user.consent_at);
  useEffect(() => {
    let url;
    if (user.avatar)
      account("avatar")
        .then((blob) => setImage((url = URL.createObjectURL(blob))))
        .catch(() => fault("UPLOAD"));
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, []);
  return (
    <>
      <h1>My Profile</h1>
      <div className="accountGrid">
        <section>
          <h2>{user.email}</h2>
          <p>
            {user.status} · Joined{" "}
            {new Date(user.created_at).toLocaleDateString()}
          </p>
          <p>Roles: {user.roles?.join(", ") || "User"}</p>
          <p>Session expires {new Date(user.expires).toLocaleString()}</p>
          <p>
            Last login{" "}
            {user.last_login
              ? new Date(user.last_login).toLocaleString()
              : "No password login yet"}
          </p>
          {image && <img src={image} width="90" height="90" alt="Profile" />}
          <Form
            label="Update photo"
            onSave={async ({ file }) => {
              if (file.size > 2097152)
                throw Error("Choose an image up to 2 MB.");
              const body = new FormData();
              body.append("file", file);
              await account("avatar", body);
              location.reload();
            }}
          >
            <Field
              name="file"
              label="Profile photo · up to 2 MB"
              type="file"
              accept="image/png,image/jpeg,image/webp"
            />
          </Form>
          <Form
            label="Save profile"
            success="Profile saved."
            onSave={(data) => account("profile", { ...data, consent })}
          >
            {["first_name", "last_name", "phone"].map((key) => (
              <Field
                key={key}
                name={key}
                label={
                  {
                    first_name: "First name",
                    last_name: "Last name",
                    phone: "Phone (optional)",
                  }[key]
                }
                required={false}
                maxLength={key === "phone" ? 24 : 70}
                defaultValue={user[key] || ""}
              />
            ))}
            <h3>Prompt privacy</h3>
            <small>
              We count requests and record categories, performance and outcomes.
              Prompts may be sent to the configured AI service to process edits.
              Never enter sensitive information. With your permission,
              authorized admins can review text for future AI improvement for up
              to {user.prompt_days} days plus the cleanup interval. This setting
              covers server history. Saved projects may include chat on this
              device.
            </small>
            <label className="opt">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              Allow prompt text retention for AI improvement
            </label>
            <small>
              Saving with this off removes previously retained text.
            </small>
          </Form>
          <Form
            label="Delete prompt history and opt out"
            success="Server history deleted."
            onSave={async () => {
              if (!confirm("Delete your server prompt history?"))
                return "Cancelled.";
              await account("forget", {});
              setConsent(false);
            }}
          />
        </section>
        <section>
          <h2>Security</h2>
          <Form
            label="Change password"
            success="Password changed."
            onSave={async (data, form) => {
              validate(data);
              checked(
                await auth.updateUser({
                  password: data.password,
                  current_password: data.current,
                }),
              );
              track("PASSWORD_CHANGE");
              form.reset();
            }}
          >
            <Field
              name="current"
              label="Current password"
              type="password"
              autoComplete="current-password"
            />
            <Password />
          </Form>
          <button onClick={() => logout()}>Log out</button>
        </section>
      </div>
    </>
  );
}
function Contact({ user }) {
  const [rows, set] = useState([]);
  useEffect(() => {
    account("contact")
      .then(set)
      .catch(() => fault("NETWORK"));
  }, []);
  return (
    <>
      <h1>Contact Us</h1>
      <div className="accountGrid">
        <section>
          <Form
            label="Send message"
            success="Message received. Thank you!"
            onSave={async (data, form) => {
              await account("contact", data);
              form.reset();
              set(await account("contact"));
            }}
          >
            <Field
              label="Name"
              name="name"
              maxLength={140}
              defaultValue={[user.first_name, user.last_name].join(" ").trim()}
            />
            <Field
              label="Email"
              name="email"
              type="email"
              defaultValue={user.email}
              disabled
            />
            {React.cloneElement(phone, { defaultValue: user.phone || "" })}
            <Field label="Subject" name="subject" maxLength={150} />
            <label>
              Message
              <textarea required name="message" rows={6} maxLength={5000} />
            </label>
          </Form>
        </section>
        <section>
          <h2>Your messages</h2>
          {rows.length ? (
            rows.map((row, i) => (
              <details key={i}>
                <summary>
                  {row.subject} · {row.status}
                </summary>
                <p>{row.message}</p>
              </details>
            ))
          ) : (
            <p>No messages yet.</p>
          )}
        </section>
      </div>
    </>
  );
}
export function AccountPage({ user }) {
  return (
    <main className="account">
      {page === "contact" ? (
        <Contact user={user} />
      ) : page === "profile" ? (
        <Profile user={user} />
      ) : (
        <Suspense fallback="Loading reports…">
          <Admin user={user} />
        </Suspense>
      )}
    </main>
  );
}
