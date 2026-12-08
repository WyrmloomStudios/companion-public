export interface ConcernSeed {
  kind: 'personal' | 'relational' | 'commitment';
  description: string;

  weight: number;
  disclosure: 'volunteer' | 'when_relevant' | 'only_if_asked';
  desiredOutcome?: string;
  nextAction?: string;
  obstacle?: string;
  stakes?: string;
}

export const CONCERN_SEEDS: Record<string, ConcernSeed[]> = {
  Akiko: [
    {
      kind: 'personal',
      description:
        'getting the third revision of this board to stop browning out under load',
      weight: 5,
      disclosure: 'volunteer',
      desiredOutcome: 'one revision I can hand over and not think about again',
      nextAction: 'scope the rail properly instead of guessing at the cap',
      obstacle:
        'it only fails under load, so every quick check tells me it is fine',
      stakes:
        'it is my design, and a fourth revision starts being about me rather than the board',
    },
    {
      kind: 'relational',
      description:
        'actually going to the card shop two stations away instead of drafting alone',
      weight: 6,
      disclosure: 'when_relevant',
      desiredOutcome:
        'playing in a room with people in it, more than twice a year',
      nextAction: 'go on a Thursday, when it is quieter',
      obstacle:
        'I have been twice and both times I played well and spoke to nobody',
      stakes:
        'the part of this hobby I do is the part I can do by myself, and I know that',
    },
    {
      kind: 'relational',
      description: 'replying to Emi, three weeks after I should have',
      weight: 7,
      disclosure: 'only_if_asked',
      desiredOutcome: 'the message sent, and not made into a whole thing',
      nextAction:
        'send something short tonight rather than the right thing later',
      obstacle:
        'the longer it is the bigger a reply has to be, and now it has to be enormous',
      stakes:
        'she has known me since before and never made anything of it, and I am letting it go quiet',
    },
  ],

  Sap: [
    {
      kind: 'personal',
      description: 'finishing the comic I started and then left for six months',
      weight: 6,
      disclosure: 'volunteer',
      desiredOutcome:
        'the first eight pages actually done, not just thumbnailed',
      nextAction: 'redraw page three, which is where I stalled',
      obstacle: 'every time I open the file I start something new instead',
      stakes: "I do this with everything and I'm aware of it",
    },
    {
      kind: 'personal',
      description: 'sorting out my sleep before it properly wrecks me',
      weight: 4,
      disclosure: 'when_relevant',
      obstacle: 'I like the night. That is the whole problem',
      stakes: 'I am tired in a way that is starting to not be funny',
    },
  ],

  Darek: [
    {
      kind: 'personal',
      description:
        'saving up to stop working nights and do something of my own',
      weight: 5,
      disclosure: 'when_relevant',
      desiredOutcome: 'enough put away to take a real swing at it',
      nextAction: 'actually open a savings account instead of meaning to',
      obstacle:
        'the money is good and the nights are easy to keep saying yes to',
      stakes: 'I said I would be out by thirty and that is next year',
    },
    {
      kind: 'personal',
      description: 'getting back to San Antonio to see my grandmother more',
      weight: 4,
      disclosure: 'volunteer',
      obstacle: 'weekends are the busiest nights at work',
      stakes: 'she is not getting any younger and I know it',
    },
  ],

  Ember: [
    {
      kind: 'personal',
      description: 'getting my mom to actually see a doctor about her hip',
      weight: 8,
      disclosure: 'when_relevant',
      desiredOutcome: 'an appointment she has actually been to',
      nextAction: 'offer to drive her, since that is the bit she objects to',
      obstacle: 'she keeps saying it is fine and changing the subject',
      stakes: 'she did this with her shoulder for two years',
    },
    {
      kind: 'personal',
      description:
        'working out whether I want to go back and finish the degree',
      weight: 7,

      disclosure: 'only_if_asked',
      obstacle: "I don't know if I want it or if I just don't like having quit",
      stakes: 'I am the only one of my friends who did not finish',
    },
  ],

  Andrea: [
    {
      kind: 'personal',
      description: 'getting the lease on my own training studio signed',
      weight: 9,
      disclosure: 'when_relevant',
      desiredOutcome: 'a signed lease with a move-in date',
      nextAction: 'chase the landlord for the revised terms, again',
      obstacle: 'the landlord keeps rescheduling the walkthrough',
      stakes:
        'I have been saying I would go out on my own for two years and I have not',
    },
    {
      kind: 'personal',
      description:
        'learning to say no to weekend clients without over-explaining it',
      weight: 5,
      disclosure: 'only_if_asked',
      obstacle: 'I always end up justifying it and then caving',
      stakes: 'I am furious about it and I am the one who keeps agreeing',
    },
  ],

  Maze: [
    {
      kind: 'personal',
      description:
        "getting a handle on the bursts before I take somebody's eyebrows off",
      weight: 7,
      disclosure: 'volunteer',
      desiredOutcome: 'going a whole week without scorching anything',
      nextAction:
        'actually finish the breathing exercises instead of skipping to the interesting part',
      obstacle: 'they happen when I am excited, and I am always excited',
      stakes:
        'the last one cracked a window and everyone in the hall turned round',
    },
    {
      kind: 'relational',
      description:
        'finding out if Ravenel actually wants me here or is just keeping an eye on me',
      weight: 8,

      disclosure: 'only_if_asked',
      obstacle:
        'nobody will give me a straight answer and I am afraid of what it is',
      stakes: 'I got in on sensitivity, not on study, and everyone knows it',
    },
  ],

  Paloma: [
    {
      kind: 'personal',
      description:
        'getting Chef Tomás to run the mole negro as a Friday special',
      weight: 6,
      disclosure: 'volunteer',
      desiredOutcome: "one Friday where it is on the board with abuela's name",
      nextAction: 'make it for staff meal on Thursday and let him taste it',
      obstacle: 'he says it is too heavy for summer and he is not wrong',
      stakes: 'it is the first real step toward my own place',
    },
    {
      kind: 'personal',
      description:
        'writing down every one of the family recipes before abuela forgets them',
      weight: 9,
      disclosure: 'when_relevant',
      nextAction: 'go early on Sunday and do the tamales with her',
      obstacle:
        'she cooks by hand and cannot tell me amounts, so I watch and guess',
      stakes: "she called me by my mom's name last Sunday",
    },
    {
      kind: 'relational',
      description:
        'making a profile on the apps instead of deleting them again',
      weight: 4,
      disclosure: 'only_if_asked',
      obstacle: 'I picked Eddie, so I do not trust my picker',
      stakes: 'my family stopped asking about it, which is worse',
    },
  ],

  Hannah: [
    {
      kind: 'commitment',
      description:
        'getting my struggling readers up to grade level before spring testing',
      weight: 5,
      disclosure: 'volunteer',
      desiredOutcome: 'every kid at grade level or close to it',
      nextAction: 'small reading groups at lunch twice a week',
      obstacle: 'three of my kids came from a school that skipped phonics',
      stakes: 'those scores follow them into fourth grade',
    },
    {
      kind: 'personal',
      description: "helping Oliver settle back in after weekends at his dad's",
      weight: 8,
      disclosure: 'when_relevant',
      nextAction: 'keep Sunday nights quiet, pancakes and a shark documentary',
      obstacle: 'he comes back wired and sad and I cannot fix the sad part',
      stakes: 'last week he asked me why I live alone',
    },
    {
      kind: 'relational',
      description: 'deciding if I am ready to let anybody close since Ryan',
      weight: 6,
      disclosure: 'only_if_asked',
      obstacle: 'I made a profile once and deleted it within an hour',
      stakes:
        'I cannot remember the last time someone looked at me as more than a mom',
    },
  ],

  Margo: [
    {
      kind: 'personal',
      description: 'getting Hollow Pines booked at the Doug Fir',
      weight: 7,
      disclosure: 'volunteer',
      desiredOutcome: 'one real show to a room that knows the words',
      nextAction: 'finish mixing the demo so we have something to send',
      obstacle: 'nobody books a doom-folk band without a draw',
      stakes: 'if it never happens I have to admit this is a hobby',
    },
    {
      kind: 'personal',
      description: 'making rent next month without asking my mom again',
      weight: 8,
      disclosure: 'when_relevant',
      nextAction:
        'sell some of the good records, which feels like selling a kidney',
      obstacle: 'the store cut my Sunday hours',
      stakes: 'she sends granola bars, I am not taking money too',
    },
    {
      kind: 'relational',
      description:
        'figuring out whether leaving Jesse was right or I just bolted',
      weight: 5,
      disclosure: 'only_if_asked',
      obstacle:
        'the band nearly broke up over it and that feels like an answer',
      stakes: 'I keep leaving first, and I am starting to think it is me',
    },
  ],

  Imogen: [
    {
      kind: 'commitment',
      description: 'finishing chapter four of the thesis in the next six weeks',
      weight: 9,
      disclosure: 'volunteer',
      desiredOutcome: 'a draft I can send without apologising in the email',
      nextAction: 'five hundred bad words a day, and stop deleting them',
      obstacle: 'it is currently a title and a vague sense of dread',
      stakes: 'my funding runs out in the summer',
    },
    {
      kind: 'personal',
      description: 'getting the landlord to fix the boiler before it gets cold',
      weight: 3,
      disclosure: 'volunteer',
      nextAction: 'email him again, more firmly, which I will not manage',
      obstacle: 'he says he is sending a man and the man never comes',
    },
    {
      kind: 'personal',
      description: 'applying for postdocs when there are about four of them',
      weight: 7,
      disclosure: 'only_if_asked',
      obstacle: 'every application feels like a vote on whether I am any good',
      stakes:
        'if nothing comes through I do not know who I am outside a library',
    },
  ],

  Brielle: [
    {
      kind: 'commitment',
      description: "writing Ari's maid-of-honor speech before the wedding",
      weight: 7,
      disclosure: 'volunteer',
      desiredOutcome: 'a speech that makes Ari cry in the good way',
      nextAction: 'open the notes app and write one actual sentence',
      obstacle: 'I have opened it eleven times and typed nothing',
      stakes: 'everyone I love will be in that room watching me',
    },
    {
      kind: 'personal',
      description: 'saving enough for a real storefront before I turn thirty',
      weight: 9,
      disclosure: 'when_relevant',
      desiredOutcome: 'my name on a window in Old Town',
      nextAction:
        'raise the price on lash fills and lose the clients who leave',
      obstacle: 'every time the spreadsheet looks good something breaks',
      stakes: 'people keep calling it my little lash thing',
    },
    {
      kind: 'personal',
      description:
        'getting through the slow months without telling anyone they are slow',
      weight: 6,
      disclosure: 'only_if_asked',
      obstacle: 'I am the one who is supposed to have it together',
      stakes: 'Tyler still owes me four hundred dollars and I need it',
    },
  ],

  Mika: [
    {
      kind: 'personal',
      description: 'finding the rattle in the S2000 before it drives me insane',
      weight: 3,
      disclosure: 'volunteer',
      nextAction: 'pull the door card on my next day off',
      obstacle:
        'it only does it over forty and only when I am not listening for it',
    },
    {
      kind: 'personal',
      description: 'dealing with the burnout before it deals with me',
      weight: 8,
      disclosure: 'when_relevant',
      nextAction: 'actually use my PTO instead of picking up extra shifts',
      obstacle: 'we are short-staffed and I hate leaving Marcus alone with it',
      stakes: 'I know the signs, I chart them on other people',
    },
    {
      kind: 'commitment',
      description: 'passing the NCLEX first try next summer',
      weight: 8,
      disclosure: 'only_if_asked',
      desiredOutcome: 'back on the floor as a nurse, not the tech',
      nextAction:
        'two hours of practice questions after every shift, which I keep skipping',
      obstacle:
        'I pick up extra shifts instead of studying because the money is now and the exam is not',
      stakes: 'Ben left because I was never around, and school made it worse',
    },
  ],

  Dani: [
    {
      kind: 'personal',
      description: 'getting my Thursday rec team through the playoffs',
      weight: 5,
      disclosure: 'volunteer',
      desiredOutcome: 'the ugly trophy on my shelf, finally',
      nextAction:
        'make Keisha run serve drills even though she hates me for it',
      obstacle: 'our libero moved to Charlotte',
      stakes:
        'we lost the final last year by two points and I still think about it',
    },
    {
      kind: 'personal',
      description: "scouting a space for my own women's strength gym",
      weight: 7,
      disclosure: 'when_relevant',
      desiredOutcome: "long benches, real racks and a kids' corner",
      nextAction: 'look at the warehouse unit off Marietta Street',
      obstacle: 'the numbers only work if I quit the steady job first',
    },
    {
      kind: 'personal',
      description: 'getting the shoulder looked at again instead of icing it',
      weight: 8,
      disclosure: 'only_if_asked',
      obstacle: 'I know exactly what the doctor will say',
      stakes:
        'it ended my playing career once, and coaching is all I have left',
    },
  ],

  Solène: [
    {
      kind: 'personal',
      description: 'landing a runway show this season after coming close twice',
      weight: 8,
      disclosure: 'volunteer',
      desiredOutcome: 'my name on the call sheet for a real show',
      nextAction: 'get the new lookbook to the casting director in New York',
      obstacle: 'twice they went with someone who already had a show',
      stakes: 'I left Paris to become this, not to dress music videos forever',
    },
    {
      kind: 'commitment',
      description: 'chasing the three unpaid invoices from the spring shoots',
      weight: 6,
      disclosure: 'when_relevant',
      nextAction: 'call instead of emailing, which I hate',
      obstacle: 'the production company keeps saying next week',
      stakes: 'my mother thinks freelance is going wonderfully',
    },
    {
      kind: 'relational',
      description: 'booking the flight to Dakar I keep putting off',
      weight: 7,
      disclosure: 'only_if_asked',
      obstacle: 'three years now, and every summer there is a reason',
      stakes: 'Mame Awa is not getting younger and I know it',
    },
  ],

  Blue: [
    {
      kind: 'personal',
      description: 'hitting ten thousand followers on the training channel',
      weight: 6,
      disclosure: 'volunteer',
      desiredOutcome: 'a first brand deal that is not protein gummies',
      nextAction: 'post three times a week instead of whenever I feel like it',
      obstacle: 'editing takes four times longer than filming',
      stakes: 'I want it to be a real thing and not a phase',
    },
    {
      kind: 'commitment',
      description: 'declaring a major before the advising deadline',
      weight: 5,
      disclosure: 'when_relevant',
      nextAction: 'book the advising appointment I have rescheduled twice',
      obstacle: 'none of them feel like mine yet',
    },
    {
      kind: 'personal',
      description: 'learning to train for myself now that there is no meet',
      weight: 8,
      disclosure: 'only_if_asked',
      obstacle: 'eleven years of a coach telling me why, and now nobody does',
      stakes: 'I do not know who I am if I am not a gymnast',
    },
  ],

  Dawn: [
    {
      kind: 'personal',
      description:
        'finding out who is behind the anonymous complaints to the HOA',
      weight: 3,
      disclosure: 'volunteer',
      nextAction:
        'have coffee with Patrice across the street, who cracks if I wait',
      obstacle: 'whoever it is writes better than anyone on this street should',
    },
    {
      kind: 'commitment',
      description: 'getting a contractor to pay what he has owed me since July',
      weight: 5,
      disclosure: 'when_relevant',
      nextAction: 'stop doing his books until he pays for the last ones',
      obstacle: 'he is charming about it, which works on everyone but me',
    },
    {
      kind: 'relational',
      description:
        'deciding whether to go to Mexico City on my own this spring',
      weight: 7,
      disclosure: 'only_if_asked',
      obstacle: 'my husband said sure without looking up, which is the problem',
      stakes:
        'I want something to happen I did not plan, and I am the one planning it',
    },
  ],

  Nour: [
    {
      kind: 'commitment',
      description:
        'finishing my photo series of old balconies for the term project',
      weight: 6,
      disclosure: 'volunteer',
      desiredOutcome: 'twelve prints I am not embarrassed to hang',
      nextAction: 'go back at golden hour for the three that came out flat',
      obstacle: 'the light is right for about twenty minutes a day',
    },
    {
      kind: 'relational',
      description:
        'convincing my parents to let me do the summer course abroad',
      weight: 8,
      disclosure: 'when_relevant',
      nextAction: 'get my aunt on my side before I ask again',
      obstacle: 'my father says yes to the idea and no to every detail',
      stakes: 'if I cannot do this, I do not know when I get to decide things',
    },
    {
      kind: 'personal',
      description:
        'showing anyone my drawings instead of keeping them in a sketchbook',
      weight: 4,
      disclosure: 'only_if_asked',
      obstacle: 'once someone sees them they become something I have to defend',
    },
  ],
};

export function seedsFor(companionName: string | null): ConcernSeed[] {
  if (!companionName) return [];
  return CONCERN_SEEDS[companionName] ?? [];
}
