/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

const sw = self as unknown as ServiceWorkerGlobalScope;

type PushPayload = {
  title: string;
  body: string;
  url: string;
  tag: string;
  icon?: string;
};

sw.addEventListener("install", () => {
  void sw.skipWaiting();
});

sw.addEventListener("activate", (event) => {
  event.waitUntil(sw.clients.claim());
});

sw.addEventListener("push", (event) => {
  const payload = readPayload(event.data);

  event.waitUntil(
    sw.registration.showNotification(payload.title, {
      body: payload.body,
      tag: payload.tag,

      renotify: true,
      icon: payload.icon ?? "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      data: { url: payload.url },
    } as NotificationOptions),
  );
});

sw.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data as { url?: unknown } | null;
  const path = typeof data?.url === "string" ? data.url : "/";
  const target = new URL(path, sw.location.origin).href;

  event.waitUntil(openOrFocus(target));
});

async function openOrFocus(target: string): Promise<void> {
  const windows = await sw.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });

  const exact = windows.find((client) => client.url === target);
  if (exact) {
    await exact.focus();
    return;
  }

  const any = windows[0];
  if (any) {
    const focused = await any.focus();
    await focused.navigate(target).catch(() => sw.clients.openWindow(target));
    return;
  }

  await sw.clients.openWindow(target);
}

function readPayload(data: PushMessageData | null): PushPayload {
  const fallback: PushPayload = {
    title: "Elsewhere",
    body: "New message",
    url: "/",
    tag: "ember",
  };
  if (!data) return fallback;

  try {
    const parsed = data.json() as Partial<PushPayload>;
    return {
      title: typeof parsed.title === "string" ? parsed.title : fallback.title,
      body: typeof parsed.body === "string" ? parsed.body : fallback.body,
      url:

        typeof parsed.url === "string" &&
        parsed.url.startsWith("/") &&
        !parsed.url.startsWith("//")
          ? parsed.url
          : fallback.url,
      tag: typeof parsed.tag === "string" ? parsed.tag : fallback.tag,
      icon: typeof parsed.icon === "string" ? parsed.icon : undefined,
    };
  } catch {
    return fallback;
  }
}
