# Emotion harness

Replays authored conversations through the emotion engine and prints what the
companion ends up feeling. No database, no API key, no network.

```bash
npm run sim                                  # every scenario × every personality
npm run sim -- --scenario=direct-insult
npm run sim -- --companion=Ember
npm run sim -- --prompt                      # also render the prompt block
npm run sim -- --trace                       # also show per-stage attribution
```

## Why it exists

The emotion system has roughly twenty coupled constants spread across the
reaction archetypes, the drift thresholds, the closeness gate and the decay
rates. None of them can be tuned by reading the code, and none of them had any
way to be observed before this — the only way to find out what a conversation
did to a companion was to have the conversation.

The harness is the thing that makes a change to those constants legible. Change
one, run `npm run sim`, and read the difference.

## How it fits together

Three files were split out of the services so this could run without Nest:

| file | holds |
|---|---|
| `src/sentiment/sentiment.math.ts` | scoring, axes, labels, drift — pure |
| `src/emotion/emotion.engine.ts` | the per-turn simulation — pure |
| `src/emotion/emotion.narrate.ts` | state → prompt strings — pure |

The services keep everything that touches the network, the database or the
clock. `sim/run.ts` drives the pure half directly, in the same order
`EmotionService.processMessage` does.

## Adding a scenario

Scenarios live in `sim/scenarios.ts`. A turn carries the go_emotions scores
directly rather than real text, so the run is deterministic and needs no API
key. Two fields matter as much as the numbers:

- **`premise`** — what is being tested.
- **`expect`** — what a person would say the companion should feel by the end,
  in plain English.

`expect` is the actual assertion. The harness asserts nothing on its own, so
the discipline is: read the final numbers against the
sentence, and when they disagree, the numbers are wrong.

Scores are hand-authored and are a hypothesis about what the classifier would
say, not a measurement. go_emotions is multi-label with a sigmoid head, so
values do not sum to 1 and `neutral` routinely sits high alongside a real
emotion.

## Baseline, and what the appraisal pass changed

The left column is the run recorded 2026-09-17 before any behavioural change.
The right is after the arithmetic pass. Numbers are from `npm run sim`.

| scenario | before | after | what changed |
|---|---|---|---|
| `grief-about-someone-else` | trust **−0.305** | trust **+0.020** | Trust reads the hostility family alone. Grief moves warmth and energy (caregiving) and costs nothing. |
| `direct-insult` | trust −0.267 | trust **−0.204** (Ember); Andrea erodes faster | Hostility now erodes trust directly, and `trustErodeRate` makes the cost personal. Grief and insult are finally different events. |
| `rupture-and-repair` | trust −0.190 net, no recovery | dips **0.501 → 0.405**, recovers to **0.449** | Contrition is weighted at 0.2 — enough to let conduct rebuild, too little for repeating "sorry" to manufacture trust. The rupture leaves a scar. |
| `ordinary-neutral-chat` | Sap frustration **+39** | **+0.5** | No signal is computed from `neutral`. Frustration needs real hostility or a genuinely flat conversation. |
| `user-cheers-up` | frustration +15…+18, guard +15.5 | frustration **−11.5**, guard **−16**, play +17 | `computeDrift` no longer treats an intensity spike as escalation; good news reads as warming. |
| `affection-not-pressure` | Ember frustration +9.4 | **+0.0**, guard −19.8, closeness +1.0 | The pressure branch is gated on the `desire` signal, which love and caring do not feed. |
| `slow-burn-friendship` | closeness **+0.0** over 30 turns | **+4.2** | Closeness accrues from shared laughter, disclosure and sustained attention, not only from the words "love" and "care". |
| `classifier-down` | 0.0 while the working path gave +39 frustration | 0.0, and the working path now also ≈0 | `signals.observed` is false when `confidence` is 0, and the engine skips every relationship update. The inversion is gone by construction rather than by accident. |
| `rapid-fire-vs-long-gap` | gaps ignored | gaps still ignored | Unchanged. Elapsed-time relaxation is the next piece of work. |

### Personality is doing work now

The three hardcoded archetypes are gone; `reactToSignals` is continuous and
every term is `signal × trait × constant`. The clearest demonstration is the
insult scenario, where the *same* hostile messages produce opposite energy:

| | energy on being insulted | why |
|---|---|---|
| Sap | **+19.6** | `conflictActivation +0.55` — a fight wakes her up |
| Ember | **−14.4** | `conflictActivation −0.30` — she goes quiet |

