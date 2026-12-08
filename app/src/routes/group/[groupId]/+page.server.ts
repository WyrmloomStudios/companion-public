import { error, redirect } from "@sveltejs/kit";
import { apiBase } from "$lib/server/api";
import { loadGroupCandidates } from "$lib/server/groupCandidates";
import type { PageServerLoad } from "./$types";
import type { GroupDetail } from "$lib/types/group";

export const load: PageServerLoad = async ({ locals, cookies, params }) => {
  if (!locals.user) {
    redirect(303, "/login");
  }

  const sessionToken = cookies.get("session") ?? "";
  const base = apiBase().replace(/\/$/, "");

  const candidatesPromise = loadGroupCandidates(base, sessionToken);

  let res: Response;
  try {
    res = await fetch(`${base}/groups/${encodeURIComponent(params.groupId)}`, {
      headers: { authorization: `Bearer ${sessionToken}` },
    });
  } catch {

    error(503, "Couldn't reach the server. Try again in a moment.");
  }

  if (res.status === 400 || res.status === 403 || res.status === 404) {
    error(404, "Group not found");
  }
  if (!res.ok) {
    error(502, "Couldn't load this group. Try again in a moment.");
  }

  const [group, candidates] = await Promise.all([
    res.json() as Promise<GroupDetail>,
    candidatesPromise,
  ]);
  return {
    group: {
      ...group,
      members: Array.isArray(group.members) ? group.members : [],
      messages: Array.isArray(group.messages) ? group.messages : [],
    },
    candidates,
    sessionToken,
  };
};
