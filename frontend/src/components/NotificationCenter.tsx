"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { faDictionary } from "@/i18n/fa";
import { apiFetch } from "@/lib/api-client";

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

interface NotificationCenterProps {
  initialItems: NotificationItem[];
  initialUnreadCount: number;
}

const BROWSER_PREF_KEY = "seo_engine_browser_notif_enabled";
const SEEN_IDS_KEY = "seo_engine_notified_ids";

export function NotificationCenter({
  initialItems,
  initialUnreadCount,
}: NotificationCenterProps) {
  const [items, setItems] = useState<NotificationItem[]>(initialItems);
  const [unreadCount, setUnreadCount] = useState(initialUnreadCount);
  const [browserPerm, setBrowserPerm] = useState<string>("default");
  const [browserEnabled, setBrowserEnabled] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if ("Notification" in window) {
      setBrowserPerm(Notification.permission);
      setBrowserEnabled(
        Notification.permission === "granted" &&
          window.localStorage.getItem(BROWSER_PREF_KEY) === "1",
      );
    }
  }, []);

  const triggerBrowserNotifications = useCallback(
    (latestItems: NotificationItem[]) => {
      if (
        typeof window === "undefined" ||
        !("Notification" in window) ||
        Notification.permission !== "granted" ||
        window.localStorage.getItem(BROWSER_PREF_KEY) !== "1"
      ) {
        return;
      }

      let seenRaw: string[] = [];
      try {
        seenRaw = JSON.parse(
          window.localStorage.getItem(SEEN_IDS_KEY) ?? "[]",
        ) as string[];
      } catch {
        seenRaw = [];
      }
      const seenSet = new Set(seenRaw);
      const unreadItems = latestItems.filter(
        (n) => !n.readAt && !seenSet.has(n.id),
      );

      for (const n of unreadItems.slice(0, 3)) {
        new Notification(n.title, { body: n.body });
        seenSet.add(n.id);
      }

      window.localStorage.setItem(
        SEEN_IDS_KEY,
        JSON.stringify(Array.from(seenSet).slice(-50)),
      );
    },
    [],
  );

  const refreshNotifications = useCallback(async () => {
    try {
      const res = await apiFetch("/api/notifications", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        items: NotificationItem[];
        unreadCount: number;
      };
      setItems(data.items);
      setUnreadCount(data.unreadCount);
      triggerBrowserNotifications(data.items);
    } catch {
      // Silent retry on next poll interval
    }
  }, [triggerBrowserNotifications]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshNotifications();
      }
    }, 15_000);
    return () => window.clearInterval(interval);
  }, [refreshNotifications]);

  async function handleEnableBrowserNotifications() {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    const perm = await Notification.requestPermission();
    setBrowserPerm(perm);
    if (perm === "granted") {
      window.localStorage.setItem(BROWSER_PREF_KEY, "1");
      setBrowserEnabled(true);
      // Seed existing IDs so enabling doesn't spam historical alerts
      window.localStorage.setItem(
        SEEN_IDS_KEY,
        JSON.stringify(items.map((i) => i.id).slice(-50)),
      );
    }
  }

  function handleDisableBrowserNotifications() {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(BROWSER_PREF_KEY, "0");
    setBrowserEnabled(false);
  }

  async function handleMarkRead(id: string) {
    setBusy(true);
    try {
      const res = await apiFetch(`/api/notifications/${id}/read`, {
        method: "POST",
      });
      if (res.ok) {
        await refreshNotifications();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleMarkAllRead() {
    setBusy(true);
    try {
      const res = await apiFetch("/api/notifications/read-all", {
        method: "POST",
      });
      if (res.ok) {
        await refreshNotifications();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" style={{ marginBottom: "20px" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "10px",
          marginBottom: "12px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <h2 style={{ margin: 0, fontSize: "1.05rem" }}>
            {faDictionary.notifications.title}
          </h2>
          {unreadCount > 0 && (
            <span className="badge badge-teal">{unreadCount} خوانده‌نشده</span>
          )}
        </div>

        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          {browserPerm !== "denied" && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={
                browserEnabled
                  ? handleDisableBrowserNotifications
                  : handleEnableBrowserNotifications
              }
            >
              {browserEnabled
                ? faDictionary.notifications.browserAlertsActive
                : faDictionary.notifications.enableBrowserAlerts}
            </button>
          )}
          {browserPerm === "denied" && (
            <span className="badge badge-amber">
              {faDictionary.notifications.browserAlertsDenied}
            </span>
          )}
          {unreadCount > 0 && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={handleMarkAllRead}
            >
              {faDictionary.notifications.markAllRead}
            </button>
          )}
        </div>
      </div>

      {items.length === 0 ? (
        <p style={{ margin: 0, color: "var(--text-muted)", fontSize: "0.9rem" }}>
          {faDictionary.notifications.empty}
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          {items.slice(0, 6).map((item) => {
            const isUnread = !item.readAt;
            return (
              <div
                key={item.id}
                style={{
                  border: isUnread ? "1px solid var(--border-gold)" : "1px solid var(--border)",
                  borderRadius: "10px",
                  padding: "10px 12px",
                  background: isUnread ? "var(--gold-tint)" : "var(--surface)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "10px",
                }}
              >
                <div>
                  <div style={{ fontWeight: 600, fontSize: "0.92rem" }}>
                    {item.link ? (
                      <Link href={item.link}>{item.title}</Link>
                    ) : (
                      item.title
                    )}
                  </div>
                  <div
                    style={{
                      fontSize: "0.84rem",
                      color: "var(--text-muted)",
                    }}
                  >
                    {item.body}
                  </div>
                </div>

                {isUnread && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: "6px 10px", fontSize: "0.8rem" }}
                    disabled={busy}
                    onClick={() => handleMarkRead(item.id)}
                  >
                    {faDictionary.notifications.markRead}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
