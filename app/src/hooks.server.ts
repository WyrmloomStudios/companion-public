import type { Handle } from "@sveltejs/kit";
import { apiBase } from "$lib/server/api";
import { liveness } from "$lib/server/liveness";
import { verifySession } from "$lib/server/session";

const stillLive = liveness(fetch);

export const handle: Handle = async ({ event, resolve }) => {
  const token = event.cookies.get("session");
  let user = verifySession(token) ?? null;

  if (user && token && !(await stillLive(user.id, token, apiBase()))) {
    event.cookies.delete("session", { path: "/" });
    user = null;
  }

  event.locals.user = user;
  return resolve(event);
};
