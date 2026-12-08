import type { CompanionCard } from "$lib/types/companion";

export type GroupCandidate = { id: string; name: string; imageUrl: string };

export async function loadGroupCandidates(
  base: string,
  sessionToken: string,
): Promise<GroupCandidate[]> {
  try {
    const [companionsRes, conversationsRes] = await Promise.all([
      fetch(`${base}/companions`),
      fetch(`${base}/conversations`, {
        headers: { authorization: `Bearer ${sessionToken}` },
      }),
    ]);
    if (!companionsRes.ok || !conversationsRes.ok) return [];

    const companions = (await companionsRes.json()) as {
      companions?: CompanionCard[];
    };
    const conversations = (await conversationsRes.json()) as {
      conversations?: { companionId: string }[];
    };
    const talkingTo = new Set(
      (conversations.conversations ?? []).map((c) => c.companionId),
    );

    return (companions.companions ?? [])
      .filter((c) => talkingTo.has(c.id))
      .map(({ id, name, imageUrl }) => ({ id, name, imageUrl }));
  } catch {
    return [];
  }
}
