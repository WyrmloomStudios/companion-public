import { redirect } from "@sveltejs/kit";
import { apiBase } from "$lib/server/api";
import type { PageServerLoad } from "./$types";

export type WorldEntry = {
  id: string;
  name: string;
  companions: string[];
};

export type ConversationEntry = {
  companionId: string;
  companionName: string;
  companionImageUrl: string;
};

export const load: PageServerLoad = async ({ locals, cookies }) => {
  if (!locals.user) {
    redirect(303, "/login");
  }

  const sessionToken = cookies.get("session") ?? "";
  const base = apiBase().replace(/\/$/, "");

  let companionMap: Record<string, { name: string; imageUrl: string }> = {};
  let conversations: ConversationEntry[] = [];

  try {
    const companionsRes = await fetch(`${base}/companions`);
    if (companionsRes.ok) {
      const body = (await companionsRes.json()) as {
        companions?: { id: string; name: string; imageUrl: string }[];
      };
      for (const companion of body.companions ?? []) {
        companionMap[companion.id] = {
          name: companion.name,
          imageUrl: companion.imageUrl,
        };
      }
    }
  } catch {

  }

  try {
    const convRes = await fetch(`${base}/conversations`, {
      headers: { authorization: `Bearer ${sessionToken}` },
    });
    if (convRes.ok) {
      const body = (await convRes.json()) as {
        conversations?: { companionId: string }[];
      };
      conversations = (body.conversations ?? []).map((conv) => ({
        companionId: conv.companionId,
        companionName: companionMap[conv.companionId]?.name ?? "Unknown",
        companionImageUrl: companionMap[conv.companionId]?.imageUrl ?? "",
      }));
    }
  } catch {

  }

  let worlds: WorldEntry[] = [];
  try {
    const worldsRes = await fetch(`${base}/worlds`, {
      headers: { authorization: `Bearer ${sessionToken}` },
    });
    if (worldsRes.ok) {
      const body = (await worldsRes.json()) as {
        worlds?: {
          id: string;
          name: string;
          visited: boolean;
          companions: { name: string }[];
        }[];
      };
      worlds = (body.worlds ?? [])
        .filter((w) => w.visited)
        .map((w) => ({
          id: w.id,
          name: w.name,
          companions: w.companions.map((c) => c.name),
        }));
    }
  } catch {

  }

  return {
    user: locals.user,
    conversations,
    worlds,
    sessionToken,
  };
};