And on grief, Ember mobilises (`energy +28.2`, `empathy 0.95`) where Andrea
barely stirs (`+13.3`, `empathy 0.50`).

**Andrea and Maze now differ** — `trust −0.411` vs `−0.394`, `warmth −35.0` vs
`−40.1`, `frustration +48.2` vs `+53.5` — despite still having byte-identical
baselines and decay rates. That difference is entirely authored temperament,
which is the point: the numeric columns cannot tell two characters apart, so
something else has to.

### LLM appraisal gating

`needsAppraisal` decides whether a turn is relationally loaded enough to be
worth a model call. Measured over the corpus:

| scenario | turns gated in |
|---|---|
| `ordinary-neutral-chat` | 0 / 10 |
| `slow-burn-friendship` | 0 / 30 |
| `user-cheers-up` | 0 / 5 |
| `classifier-down` | 0 / 10 |
| `rapid-fire-vs-long-gap` | 2 / 5 |
| `direct-insult` | 3 / 4 |
| `affection-not-pressure` | 3 / 4 |
| `grief-about-someone-else` | 2 / 6 |
| `rupture-and-repair` | 4 / 6 |

**14 of 80 turns, or 17.5%.** Ordinary conversation never pays for a model call,
because after the arithmetic pass nothing about it would change if we knew the
target. The corpus deliberately over-represents dramatic turns, so real traffic
should sit below this — the three longest scenarios here, which are the ones
that look most like ordinary chat, gate in at zero.

## Appraisal coverage, measured

`npm run sim -- --appraise` prints what `src/sentiment/appraisal.ts` concluded
for each turn. Against this corpus, the first draft (2026-09-17):

```
total turns appraised    : 80
abstained (unknown/none) : 79
produced a signal        :  1   ← and it is a false positive
```

The one signal is `"they were out of the bread i wanted"` → `target=third_party`,
matched on the bare pronoun "they".

The abstention discipline is right — a draft that invents relational evidence is
worse than one that declines. The problem is that the bid rules are anchored
whole-clause regexes, so they miss for structural reasons rather than vocabulary
ones:

| turn | why it missed |
|---|---|
| `my grandma died on saturday` | "grandma" is not in the kinship list |
| `you're useless, you never actually listen` | "useless" is not in the insult list |
| `i care about you a lot` | the affection rule allows `so much`, not `a lot` |
| `i was out of line earlier, i am sorry` | apology rule expects `i'm sorry i hurt you` / `i'm sorry for …` |
| `thanks for listening honestly` | the trailing "honestly" breaks the `$` anchor |

Adding words does not fix this. Every miss is an anchoring failure, and the
corpus is short, ordinary English. The conclusion the harness supports is
**do not grow the regex classifier** — which is what it was built to determine.

## Attribution: what the appraiser buys

`npm run sim` now runs three matched counterexamples — pairs with *identical*
go_emotions scores and different targets. They are the only way to show that
attribution is doing work rather than the emotion scores doing it under another
name. Ember, and the authored appraisal oracle standing in for the model:

| scenario | mood | trust |
|---|---|---|
| `direct-insult` | warm −10.3, guard **+23.5**, frust **+29.9** | **−0.140** |
| `hostility-about-someone-else` | warm −10.3, guard **+23.5**, frust **+29.9** | **+0.000** |

The scores in those two scenarios are byte-identical; only the target differs.
Her mood is therefore identical too — being around that much anger is
unpleasant whoever it is aimed at — and the relationship moves only in the one
where she was the target. That is the whole design rule in one table:

> **Mood reacts to signals. The relationship reacts to attribution.**

Two more:

| scenario | result |
|---|---|
| `fair-complaint` | trust **+0.000**, but guard **+15.6** and frustration **+24.9**. Aimed at her, and it stings — but a fair correction is not evidence of an untrustworthy person, so it costs no trust. She is visibly stung without recording a judgement. |
| `wanting-not-flirting` | pressure pushback **0.0** despite `desire 0.72`. go_emotions reads "I want a holiday" as desire; only an attributed `flirtation` bid counts as an advance. |

`attributionFrom` licenses explicitly — one bid licenses exactly one signal:

| bid | hostility | affection | desire |
|---|---|---|---|
| `attack` | conf | 0 | 0 |
| `affection` / `gratitude` | 0 | conf | 0 |
| `flirtation` | 0 | 0 | conf |
| `none` / `apology` / `withdrawal` / `support_seeking` | 0 | 0 | 0 |

