import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

const PRONOUNS = /\b(?:she|her|hers|herself|he|him|his|himself)\b/i;

const GENDERED_NOUNS =
  /\b(?:woman|women|man|men|girl|boy|lady|ladies|gentleman)\b/i;

const GENDERED = {
  test: (text: string): boolean =>
    PRONOUNS.test(text) || GENDERED_NOUNS.test(text),
};

const ALLOWED_DECLARATIONS: {
  file: string;
  declaration: string;
  why: string;
}[] = [
  {
    file: 'src/companions/companion-persona.ts',
    declaration: 'COMPANION_PERSONAS',
    why: 'authored personas; each companion has a gender and the text says so',
  },
  {
    file: 'src/companions/companion-opinions.ts',
    declaration: 'COMPANION_OPINIONS',
    why: "authored opinions; the gendered words are other people the companion has views about, and Dawn's whole worldview is about how women and men behave in a room",
  },
  {
    file: 'src/concerns/concern.seeds.ts',
    declaration: 'CONCERN_SEEDS',
    why: "authored opening concerns; the pronouns are other people in the companion's life",
  },
  {
    file: 'src/companions/telegram-bios.ts',
    declaration: 'TELEGRAM_PROFILES',
    why: "authored Telegram names and bios, each in the companion's own voice about themselves",
  },
  {
    file: 'src/concerns/concern.mention.ts',
    declaration: 'EMPTY',
    why: 'an English stopword list — the pronouns are the data',
  },
  {
    file: 'src/people/people.ts',
    declaration: 'NOT_A_NAME',
    why: "words refused as a person's name; the pronouns are what is being rejected, never shown to a model",
  },
  {
    file: 'src/life/life.propose.ts',
    declaration: 'STOPWORDS',
    why: 'the second English stopword list in the codebase — the pronouns are the data',
  },
  {
    file: 'src/chat/staleness.ts',
    declaration: 'EMPTY',
    why: 'the third English stopword list — the pronouns are the data, and this file builds no prompt text at all',
  },
  {
    file: 'src/images/clothing.ts',
    declaration: 'described',
    why: 'a regex fragment matching the determiner in front of a garment — "my black silk dress" and "his collar shirt" are both outfits, and the possessives are alternatives in a pattern rather than a claim about anybody',
  },
  {
    file: 'src/images/clothing.ts',
    declaration: 'SLEPT_ELSEWHERE',
    why: 'a regex matching where somebody slept — "in her hotel" and "in his hotel" are both away from home, and dropping the possessives to satisfy this guard would make the detector read one gender only',
  },
  {
    file: 'src/images/clothing.ts',
    declaration: 'WAS_HOME',
    why: 'the veto half of the same detector — "back in her own bed" is the phrase that has to be recognised, and recognising it for one gender and not another is the bug this guard exists to prevent',
  },
  {
    file: 'src/companions/companion-persona.ts',
    declaration: 'PRONOUNS',
    why: 'the gender-to-pronoun table — the whole point of it is to state pronouns rather than let the model assume them',
  },
  {
    file: 'src/companions/appearance.ts',
    declaration: 'SUBJECT_NOUNS',
    why: 'the gender-to-subject-noun table — an image prompt has to name somebody to draw, and taking that noun from the record is what stops every companion being drawn as the same kind of person',
  },
];

const API_ROOT = path.resolve(__dirname, '..', '..');

function sourceFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];

  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    if (!entry.name.endsWith('.ts')) return [];
    if (entry.name.endsWith('.spec.ts')) return [];
    return [full];
  });
}

interface Offence {
  file: string;
  line: number;
  text: string;
}

function enclosingDeclaration(node: ts.Node): string | null {
  for (let n: ts.Node | undefined = node; n; n = n.parent) {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) {
      return n.name.text;
    }
  }
  return null;
}

