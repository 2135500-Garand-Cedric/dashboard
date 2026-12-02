"use client";
import { useEffect, useState } from "react";
export default function AuthBoundary({
  children,
  userId,
  sessionId,
  accessStamp,
}: {
  children: React.ReactNode;
  userId: number;
  sessionId?: string;
  accessStamp?: string;
}) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const channel = new BroadcastChannel("dashboard-auth");
    let controller: AbortController | null = null;
    const check = async (hide = false) => {
      if (document.visibilityState !== "visible") return;
      if (hide) setVisible(false);
      controller?.abort();
      controller = new AbortController();
      try {
        const response = await fetch("/api/account", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) {
          window.location.replace("/signin");
          return;
        }
        const data = await response.json();
        if (
          data.actor.id !== userId ||
          data.actor.sessionId !== sessionId ||
          data.actor.accessStamp !== accessStamp
        ) {
          setVisible(false);
          window.location.replace("/");
          return;
        }
        setVisible(true);
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError"))
          setVisible(false);
      }
    };
    const changed = () => {
      setVisible(false);
      window.location.replace("/signin");
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setVisible(false);
        window.location.reload();
      }
    };
    channel.onmessage = changed;
    const focused = () => void check(true);
    const timer = window.setInterval(() => void check(), 30000);
    document.addEventListener("visibilitychange", focused);
    window.addEventListener("pageshow", restore);
    return () => {
      controller?.abort();
      channel.close();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", focused);
      window.removeEventListener("pageshow", restore);
    };
  }, [userId, sessionId, accessStamp]);
  return (
    <>
      <div
        style={{ visibility: visible ? "visible" : "hidden" }}
        aria-hidden={!visible}
      >
        {children}
      </div>
      {!visible && (
        <p role="status" className="fixed inset-x-0 top-8 z-50 bg-card-bg p-6">
          Checking your session…{" "}
          <button onClick={() => window.location.reload()}>Reload</button>
        </p>
      )}
    </>
  );
}
