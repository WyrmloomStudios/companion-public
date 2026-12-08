import { env } from "$env/dynamic/public";
import type {
  AccountSettings,
  AccountSettingsUpdate,
  CreateGroupBody,
  GroupDetail,
} from "$lib/types/group";

export function publicApiBase(): string {
  return (env.PUBLIC_API_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

export class ApiError extends Error {
  readonly status: number;

  readonly serverMessage: string | null;

  constructor(status: number, serverMessage: string | null) {
    super(serverMessage ?? `Request failed (${status})`);
    this.status = status;
    this.serverMessage = serverMessage;
  }
}

async function call(
  apiBase: string,
  token: string,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<Response> {
  const res = await fetch(`${apiBase}${path}`, {
    method: init.method ?? "GET",
    headers: {
      authorization: `Bearer ${token}`,
      ...(init.body !== undefined
        ? { "content-type": "application/json" }
        : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  if (!res.ok) throw new ApiError(res.status, await serverMessage(res));
  return res;
}

async function serverMessage(res: Response): Promise<string | null> {
  try {
    const body = (await res.json()) as { message?: unknown };
    if (typeof body.message === "string") return body.message;
    if (Array.isArray(body.message))
      return body.message.filter((m) => typeof m === "string").join(" ");
  } catch {

  }
  return null;
}

export function readableError(err: unknown, fallback: string): string {
  return readableMessage(
    err instanceof ApiError ? err.serverMessage : null,
    fallback,
  );
}

export function readableMessage(
  message: string | null | undefined,
  fallback: string,
): string {
  const trimmed = message?.trim();
  if (trimmed && /\s/.test(trimmed)) return trimmed;
  return fallback;
}

export async function createGroup(
  apiBase: string,
  token: string,
  body: CreateGroupBody,
): Promise<{ id: string }> {
  const res = await call(apiBase, token, "/groups", { method: "POST", body });
  return (await res.json()) as { id: string };
}

export async function fetchGroup(
  apiBase: string,
  token: string,
  groupId: string,
): Promise<GroupDetail> {
  const res = await call(
    apiBase,
    token,
    `/groups/${encodeURIComponent(groupId)}`,
  );
  return (await res.json()) as GroupDetail;
}

export async function addMember(
  apiBase: string,
  token: string,
  groupId: string,
  companionId: string,
): Promise<void> {
  await call(apiBase, token, `/groups/${encodeURIComponent(groupId)}/members`, {
    method: "POST",
    body: { companionId },
  });
}

export async function removeMember(
  apiBase: string,
  token: string,
  groupId: string,
  companionId: string,
): Promise<void> {
  await call(
    apiBase,
    token,
    `/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(companionId)}`,
    { method: "DELETE" },
  );
}

export async function deleteGroup(
  apiBase: string,
  token: string,
  groupId: string,
): Promise<void> {
  await call(apiBase, token, `/groups/${encodeURIComponent(groupId)}`, {
    method: "DELETE",
  });
}

export async function getAccountSettings(
  apiBase: string,
  token: string,
): Promise<AccountSettings> {
  const res = await call(apiBase, token, "/account/settings");
  return normalizeSettings(await res.json());
}

export async function updateAccountSettings(
  apiBase: string,
  token: string,
  patch: AccountSettingsUpdate,
): Promise<AccountSettings> {
  const res = await call(apiBase, token, "/account/settings", {
    method: "PUT",
    body: patch,
  });
  return normalizeSettings(await res.json());
}

function normalizeSettings(body: unknown): AccountSettings {
  const raw = (body ?? {}) as Partial<AccountSettings>;
  return {
    displayName: typeof raw.displayName === "string" ? raw.displayName : null,
    groupPrivacy: raw.groupPrivacy === "private" ? "private" : "realistic",
  };
}
