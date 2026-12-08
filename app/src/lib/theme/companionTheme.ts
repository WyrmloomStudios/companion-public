export type CompanionTheme = {
  accent: string;
  accentSoft: string;
};

const PALETTE: CompanionTheme[] = [
  { accent: "#916919", accentSoft: "#f4d884" },
  { accent: "#5862b0", accentSoft: "#d1d5fa" },
  { accent: "#355fae", accentSoft: "#bfd3f6" },
  { accent: "#7357a5", accentSoft: "#ddd0f4" },
  { accent: "#34758d", accentSoft: "#bde1ef" },
  { accent: "#496f9d", accentSoft: "#ccdef5" },
];

const CURATED: Record<string, CompanionTheme> = {
  Ember: PALETTE[0],
  Sap: PALETTE[1],
  Andrea: PALETTE[2],
  Maze: PALETTE[3],
};

function hashToIndex(value: string, buckets: number): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % buckets;
}

export function companionTheme(companion: {
  id: string;
  name: string;
}): CompanionTheme {
  return (
    CURATED[companion.name] ??
    PALETTE[hashToIndex(companion.id, PALETTE.length)]
  );
}

export function companionAccentVars(companion: {
  id: string;
  name: string;
}): string {
  const theme = companionTheme(companion);
  return `--companion-accent:${theme.accent};--companion-accent-soft:${theme.accentSoft};`;
}
