"use client";

import { useEffect, useRef } from "react";
import { useSession } from "next-auth/react";

const HEARTBEAT_INTERVAL_MS = 2 * 60 * 1000;

export function notifyOfflineBeforeSignOut(): void {
  if (typeof window === "undefined") return;
  try {
    void fetch("/api/user/heartbeat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ offline: true }),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // Non-blocking
  }
}

export default function UserPresenceHeartbeat() {
  const { status } = useSession();
  const lastPingAtRef = useRef<number>(0);

  useEffect(() => {
    if (status !== "authenticated") return;

    const sendPing = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        return;
      }
      lastPingAtRef.current = Date.now();
      void fetch("/api/user/heartbeat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }).catch(() => undefined);
    };

    // Immediate heartbeat on mount
    sendPing();

    const intervalId = setInterval(() => {
      sendPing();
    }, HEARTBEAT_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        if (Date.now() - lastPingAtRef.current >= 90 * 1000) {
          sendPing();
        }
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [status]);

  return null;
}
