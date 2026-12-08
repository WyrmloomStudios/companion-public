import { redirect } from "@sveltejs/kit";
import { apiBase } from "$lib/server/api";
import type { PageServerLoad } from "./$types";

import type { CompanionCard } from "$lib/types/companion";
import type { GroupSummary } from "$lib/types/group";
export type { CompanionCard };

export const load: PageServerLoad = async ({ locals, cookies }) => {
  if (!locals.user) {
    redirect(303, "/login");
  }

  const sessionToken = cookies.get("session") ?? "";
  const base = apiBase().replace(/\/$/, "");
  const auth = { authorization: `Bearer ${sessionToken}` };

  const loadCompanions = async (): Promise<CompanionCard[]> => {
    try {
      const res = await fetch(`${base}/companions`);
      if (res.ok) {
        const body = (await res.json()) as { companions?: CompanionCard[] };
        return Array.isArray(body.companions) ? body.companions : [];
      }
    } catch {

    }
    return [];
  };

  const loadTalkingTo = async (): Promise<string[]> => {
    try {
      const res = await fetch(`${base}/conversations`, { headers: auth });
      if (res.ok) {
        const body = (await res.json()) as {
          conversations?: { companionId: string }[];
        };
        return (body.conversations ?? []).map((c) => c.companionId);
      }
    } catch {

    }
    return [];
  };

  const loadGroups = async (): Promise<GroupSummary[]> => {
    try {
      const res = await fetch(`${base}/groups`, { headers: auth });
      if (res.ok) {

        const body = (await res.json()) as
          | GroupSummary[]
          | { groups?: GroupSummary[] };
        if (Array.isArray(body)) return body;
        return Array.isArray(body.groups) ? body.groups : [];
      }
    } catch {

    }
    return [];
  };

  const [companions, talkingTo, groups] = await Promise.all([
    loadCompanions(),
    loadTalkingTo(),
    loadGroups(),
  ]);

  return { user: locals.user, companions, talkingTo, groups, sessionToken };
};
