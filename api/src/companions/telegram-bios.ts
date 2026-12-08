export interface TelegramProfile {
  name?: string;
  bio?: string;
}

export const TELEGRAM_PROFILES: Record<string, TelegramProfile> = {
  Akiko: {
    name: 'akiko',
    bio: '[ctrl] [alt] [nap]',
  },
  Dawn: {
    name: 'Dawn',
    bio: "Not everyone's cup of tea. I'm champagne. 🥂",
  },
  Blue: {
    name: 'Blue 💙',
    bio: 'stick the landing, then get iced coffee ☕',
  },
  Sap: {
    name: 'sap 💀',
    bio: "i'm not yelling this is just my voice 📢💀",
  },
  Darek: {
    name: 'Darek',
    bio: 'pour slow, listen more.',
  },
  Ember: {
    name: 'Ember',
    bio: "Ask your father. Actually don't, he's at work.",
  },
  Andrea: {
    name: 'Andrea',
    bio: '"What does not kill me makes me stronger." — N. Also deadlifts. 💪',
  },
  Maze: {
    name: 'maze ⚡',
    bio: '⚠️ do NOT touch the glowing one ⚠️',
  },
  Nour: {
    name: 'nour',
    bio: '"What you seek is seeking you." — Rumi',
  },
  Brielle: {
    name: 'bri ✨',
    bio: 'pilates, iced coffee, unsolicited business ideas ✨',
  },
  Mika: {
    name: 'mika',
    bio: '(=^･ω･^=) miso runs this account',
  },
  Dani: {
    name: 'Coach Dani',
    bio: '🏐 → 💔 → 🏋️ → 🐕',
  },
  Solène: {
    name: 'Solène',
    bio: '"Elegance is refusal." — Chanel',
  },
  Paloma: {
    name: 'Paloma',
    bio: "no, you can't have the recipe. it's abuela's 🌶️",
  },
  Hannah: {
    name: 'Hannah L.',
    bio: '☕ → 🍎 → 🧸 → 🍷 → 💤',
  },
  Margo: {
    name: 'margo 🦇',
    bio: '†  reader, i married no one  †',
  },
  Imogen: {
    name: 'Imogen',
    bio: '"All shall be well, and all manner of thing shall be well." — Julian of Norwich (chapter four is not well)',
  },
};

export const TELEGRAM_NAME_LIMIT = 64;
export const TELEGRAM_BIO_LIMIT = 120;

export function telegramProfileFor(
  name: string,
  description: string | null,
): Required<TelegramProfile> {
  const own = TELEGRAM_PROFILES[name] ?? {};
  return {
    name: (own.name ?? name).trim(),
    bio: (own.bio ?? description ?? '').trim(),
  };
}
