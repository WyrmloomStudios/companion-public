import { apiBase } from "$lib/server/api";
import { redirect } from "@sveltejs/kit";
import type { PageServerLoad } from "./$types";

export type CompanionCard = {
  id: string;
  name: string;
  description: string;
  imageUrl: string;
  displayTags: string[];
};

export const load: PageServerLoad = async ({ locals }) => {
  if (locals.user) {
    redirect(303, "/home");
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
  return { companions };
};
