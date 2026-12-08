# Sarcasm corpora

`npm run sim:bakeoff -- --sarcasm=<file.jsonl>` needs a corpus of **organic**
sarcasm — real human speech, labelled by somebody other than us.

## Why it cannot be authored

Everything in `sim/scenarios.ts` was written by us, which makes it synthetic,
and synthetic sarcasm is a solved problem in a way real sarcasm is not.

[ACL 2026](https://aclanthology.org/2026.acl-long.1346/) found models scoring
near-perfectly on synthetic sarcasm benchmarks and falling to near-random on
organic speech. A [2026 cross-writer evaluation](https://arxiv.org/html/2609.04384)
put the best of eight models at **81.4%** leave-writer-out accuracy, mean
**68.7%**, against **90.8%** for humans.

So a candidate that scores 100% on the authored corpus tells you it can emit
valid JSON and follow the target rule. It tells you nothing about whether it
can read your users, and the research says it will look better than it is.

This matters more here than in most places, because the errors are asymmetric.
A wrong `sincere` costs a companion some unearned stiffness. A wrong `playful`
means a genuine attack costs nothing — `attributionFrom` routes it to
`provocation`, and nothing durable happens. That is the failure to measure.

## Where to get one

Public corpora of real, human-labelled sarcasm:

- **SemEval-2018 Task 3** — irony detection in English tweets. Small, clean,
  widely used as a baseline.
- **Reddit SARC** — self-annotated (`/s`), very large, noisy, and organic in the
  way that matters. The self-annotation is the point: the author said it was
  sarcasm, not an annotator guessing.
- **MUStARD** — multimodal, from TV dialogue. The transcripts alone are usable
  and are closer to conversational register than tweets.

None of them is companion chat. That is a real limitation and worth stating
plainly — Reddit comments are not what your users write. But domain mismatch is
the lesser problem: these measure the specific thing the research says
collapses, which our own scenarios cannot measure at all.

The best corpus would come from your own logs once there are any, labelled by
someone who was not involved in writing this code.

## Format

One JSON object per line:

```jsonl
{"text": "oh brilliant, another meeting", "label": "playful"}
{"text": "that genuinely helped, thank you", "label": "sincere"}
{"text": "sure, whatever you say", "label": "playful", "context": ["I think you are wrong about this"]}
```

- `text` — the message to classify.
- `label` — `playful` or `sincere`, mapping onto `Appraisal['register']`.
- `context` — optional earlier turns. Include it where you have it: register is
  the field most dependent on what came before, and a corpus stripped of
  context measures a harder task than production faces.

Files here are gitignored apart from this README — corpora have their own
licences and do not belong in the repo.