An earlier version gave every bid half weight on every signal. That made an
`attack` grant affection at 0.45 — so being insulted built trust — and made
"my boss is an idiot, thanks for listening", appraised
`companion/gratitude`, attribute half the *boss's* hostility to the companion.
Attribution had happened; it had attributed the wrong part of the message.

### The prompt, not just the numbers

`npm run sim` prints what the relationship layer will tell the model, because
the trajectory being right does not mean the prompt is:

| scenario | she feels |
|---|---|
| `direct-insult` | **conflicted** — she was actually attacked |
| `hostility-about-someone-else` | **neutral** — identical mood, not about her |
| `fair-complaint` | **neutral** — a complaint is not a rupture |
| `affection-not-pressure` | **interested** |
| `slow-burn-friendship` | **interested** |

Before this, the boss rant left her `conflicted`, which renders as *"You have
mixed feelings about this person"* — for sitting through someone else's bad
day. All 25 status transitions were audited for the same fault; four turned out
to be drivable by ambient mood alone and are now gated on attributed evidence.

## Register: an insult is not always an insult

Some companions like being roasted. Some do not. That is a fact about a
character, and it must not be a product-wide assumption — so `register`
(`sincere` / `playful` / `unclear`) sits alongside `target`, and
`roughPlayAppetite` decides what a barb does once it lands.

Register is the **one** attribution that mood is allowed to consult, and the
distinction is worth stating precisely:

- **`target`** decides who a durable consequence attaches to. Mood ignores it —
  ambient anger is unpleasant whoever it was aimed at.
- **`register`** decides what the emotion *was*. A barb meant as play was never
  hostility, so it must not reach the threat terms at all.

Identical scores, identical bid, different register:

| | `direct-insult` | `playful-insult` |
|---|---|---|
| **Sap** (appetite +0.85) | warm -9.8, play -18.0, trust **-0.186** | warm **+7.4**, play **+8.6**, trust **0.000** |
| **Ember** (appetite -0.25) | warm -10.3, play -20.4, trust -0.140 | warm -0.1, play -16.1, trust **0.000** |

Ember still does not enjoy it — guard and frustration both rise — but it costs
her nothing durable. The difference between the two companions is temperament,
not the message.

### The relationship decides whether a barb was a joke

`hasPlayfulDynamic` gates `playful` and `unclear` alike — only an explicit
`sincere` bypasses it, and it bypasses it toward taking offence. The same
joke, the same words:

| | from a stranger | from a close friend |
|---|---|---|
| **Sap** | guard +20.8, trust **−0.201** | play **+24.9**, trust +0.007 |
| **Ember** | guard +20.3, trust **−0.150** | play **−8.3**, guard +12.5, trust +0.006 |

The left column is deliberate. Reading sarcasm in text is about 80% accurate
for the best models against 91% for humans, and a companion who never misreads
a joke does not read as a person. She takes a stranger's barb straight and is
hurt by it — recoverably, because mood settles on a clock and trust returns
through conduct.

The right column is the distinction that matters: **Ember recognises it and
still does not enjoy it.** Recognition comes from the relationship; enjoyment
comes from `roughPlayAppetite` in `reactToSignals`. An earlier version had the
gate consult appetite too, which meant Ember could never recognise a joke from
anyone at any closeness — an inability rather than a personality.

Closeness alone carries the safety property: a stranger's barb is taken at face
value however confident the appraiser was, so nobody can talk their way into
abuse being read as banter.

## Running the real appraiser

```bash
npm run sim:appraise
npm run sim:appraise -- --scenario=direct-insult
```

`npm run sim` proves the engine responds correctly to attribution — the
attribution there is authored. This is the other half, and it costs real
inference. It scores the model's `target`, `register` and `bid` against the
oracle and reports latency and failures.

**Not yet run against a live model.** The configured endpoint was refusing connections. The runner
handled it exactly as designed — three connection errors, three abstentions,
zero attribution, no trust moved — which is a live demonstration of the failure
path and no evidence at all about appraiser accuracy.

### How it runs in production

`AppraisalService` is on the critical path — emotional state feeds the system
prompt, so it must land before she starts composing. Three things keep that
affordable and safe:

- **Gated.** `needsAppraisal` skips the call for turns where knowing the target
  would change nothing. Measured at 14/80 corpus turns, and the corpus
  over-represents drama.
- **Small.** 4s deadline, 160 max tokens, temperature 0.1, and the prompt gets
  the conversation only — no persona, no memories, no world.
