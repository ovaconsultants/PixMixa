import React, {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, CircleAlert, Info, TriangleAlert, X } from "lucide-react";
import { dismissToast, getToasts, subscribeToasts } from "./toast.js";
import "./toast.css";

const icons = {
  error: CircleAlert,
  warning: TriangleAlert,
  info: Info,
  success: CheckCircle2,
};

function ToastItem({ item }) {
  const [paused, setPaused] = useState(false);
  const remaining = useRef(item.duration);
  const started = useRef(0);
  const Icon = icons[item.type];

  useEffect(() => {
    if (paused || item.leaving) return;
    started.current = performance.now();
    const timer = setTimeout(
      () => dismissToast(item.id),
      remaining.current,
    );
    return () => {
      clearTimeout(timer);
      if (!item.leaving)
        remaining.current = Math.max(
          0,
          remaining.current - (performance.now() - started.current),
        );
    };
  }, [item.id, item.leaving, paused]);

  function pause() {
    setPaused(true);
  }

  function resume(event) {
    if (
      event.type === "blur" &&
      event.currentTarget.contains(event.relatedTarget)
    )
      return;
    setPaused(false);
  }

  return (
    <div
      className={"toast toast-" + item.type + (item.leaving ? " leaving" : "")}
      role={
        item.type === "error" || item.type === "warning" ? "alert" : "status"
      }
      aria-atomic="true"
      onMouseEnter={pause}
      onMouseLeave={resume}
      onFocusCapture={pause}
      onBlurCapture={resume}
    >
      <Icon className="toastIcon" size={19} aria-hidden="true" />
      <span className="toastMessage">{item.message}</span>
      <button
        type="button"
        className="toastClose"
        aria-label="Dismiss notification"
        onClick={() => dismissToast(item.id)}
      >
        <X size={17} aria-hidden="true" />
      </button>
    </div>
  );
}

export function ToastProvider({ children }) {
  const [dialog, setDialog] = useState(null);
  const items = useSyncExternalStore(
    subscribeToasts,
    getToasts,
    () => [],
  );

  useEffect(() => {
    let current = null;
    const updateDialog = () => {
      const next = document.querySelector("dialog[open]");
      if (next !== current) {
        current = next;
        setDialog(next);
      }
    };
    const observer = new MutationObserver(updateDialog);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["open"],
    });
    updateDialog();
    return () => observer.disconnect();
  }, []);

  const viewport = (
    <div
      className="toastViewport"
      role="region"
      aria-label="Notifications"
    >
      {items.map((item) => (
        <ToastItem key={item.id} item={item} />
      ))}
    </div>
  );
  return (
    <>
      {children}
      {dialog ? createPortal(viewport, dialog) : viewport}
    </>
  );
}
