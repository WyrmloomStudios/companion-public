import { error } from "@sveltejs/kit";
import { apiBase } from "$lib/server/api";
import type { PageServerLoad } from "./$types";
import type { CompanionCard } from "../+layout.server";

export type HistoryMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  attachments: {
    url: string;
    name: string;
    size: number;
    isImage: boolean;
    isVideo: boolean;
    kind?: "link";
    title?: string;
    thumbnail?: string;
    provider?: "youtube" | "soundcloud" | "spotify" | "other";
    embedId?: string;
  }[];
  createdAt: string;

  seq: number;

  readAt: string | null;
};

export const load: PageServerLoad = async ({ params, parent, cookies }) => {
  const { companions } = await parent();
  const companion = (companions as CompanionCard[]).find(
    (c) => c.id === params.companionId,
  );

  if (!companion) {
    error(404, "Companion not found");
  }

  const sessionToken = cookies.get("session") ?? "";

  let history: HistoryMessage[] = [];
  try {
    const base = apiBase().replace(/\/$/, "");
    const res = await fetch(
      `${base}/conversations/${params.companionId}/messages?limit=50`,
      { headers: { authorization: `Bearer ${sessionToken}` } },
    );
    if (res.ok) {
      const body = (await res.json()) as { messages?: HistoryMessage[] };
      history = Array.isArray(body.messages) ? body.messages : [];
    }
  } catch {

  }

  return { companion, sessionToken, history };
};
