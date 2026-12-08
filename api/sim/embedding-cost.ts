import { DefaultEmbeddingFunction } from '@chroma-core/default-embed';

const TEXTS = [
  'Can you send me a selfie?',
  'What did you do today?',
  'I had a rough morning at work and I am still thinking about it.',
];

function watchTheLoop(): { worstMs: () => number; stop: () => void } {
  const EVERY = 10;
  let worst = 0;
  let last = Date.now();

  const timer = setInterval(() => {
    const now = Date.now();
    worst = Math.max(worst, now - last - EVERY);
    last = now;
  }, EVERY);

  return {
    worstMs: () => worst,
    stop: () => clearInterval(timer),
  };
}

async function main() {
  const embedder = new DefaultEmbeddingFunction();

  console.log('');
  console.log('Timing generate(), and watching the event loop while it runs.');
  console.log('');

  const loop = watchTheLoop();
  const times: number[] = [];

  for (let i = 0; i < 6; i += 1) {
    const started = Date.now();
    await embedder.generate(TEXTS);
    const took = Date.now() - started;
    times.push(took);

    console.log(
      `  call ${i + 1}: ${String(took).padStart(6)}ms` +
        (i === 0 ? '   (cold -- includes loading the model)' : ''),
    );
  }

  loop.stop();

  const warm = times.slice(1);
  const average = warm.reduce((a, b) => a + b, 0) / warm.length;

  console.log('');
  console.log(`  cold      : ${times[0]}ms`);
  console.log(`  warm mean : ${average.toFixed(0)}ms`);
  console.log('');
  console.log(`  worst event-loop stall: ${loop.worstMs()}ms`);
  console.log('');

  const stall = loop.worstMs();
  if (stall > 1000) {
    console.log('  Long enough to matter. A compression batch embeds many');
    console.log('  more strings than this, and the socket heartbeat has a');
    console.log('  30s budget it is now sharing.');
  } else if (stall > 100) {
    console.log('  Noticeable but not fatal for three short strings. Scale');
    console.log('  it by the size of a compression batch before deciding.');
  } else {
    console.log('  Not blocking meaningfully. The disconnects are something');
    console.log('  else, and the fix belongs elsewhere.');
  }

  console.log('At the sizes this actually runs at:');
  console.log('');

  for (const count of [1, 10, 30, 60]) {
    const batch = Array.from(
      { length: count },
      (_, i) => `${TEXTS[i % TEXTS.length]} (${i})`,
    );

    const watching = watchTheLoop();
    const started = Date.now();
    await embedder.generate(batch);
    const took = Date.now() - started;
    watching.stop();

    console.log(
      `  ${String(count).padStart(3)} strings: ${String(took).padStart(6)}ms` +
        `   worst stall ${String(watching.worstMs()).padStart(6)}ms`,
    );
  }

  console.log('');
  console.log('  socket.io pingTimeout is 30000ms, so ~100ms is not it.');
  console.log('  What this does show is a near-fixed cost per call, which');
  console.log('  is why a retrieval should pay it once rather than twice.');
  console.log('');
}

void main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
