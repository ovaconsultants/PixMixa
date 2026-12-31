import { Library, load } from "./Projects";
import React, { lazy, Suspense, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Clapperboard,
  Image,
  Film,
  Sun,
  Moon,
  ArrowUpRight,
} from "lucide-react";
import "./style.css";
import "./studio.css";
const Video = lazy(() => import("./src"));
const Photo = lazy(() => import("./Photo"));
const type = location.pathname.split("/")[1].split("-")[0];
function Dashboard() {
  return (
    <main className="dash">
      <small>YOUR WORKSPACE</small>
      <h1>What will you create?</h1>
      <div className="choices">
        {[
          [Image, "photo", "Crop, retouch and design with layers."],
          [Film, "video", "Cut footage, style scenes and mix audio."],
        ].map(([Icon, id, copy]) => (
          <a key={id} href={"/" + id + "-editor"}>
            <Icon size={32} />
            <h2>
              {id === "photo" ? "Photo" : "Video"} editing <ArrowUpRight />
            </h2>
            {copy}
          </a>
        ))}
      </div>
      <Library />
    </main>
  );
}
function Studio() {
  const id = new URLSearchParams(location.search).get("id");
  const [project, J] = useState(null),
    [error, E] = useState("");
  React.useEffect(() => {
    if (id)
      load(id)
        .then((x) => {
          if (x.type !== type)
            throw Error("Open this project from the dashboard.");
          J(x);
        })
        .catch((e) => E(e.message));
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
            Framista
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
        {error ? (
          <main role="alert">{error}</main>
        ) : id && !project ? (
          <main>Reading project...</main>
        ) : type === "video" ? (
          <Video initial={project} />
        ) : type === "photo" ? (
          <Photo initial={project} />
        ) : (
          <Dashboard />
        )}
      </Suspense>
    </>
  );
}
createRoot(document.getElementById("root")).render(<Studio />);
