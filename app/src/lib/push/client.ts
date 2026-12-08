export type PushSupport =

  | "supported"

  | "needs-install"

  | "unsupported";

export type PushStatus = {
  support: PushSupport;

  available: boolean;
  permission: NotificationPermission | "unsupported";

  subscribed: boolean;
  showPreviews: boolean;
};

export function pushSupport(): PushSupport {
  const capable =
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;
  if (capable) return "supported";

  if (isIos(navigator.userAgent, navigator.maxTouchPoints) && !isStandalone()) {
    return "needs-install";
  }
  return "unsupported";
}

function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

async function api(
  apiBase: string,
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  return fetch(`${apiBase}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      ...(init.body ? { "content-type": "application/json" } : {}),
    },
  });
}

async function publicKey(apiBase: string): Promise<string | null> {
  try {
    const res = await fetch(`${apiBase}/push/key`);
    if (!res.ok) return null;
    const body = (await res.json()) as { publicKey?: string | null };
    return body.publicKey ?? null;
  } catch {
    return null;
  }
}

async function localSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.ready;
  return registration.pushManager.getSubscription();
}

export async function pushStatus(
  apiBase: string,
  token: string,
): Promise<PushStatus> {
  const support = pushSupport();
  const off: PushStatus = {
    support,
    available: false,
    permission: "unsupported",
    subscribed: false,
    showPreviews: true,
  };
  if (support !== "supported") return off;

  const available = (await publicKey(apiBase)) !== null;
  const permission = Notification.permission;
  const status = { ...off, available, permission };
  if (!available || permission !== "granted") return status;

  const subscription = await localSubscription();
  if (!subscription) return status;

  const res = await api(
    apiBase,
    token,
    `/push/subscription?endpoint=${encodeURIComponent(subscription.endpoint)}`,
  );
  if (!res.ok) return status;
  const body = (await res.json()) as {
    subscribed: boolean;
    showPreviews: boolean;
  };
  return { ...status, ...body };
}

export async function enablePush(
  apiBase: string,
  token: string,
  showPreviews: boolean,
): Promise<void> {
  const key = await publicKey(apiBase);
  if (!key) throw new Error("Notifications aren't set up on the server yet.");

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error(
      permission === "denied"
        ? "Notifications are blocked. Allow them in your browser or phone settings, then try again."
        : "Notifications weren't allowed.",
    );
  }

  const registration = await navigator.serviceWorker.ready;
  const serverKey = urlBase64ToUint8Array(key);
  let subscription = await registration.pushManager.getSubscription();

  if (subscription && !sameKey(subscription, serverKey)) {
    await subscription.unsubscribe();
    subscription = null;
  }

  subscription ??= await subscribe(registration, serverKey);

  await save(apiBase, token, subscription, showPreviews);
}

async function subscribe(
  registration: ServiceWorkerRegistration,
  serverKey: Uint8Array,
): Promise<PushSubscription> {
  try {
    return await withTimeout(
      registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: serverKey as BufferSource,
      }),
      SUBSCRIBE_TIMEOUT_MS,

      "This browser's notification service didn't respond. If you use Brave, turn on \"Use Google services for push messaging\" in its settings.",
    );
  } catch (err) {

    if (err instanceof DOMException && err.name === "NotAllowedError") {
      throw new Error(
        "This browser blocked notifications for Elsewhere. Check its site settings, then try again.",
      );
    }
    throw err;
  }
}

export async function setPreviews(
  apiBase: string,
  token: string,
  showPreviews: boolean,
): Promise<void> {
  const subscription = await localSubscription();
  if (!subscription) throw new Error("Notifications are off on this device.");
  await save(apiBase, token, subscription, showPreviews);
}

export async function disablePush(apiBase: string, token: string): Promise<void> {
  const subscription = await localSubscription();
  if (!subscription) return;

  const res = await api(apiBase, token, "/push/subscription", {
    method: "DELETE",
    body: JSON.stringify({ endpoint: subscription.endpoint }),
  });
  if (!res.ok) throw new Error("Couldn't turn notifications off. Try again.");
  await subscription.unsubscribe();
}

export async function syncPush(apiBase: string, token: string): Promise<void> {
  try {
    if (pushSupport() !== "supported") return;
    if (Notification.permission !== "granted") return;
    const subscription = await localSubscription();
    if (!subscription) return;
    await api(apiBase, token, "/push/subscription", {
      method: "PUT",
      body: JSON.stringify({ subscription: subscription.toJSON() }),
    });
  } catch {

  }
}

async function save(
  apiBase: string,
  token: string,
  subscription: PushSubscription,
  showPreviews: boolean,
): Promise<void> {
  const res = await api(apiBase, token, "/push/subscription", {
    method: "PUT",
    body: JSON.stringify({ subscription: subscription.toJSON(), showPreviews }),
  });
  if (!res.ok) throw new Error("Couldn't save your notification settings. Try again.");
}

const SUBSCRIBE_TIMEOUT_MS = 20_000;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function sameKey(subscription: PushSubscription, key: Uint8Array): boolean {
  const current = subscription.options.applicationServerKey;
  if (!current) return false;
  const bytes = new Uint8Array(current);
  return bytes.length === key.length && bytes.every((b, i) => b === key[i]);
}

export function urlBase64ToUint8Array(base64url: string): Uint8Array {
  const padding = "=".repeat((4 - (base64url.length % 4)) % 4);
  const base64 = (base64url + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

export function isIos(userAgent: string, maxTouchPoints: number): boolean {
  if (/iPhone|iPad|iPod/.test(userAgent)) return true;
  return /Macintosh/.test(userAgent) && maxTouchPoints > 1;
}
