import { LifeFact } from '../life/life';
import { buildConcernOutcomePrompt } from './concern-outcome';

const fact = (detail: string): LifeFact => ({
  id: detail,
  kind: 'role',
  subject: 'x',
  detail,
  startedAt: null,
  endedAt: null,
  endReason: null,
  startedBy: null,
  endedBy: null,
});

describe('buildConcernOutcomePrompt', () => {
  const life = [
    fact('You work as a salesperson at a clothing store in Denver.'),
    fact(
      "You're training to become a shift lead at the clothing store where you work.",
    ),
  ];

  it('shows the concern, how it ended, and her life numbered', () => {
    const prompt = buildConcernOutcomePrompt({
      name: 'Sap',
      concern: 'getting signed off as shift lead',
      outcome: 'achieved',
      how: 'ran three closes and the manager signed off',
      life,
    });
    expect(prompt).toContain('getting signed off as shift lead');
    expect(prompt).toContain('They got there. ran three closes');
    expect(prompt).toContain(
      "2. [role] You're training to become a shift lead",
    );
  });

  it('says how a failed one ended, too', () => {
    expect(
      buildConcernOutcomePrompt({
        name: 'Sap',
        concern: 'x',
        outcome: 'failed',
        how: null,
        life,
      }),
    ).toContain('It did not work out.');
  });

  it('ends a line about working toward something, either way', () => {
    const prompt = buildConcernOutcomePrompt({
      name: 'Sap',
      concern: 'x',
      outcome: 'failed',
      how: null,
      life,
    });
    expect(prompt).toMatch(
      /"training to", "trying to"\) ends\s+when the trying does, whichever way it went/,
    );
  });

  it('makes nothing changing the usual answer', () => {
    const prompt = buildConcernOutcomePrompt({
      name: 'Sap',
      concern: 'x',
      outcome: 'achieved',
      how: null,
      life,
    });
    expect(prompt).toMatch(/Usually it does not/);
    expect(prompt).toContain('"lifeChanged" is false');
  });
});