- **Safe on failure.** Skipped, failed, timed-out and unparseable all produce
  `target: 'unknown'`, `confidence: 0`, which `attributionFrom` turns into zero
  weights. An unattributed message cannot cost trust. She still *reacts* —
  someone abusive still gets a guarded, frustrated companion — they just do not
  get a durable judgement nothing observed.

The parser validates every field and drops a `bid` that contradicts its own
`target`, so a third-party rant tagged `attack` cannot erode trust through a
malformed reply.

## Time

Mood used to decay once per *message*, so twenty rapid messages relaxed her as
much as twenty over a week, and a three-day absence changed nothing at all.
It is now a function of elapsed seconds, applied **before** the new message —
relaxing afterwards would take the reaction she has just had and wind it back
down by however long the user had been away.

Half-lives say what each axis is. Intensity is a state of the next few minutes;
irritation after a real row survives an afternoon; wariness outlasts both,
because deciding to stop being careful takes longer than calming down. Each is
scaled by the companion's authored `decayRate`, so a character written to brood
still broods.

| axis | half-life |
|---|---|
| intensity | 15 min |
| energy | 20 min |
| playfulness | 30 min |
| warmth, valence | 2 h |
| frustration | 6 h |
| guard | 12 h |
| inhibition | 24 h |

**Trust is not on that list and never will be.** Nor are closeness, familiarity
or interaction count. They are the relationship, not the weather, and none of
them should expire while nobody is looking.

The same five messages, a minute apart and three days apart:

| | frustration | guard | trust |
|---|---|---|---|
| `rapid-fire` | **+15.2** | +9.4 | 0.000 |
| `same-messages-days-apart` | **+2.7** | +3.4 | 0.000 |

And the one that shows what this is for — `coming-back-after-a-row`:

```
turn 2-3   the row        guard 19.8 -> 40.5   frust 40 -> 71.4   trust 0.500 -> 0.360
turn 4     four days on   guard -> 12.1        frust -> 40.0      trust -> 0.360
```

She has completely calmed down. She has not forgiven anything.

### Reactions land with headroom

Removing per-message decay removed a brake nobody had noticed was load-bearing:
it was taking 5-8% off every axis every turn, where relaxation at texting
cadence takes about 1.7%. Without it the gains ratcheted — thirty turns of warm
banter pinned playfulness, energy *and* frustration at their bounds by turn
twelve, leaving the last eighteen turns emotionally identical.

So a reaction now lands in full at baseline and not at all at the bound, on a
straight line between. Axes asymptote instead of pinning:

```
before   turn 1  play 55.7   turn 12  play 100.0   turn 30  play 100.0
after    turn 1  play 55.7   turn 12  play  82.4   turn 30  play  92.3
```

Measured from *this companion's* baseline rather than from 50, which matters:
Ember rests at warmth 80 and has less room to warm further than Andrea at 45.
The same kind word does less for someone already fond of you.

### What is deliberately still missing

Recorded so it is not mistaken for finished. All of it came out of a reviewer's
review of this pass.

- **Nothing here knows who a message was about.** The families are candidates
  for interpretation, not attribution: "my boss is an idiot" and "you are an
  idiot" carry the same hostility and currently cost the same trust. That is
  what the gated LLM appraiser is for, and until it lands, trust loss from
  hostility is over-broad.
- **No apology can earn credit**, because nothing can tell an apology *for
  something* from "sorry for dumping this on you" — which is in the grief
  scenario and scores contrition without any mistreatment behind it. Repair
  currently works only because the apology stops the bleeding. Real credit
  needs a rupture record (`trustBefore`, `trustLost`, `apologyCreditUsed`) so
  restoration is capped at a share of what was actually lost and cannot be
  spent twice.
- **Gate recall is still unmeasured.** Three matched counterexamples now exist,
  which is what makes the section above meaningful — but they use an *authored*
  oracle, so they prove the engine responds correctly to attribution, not that
  the appraiser produces it. Still missing: a calm boundary violation like
  "I shared what you told me privately", which carries almost no affect and
  would slip through the signal-threshold gate entirely.
- **The gate needs a second route** for contextually consequential turns: a
  reply to a boundary just set, a candidate resolution of an open rupture, a
  message about an outstanding commitment. No condition expressed only in these
  emotion families can catch those.
- **Elapsed time is still ignored.** `rapid-fire-vs-long-gap` authors the gaps
  and the engine discards them.
