import {guest, member} from "./account";
import React, { useEffect, useRef, useState, useCallback } from "react";
import { Copy, Pencil, Trash2, Save, Search } from "lucide-react";
import { friendlyError, toast } from "./toast";
let connection;
async function openDatabase() {
  let name;
  if (guest) {
    // Reuse only the original browser-local library, never an account library.
    const legacy = "framista-studio";
    const databases = await indexedDB.databases?.().catch(() => null);
    name = !databases || databases.some((db) => db.name === legacy)
      ? legacy
      : "pixmixa-studio";
  } else {
    name = "pixmixa-studio-" + member.id;
  }
  return new Promise((ok, no) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      for (const k of ["library", "projects"])
        req.result.createObjectStore(k, { keyPath: "id" });
    };
    req.onsuccess = () => ok(req.result);
    req.onerror = () => no(req.error);
  });
}
async function transaction(action, write = false) {
  const db = await (connection ??= openDatabase());
  return new Promise((ok, no) => {
    const tx = db.transaction(
      ["library", "projects"],
      write ? "readwrite" : "readonly",
    );
    tx.onabort = () => no(tx.error);
    const request = action(
      tx.objectStore("library"),
      tx.objectStore("projects"),
    );
    tx.oncomplete = () => ok(request?.result);
  });
}
export async function load(id) {
  const data = await transaction((_, p) => p.get(id));
  if (!data)
    throw Error("This project is missing. Check the browser and dashboard.");
  return data;
}
const href = (item) => "/" + item.type + "-editor?id=" + item.id;
function thumbnail(type) {
  const el = document.querySelector(
    type === "photo" ? ".stage canvas" : ".screen canvas,.screen video",
  );
  if (!el || (el.tagName === "VIDEO" && el.readyState < 2)) return;
  const c = document.createElement("canvas");
  c.width = 384;
  c.height = 216;
  const w = el.videoWidth || el.width,
    h = el.videoHeight || el.height,
    k = Math.min(384 / w, 216 / h);
  c.getContext("2d").drawImage(
    el,
    (384 - w * k) / 2,
    (216 - h * k) / 2,
    w * k,
    h * k,
  );
  return c.toDataURL("image/jpeg", 0.75);
}
export function Project({ initial, type, state, ready = true }) {
  const [name, N] = useState(
    initial?.name ||
      state.file?.name ||
      state.video?.name ||
      "Untitled " + type,
  );
  const [status, M] = useState(initial ? "Saved" : "New project");
  const id = useRef(initial?.id),
    thumb = useRef(initial?.thumb);
  const current = useRef(),
    version = useRef(0),
    timer = useRef();
  current.current = { name, state };
  const save = useCallback(async (notify = false) => {
    clearTimeout(timer.current);
    const n = ++version.current;
    const { name, state } = current.current;
    if (!(state.file || state.video || state.tracks?.length)) return;
    M("Saving...");
    try {
      id.current ??= crypto.randomUUID();
      thumb.current = thumbnail(type) || thumb.current;
      const item = {
        id: id.current,
        name: name.trim() || "Untitled " + type,
        type,
        updated: Date.now(),
        thumb: thumb.current,
      };
      await transaction((l, p) => {
        l.put(item);
        p.put({ ...item, state });
      }, true);
      if (n === version.current) {
        history.replaceState(null, "", href(item));
        M("Saved");
        if (notify) toast.success("Project saved.");
        return true;
      }
    } catch (e) {
      M("Unsaved");
      toast.error(
        friendlyError(e, "Project could not be saved in this browser."),
      );
      return false;
    }
  }, [type]);
  useEffect(() => {
    version.current++;
    if (!ready) {M("Preparing...");return;}
    M("Unsaved");
    timer.current = setTimeout(save, 700);
    function flush() {
      if (document.hidden) save();
    }
    document.addEventListener("visibilitychange", flush);
    return () => {
      clearTimeout(timer.current);
      document.removeEventListener("visibilitychange", flush);
    };
  }, [name, ...Object.values(state), ready, save]);
  useEffect(()=>{
 async function navigate(e){
 const a=e.target.closest('header a')
 if(!a||e.ctrlKey||e.metaKey||e.shiftKey||e.button!==0||status==='Saved')return
 e.preventDefault()
 if(await save()||confirm("Project not saved. Leave anyway?"))location.assign(a.href)
 }
 document.addEventListener("click",navigate)
 return()=>document.removeEventListener("click",navigate)
 },[save,status])
 return (
    <div className="project wrap">
      <input
        maxLength={100}
        aria-label="Project name"
        value={name}
        onChange={(e) => N(e.target.value)}
      />
      <button disabled={!ready} onClick={() => save(true)}>
        <Save size={16} /> Save
      </button>
      <small role="status">{status}</small>
    </div>
  );
}
export function Library() {
  const [items, L] = useState([]),
    [query, Q] = useState(""),
    [type, T] = useState("");
  const refresh = () =>
    transaction((l) => l.getAll())
      .then((list) => L(list.sort((a, b) => b.updated - a.updated)))
      .catch(() =>
        toast.error("Projects could not be loaded from this browser."),
      );
  useEffect(() => {
    refresh();
    window.addEventListener("pageshow", refresh);
    return () => window.removeEventListener("pageshow", refresh);
  }, []);
  async function act(item, action) {
    try {
      if (action === "Delete") {
        if (!confirm("Delete " + item.name + " from this browser?")) return;
        await transaction((l, p) => {
          l.delete(item.id);
          p.delete(item.id);
        }, true);
      } else {
        const name =
          action === "Rename"
            ? prompt("Project name", item.name)?.trim()
            : item.name + " copy";
        if (!name) return;
        const data = await load(item.id),
          next = {
            ...item,
            name,
            id: action === "Rename" ? item.id : crypto.randomUUID(),
            updated: Date.now(),
          };
        await transaction((l, p) => {
          l.put(next);
          p.put({ ...data, ...next });
        }, true);
      }
      toast.success(
        action === "Delete"
          ? "Project deleted."
          : action === "Rename"
            ? "Project renamed."
            : "Project duplicated.",
      );
      refresh();
    } catch (e) {
      toast.error(
        friendlyError(e, "Project change failed. Check browser storage."),
      );
    }
  }
  const list = items.filter(
    (x) =>
      (!type || x.type === type) &&
      x.name.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <>
      <div className="wrap">
        <h2 style={{ marginRight: "auto" }}>Recent projects</h2>
        <Search size={18} />
        <input
          type="search"
          value={query}
          onChange={(e) => Q(e.target.value)}
          placeholder="Search projects"
        />
        <select
          aria-label="Project type"
          value={type}
          onChange={(e) => T(e.target.value)}
        >
          <option value="">All projects</option>
          <option value="photo">Photos</option>
          <option value="video">Videos</option>
        </select>
      </div>
      <p>
        {!list.length
          ? items.length
            ? "No matching projects. "
            : "Open an editor above to create your first project. "
          : ""}
        Projects are saved in this browser on this device.
      </p>
      <div className="library">
        {list.map((item) => (
          <article key={item.id}>
            <a href={href(item)}>
              {item.thumb && <img loading="lazy" alt="" src={item.thumb} />}
              <strong>{item.name}</strong>
            </a>
            <div className="wrap">
              <small style={{ marginRight: "auto" }}>
                {item.type} / {new Date(item.updated).toLocaleDateString()}
              </small>
              {[
                [Pencil, "Rename"],
                [Copy, "Duplicate"],
                [Trash2, "Delete"],
              ].map(([Icon, k]) => (
                <button key={k} title={k} onClick={() => act(item, k)}>
                  <Icon size={17} />
                </button>
              ))}
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
