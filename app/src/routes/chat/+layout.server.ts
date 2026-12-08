import { redirect } from "@sveltejs/kit";
import { apiBase } from "$lib/server/api";
import type { LayoutServerLoad } from "./$types";

import type { CompanionCard } from "$lib/types/companion";
export type { CompanionCard };

export const load: LayoutServerLoad = async ({ locals }) => {
  if (!locals.user) {
    redirect(303, "/login");
  }

  let companions: CompanionCard[] = [];
  try {
    const base = apiBase().replace(/\/$/, "");
    const res = await fetch(`${base}/companions`);
    if (res.ok) {
      const body = (await res.json()) as { companions?: CompanionCard[] };
      companions = Array.isArray(body.companions) ? body.companions : [];
    }
  } catch {

  }

  return { companions, user: locals.user };
};