function exempt(relative: string, node: ts.Node): boolean {
  const declaration = enclosingDeclaration(node);
  if (!declaration) return false;

  return ALLOWED_DECLARATIONS.some(
    (a) => a.file === relative && a.declaration === declaration,
  );
}

function genderedIn(relative: string, text: string): Offence[] {
  const parsed = ts.createSourceFile(
    relative,
    text,
    ts.ScriptTarget.Latest,
    true,
  );
  const found: Offence[] = [];

  const visit = (node: ts.Node): void => {
    const isLiteral =
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node);

    if (isLiteral && GENDERED.test(node.text) && !exempt(relative, node)) {
      const { line } = parsed.getLineAndCharacterOfPosition(
        node.getStart(parsed),
      );
      found.push({
        file: relative,
        line: line + 1,
        text: node.text.replace(/\s+/g, ' ').trim().slice(0, 100),
      });
    }

    ts.forEachChild(node, visit);
  };

  visit(parsed);
  return found;
}

function gendered(file: string): Offence[] {
  return genderedIn(
    path.relative(API_ROOT, file).replace(/\\/g, '/'),
    fs.readFileSync(file, 'utf8'),
  );
}

describe('the companion is not necessarily a woman', () => {
  const files = sourceFiles(path.join(API_ROOT, 'src'));

  it('finds something to check', () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it('never writes a gendered pronoun into text a model reads', () => {
    const offences = files.flatMap(gendered);

    const report = offences
      .map((o) => `  ${o.file}:${o.line}\n    "${o.text}"`)
      .join('\n');

    expect(
      offences.length === 0
        ? ''
        : `${offences.length} gendered literal(s). Say the companion's name, ` +
            `address them in the second person, or use they/them:\n${report}`,
    ).toBe('');
  });

  it('still reads the words it is looking for', () => {
    for (const word of ['she', 'Her', 'HIS', 'himself', "he's"]) {
      expect(GENDERED.test(word)).toBe(true);
    }
    for (const phrase of ['You are a woman', 'a man in his forties', 'girl']) {
      expect(GENDERED.test(phrase)).toBe(true);
    }

    for (const word of ['the', 'shed', 'other', 'where', 'hermit', 'manager']) {
      expect(GENDERED.test(word)).toBe(false);
    }

    for (const word of ['male', 'female']) {
      expect(GENDERED.test(word)).toBe(false);
    }
  });
});

describe('what the scanner counts', () => {
  const PERSONA_FILE = 'src/companions/companion-persona.ts';

  it('leaves authored persona data alone', () => {
    const source = `
      const COMPANION_PERSONAS = {
        andrea: { blurb: 'a mature LA woman who chooses who gets her attention' },
      };
    `;

    expect(genderedIn(PERSONA_FILE, source)).toHaveLength(0);
  });

  it('catches a renderer in that same file', () => {
    const source = `
      const COMPANION_PERSONAS = { andrea: { blurb: 'a mature LA woman' } };

      export function renderPersona(persona) {
        return \`\${persona.blurb}. Tell her what you think.\`;
      }
    `;

    const offences = genderedIn(PERSONA_FILE, source);
    expect(offences).toHaveLength(1);
    expect(offences[0].text).toContain('Tell her what you think');
  });

  it('does not let another file borrow the exempt name', () => {
    const source = `const COMPANION_PERSONAS = 'ask her what she wants';`;

    expect(genderedIn('src/prompt/somewhere-else.ts', source)).toHaveLength(1);
  });

  it('ignores comments, and reads literals written into interpolations', () => {
    const source = `
      // Andrea keeps her own hours, and this comment is allowed to say so.
      /** So is her doc comment. */
      const ok = \`the companion decides\`;
      const notOk = \`ask \${'her'} directly\`;
    `;

    const offences = genderedIn('src/prompt/example.ts', source);
    expect(offences).toHaveLength(1);
    expect(offences[0].text).toBe('her');
  });
});
