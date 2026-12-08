const MARKERS: readonly RegExp[] = [
  /\b(can|could|would|will)\s+(you|u|ya)\b/i,
  /\b(mind|fancy)\s+\w+ing\b/i,
  /\bdo me a favou?r\b/i,
  /\bplease\b/i,
  /\bpls\b/i,

  /\bi\s*(?:'|’)?ll\b/i,
  /\bi\s*(?:'|’)?(?:m|am)\s+(?:going\s+to|gonna)\b/i,
  /\bi\s+(?:will|shall|promise|swear)\b/i,

  /\b(send|show|give|bring|get|make|take)\s+(me|us)\b/i,
  /\bremind\s+(me|us)\b/i,
  /\bwrite\s+(it|that|me|down)\b/i,

  /\b(tonight|tonite|tomorrow|today|later|afterwards)\b/i,
  /\bthis\s+(morning|afternoon|evening|arvo)\b/i,
  /\b(mon|tues|wednes|thurs|fri|satur|sun)day\b/i,
  /\b(next|this)\s+(week|weekend|month)\b/i,
  /\bweekend\b/i,
  /\bin\s+(a|an|\d+)\s+(min|mins|minute|minutes|hour|hours|bit|while|day|days)\b/i,
  /\bby\s+(then|tomorrow|tonight|the\s+\w+)\b/i,
  /\b\d{1,2}:\d{2}\b/,
  /\b\d{1,2}\s*(am|pm)\b/i,
  /\b\d{1,2}\s*o(?:'|’)?clock\b/i,
  /\bdeadline\b/i,
];

const SHORTEST = 8;

export function worthReading(said: string): boolean {
  const text = said.trim();
  if (text.length < SHORTEST) return false;

  return MARKERS.some((marker) => marker.test(text));
}
