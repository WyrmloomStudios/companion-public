export interface HardLimits {
  canDie: boolean;
  canBeImprisoned: boolean;
  canRelocate: boolean;
  canGetPregnant: boolean;
  customLimits?: string[] | null;
}

const DEATH =
  /\b(dies|died|dying|death of you|your death|killed|is killed|passes away)\b/;
const PRISON = /\b(arrested|prison|jail|jailed|incarcerated|locked up)\b/;

const RELOCATION =
  /\b([Rr]elocat(e|es|ed|ing|ion)|[Mm]ov(e|es|ed|ing) (away|abroad|across the country|out of (town|the city|the state|the country))|[Mm]ov(e|es|ed|ing) to (a new city|another city|another state|another country|[A-Z]))/;
const PREGNANCY = /\b(pregnant|pregnancy|expecting a baby)\b/;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function breaksHardLimits(
  arc: { title: string; description: string },
  limits: HardLimits,
): boolean {
  const raw = `${arc.title}. ${arc.description}`;
  const text = raw.toLowerCase();

  if (!limits.canDie && DEATH.test(text)) return true;
  if (!limits.canBeImprisoned && PRISON.test(text)) return true;
  if (!limits.canRelocate && (RELOCATION.test(raw) || RELOCATION.test(text))) {
    return true;
  }
  if (!limits.canGetPregnant && PREGNANCY.test(text)) return true;

  return (limits.customLimits ?? []).some(
    (limit) =>
      limit.trim() !== '' &&
      new RegExp(`\\b${escape(limit.trim().toLowerCase())}\\b`).test(text),
  );
}
