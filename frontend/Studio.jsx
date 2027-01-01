import { auth } from "./account";
import { Library, load } from "./Projects";
import React, { lazy, Suspense, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Clapperboard,
  Image,
  Film,
  ContactRound,
  Sun,
  Moon,
  ArrowUpRight,
} from "lucide-react";
import "./style.css";
import "./studio.css";
import { ToastProvider } from "./ToastProvider.jsx";
import { friendlyError, toast } from "./toast";
const Video = lazy(() => import("./src"));
const Photo = lazy(() => import("./Photo"));
const Passport = lazy(() => import("./Passport"));
const type = location.pathname.split("/")[1].split("-")[0];
function Dashboard({ user }) {
  return (
    <main className="dash">
      <small>{user ? "YOUR WORKSPACE" : "GUEST WORKSPACE"}</small>
      {!user && auth && (
        <p className="guestNote">Guest projects stay in this browser. Log in to open your personal workspace.</p>
      )}
      <h1>What will you create?</h1>
      <div className="choices">
        {[
          [Image, "photo", "Crop, retouch and design with layers."],
          [Film, "video", "Cut footage, style scenes and mix audio."],
          [
            ContactRound,
            "passport",
            "Frame a portrait and prepare photo prints.",
          ],
        ].map(([Icon, id, copy]) => (
          <a
            key={id}
            href={
              id === "passport" ? "/passport-photo-maker" : "/" + id + "-editor"
            }
          >
            <Icon size={32} />
            <h2>
              {id === "passport"
                ? "Passport Photo Maker"
                : id === "photo"
                  ? "Photo editing"
                  : "Video editing"}{" "}
              <ArrowUpRight />
            </h2>
            {copy}
          </a>
        ))}
      </div>
      <Library />
    </main>
  );
}
import {Gate,Menu,AccountPage} from "./Accounts";
function Studio({user}) {
  const id = new URLSearchParams(location.search).get("id");
  const [project, J] = useState(null),
    [projectLoaded, setProjectLoaded] = useState(!id || type === "passport");
  React.useEffect(() => {
    if (id && type !== "passport")
      load(id)
        .then((x) => {
          if (x.type !== type)
            throw Error("Open this project from the dashboard.");
          J(x);
        })
        .catch((e) =>
          toast.error(
            friendlyError(e, "Could not open this saved project."),
          ),
        )
        .finally(() => setProjectLoaded(true));
  }, []);
  const [dark, set] = useState(localStorage.theme === "dark");
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  return (
    <>
      <header>
        <nav>
          <a className="brand" href="/">
            <span className="logo">
              <Clapperboard />
            </span>
            PixMixa
          </a>
          {["photo", "video"].map((id) => (
            <a
              key={id}
              aria-current={type === id ? "page" : undefined}
              href={"/" + id + "-editor"}
            >
              {id === "photo" ? "Photo" : "Video"}
            </a>
          ))}
          <a
            href="/passport-photo-maker"
            className="passportLink"
            aria-current={type === "passport" ? "page" : undefined}
          >
            <ContactRound size={19} />
            Passport Photo Maker
          </a>
          {user ? <Menu user={user}/> : auth && (
            <div className="guestLinks">
              <span>Guest</span>
              <a href="/login">Log in</a>
              <a href="/signup">Sign up</a>
            </div>
          )}
          <button
            title="Switch theme"
            onClick={() => {
              localStorage.theme = dark ? "light" : "dark";
              set(!dark);
            }}
          >
            {dark ? <Sun /> : <Moon />}
          </button>
        </nav>
      </header>
      <Suspense fallback={<main role="status">Opening workspace...</main>}>
        {["profile","contact","admin"].includes(type) ? <AccountPage user={user}/> : type === "passport" ? (
          <Passport />
        ) : !projectLoaded ? (
          <main>Reading project...</main>
        ) : type === "video" ? (
          <Video initial={project} />
        ) : type === "photo" ? (
          <Photo initial={project} />
        ) : (
          <Dashboard user={user} />
        )}
      </Suspense>
    </>
  );
}
createRoot(document.getElementById("root")).render(
  <ToastProvider>
    <Gate>{user=><Studio user={user}/>}</Gate>
  </ToastProvider>,
);
