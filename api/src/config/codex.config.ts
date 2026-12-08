export const CODEX_WORLD = 'Pillous';

const CODEX_PATHS: Record<string, string> = {
  akros: '/factions/akros',
  galadren: '/factions/galadren',
  morfas: '/factions/morfas',
  bastion: '/factions/bastion',
  praetors: '/factions/praetors-of-akros',
  archons: '/factions/archons',
  the_decadent: '/factions/the-decadent',
  tithe_for_gorath: '/factions/tithe-for-gorath',
  witnessed_for_vaelorn: '/factions/witnessed-for-vaelorn',

  vyxara: '/characters/vyxara-human-form',
  vyxara_daemon: '/characters/vyxara-daemon-form',
  gorath: '/characters/gorath',
  vaelorn: '/characters/vaelorn',
  mel_matz_char: '/characters/mel-matz',
  dioceus: '/characters/dioceus-avikios',
  darya: '/characters/darya-ossel',
  sevan: '/characters/sevan-drel',
  kaelen: '/characters/kaelen-veyran',
  mira: '/characters/mira-tennbrook',
  heskel: '/characters/heskel-brune',

  breath: '/lore/breath-of-the-world',
  mel_matz_case: '/lore/case-of-mel-matz',
  tomas_vell: '/lore/record-tomas-vell',
};

export function getCodexUrl(topic: string): string | null {
  const path = CODEX_PATHS[topic];
  if (!path) return null;

  const base = process.env.CODEX_BASE_URL;
  if (!base) return null;

  return `${base}${path}`;
}

export function getCodexTopics(): string[] {
  return Object.keys(CODEX_PATHS);
}
