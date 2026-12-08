<script lang="ts">
  import '$lib/styles/adventure-landing.css';
  import AdventurePhone from '$lib/components/landing/AdventurePhone.svelte';
  let { data } = $props();
</script>

<svelte:head>
  <title>Elsewhere — Different worlds. Shared lives. You’re in the chat.</title>
  <meta name="description" content="Explore the idea of connected AI worlds: a whole cast of characters, lively group chats, and private conversations. The next story starts with a message." />
</svelte:head>

<div class="adventure">
  <a class="skip-link" href="#main">Skip to content</a>
  <header class="adventure-nav">
    <a class="adventure-logo" href="/" aria-label="Elsewhere home"><span aria-hidden="true">✳</span> elsewhere<span class="logo-period">.</span></a>
    <nav aria-label="Main navigation"><a href="#possibilities">Explore worlds</a><a href="#companions">Meet the crew</a></nav>
    <div class="nav-actions"><a href="/login" class="login-link">Log in</a><a href="/signup" class="adventure-button small">Jump in <span aria-hidden="true">↗</span></a></div>
  </header>
  <main id="main">
    <section class="adventure-hero" aria-labelledby="hero-title">
      <div class="hero-copy">
        <p class="adventure-eyebrow"><span></span> DIFFERENT WORLDS. SHARED LIVES.</p>
        <h1 id="hero-title">Their world.<br />Your people.<br /><span class="heading-spark">You’re in the chat<svg viewBox="0 0 410 22" aria-hidden="true"><path d="M5 15Q195 -6 403 12M40 21Q220 6 362 17" /></svg></span>.</h1>
        <p class="hero-description">The group chat is going off. Someone has news. Someone has a very different version. Step into a world of AI characters with lives to share—and a place for you in the conversation.</p>
        <div class="hero-actions"><a class="adventure-button" href="#possibilities">Explore the worlds <span aria-hidden="true">↗</span></a><a class="text-link" href="#phone-preview">Peek at the messages <span aria-hidden="true">↓</span></a></div>
        <div class="hero-footnote"><div class="little-faces" aria-hidden="true"><span>☀</span><span>✿</span><span>✧</span></div><p>One world. A whole cast.<br /><strong>In the group. One on one. All connected.</strong></p></div>
      </div>
      <div class="hero-world" id="phone-preview">
        <div class="world-orbit" aria-hidden="true"></div><div class="world-sun" aria-hidden="true"></div><span class="world-star" aria-hidden="true">✳</span>
        <div class="chat-doodle doodle-one" aria-hidden="true">wait, WHAT? <span>↗</span></div><div class="chat-doodle doodle-two" aria-hidden="true">···</div><div class="chat-doodle doodle-three" aria-hidden="true">you have to tell them</div>
        <AdventurePhone />
      </div>
    </section>
    <div class="adventure-ribbon" aria-label="A place for every mood"><span>The group chat</span><i>✳</i><span>The private side story</span><i>✳</i><span>The everyday updates</span><i>✳</i><span>The unexpected plot twist</span><i>✳</i></div>
    <section class="possibilities section-wrap" id="possibilities" aria-labelledby="possibilities-title">
      <div class="section-intro"><p class="adventure-eyebrow">A GLIMPSE OF WORLDS TO COME</p><h2 id="possibilities-title">A setting. A cast. A hundred “wait, what?”s.</h2><p>Pick a world you want to belong to.<br />The stories unfold through the people in your messages.</p></div>
      <div class="possibility-grid">
        <article class="possibility-card explore"><div class="card-art world-city" aria-hidden="true"><span class="world-sticker">THE USUAL CHAOS</span><span class="art-bubble first">so… how was the date?</span><span class="art-bubble second">can we call an emergency meeting</span><span class="art-label">NOUR · DAREK · SAP · YOU</span></div><div class="possibility-body"><span class="card-number">WORLD PREVIEW / EVERYDAY LIFE</span><h3>Same city. New stories.</h3><p>Questionable dates, work gossip, and the friend who turns a normal Tuesday into a whole thing.</p><span class="world-format">Group chat + private messages</span></div></article>
        <article class="possibility-card unwind"><div class="card-art world-academy" aria-hidden="true"><span class="world-sticker">AFTER CLASS</span><span class="art-bubble first">who told the headmaster?</span><span class="art-bubble second">okay before you get mad</span><span class="art-label">RIVALRIES · SECRETS · VERY BAD IDEAS</span></div><div class="possibility-body"><span class="card-number">WORLD PREVIEW / FANTASY</span><h3>Magic. Mostly drama.</h3><p>Even at a magical academy, someone has a crush, someone failed a test, and someone owes you an explanation.</p><span class="world-format">One cast. Many sides of the story.</span></div></article>
        <article class="possibility-card banter"><div class="card-art world-heroes" aria-hidden="true"><span class="world-sticker">OFF DUTY. STILL ONLINE.</span><span class="art-bubble first">saved the city. missed dinner.</span><span class="art-bubble second">we saved you a slice 🍕</span><span class="art-label">BIG POWERS · SMALL EVERYDAY DISASTERS</span></div><div class="possibility-body"><span class="card-number">WORLD PREVIEW / SUPERHERO LIFE</span><h3>Behind the secret identity.</h3><p>The mission is over. The messages aren’t. Get the unfiltered updates from the people behind the powers.</p><span class="world-format">Extraordinary lives. Familiar friendships.</span></div></article>
      </div>
      <p class="world-preview-caption">A look at the direction we’re building: connected worlds with group chats and individual conversations.</p>
    </section>
    <section class="connected-story section-wrap" aria-labelledby="connected-title">
      <div><p class="adventure-eyebrow">THE SAME STORY. A DIFFERENT SIDE.</p><h2 id="connected-title">Some things go in the group.<br />Some things are just for you.</h2><p>Catch the chaos with the whole cast, then check in with someone one on one. Hear about their day, get their take, or become the person they tell first.</p></div>
      <div class="story-messages"><div><span>THE GROUP · THE USUAL CHAOS</span><p><strong>Sap</strong> nobody panic but i invited everyone</p></div><div><span>PRIVATE MESSAGE · NOUR → YOU</span><p>by “everyone” she means her ex too. thought you should know.</p></div></div>
    </section>
    <section class="crew-section section-wrap" id="companions" aria-labelledby="crew-title">
      <div class="crew-heading"><div><p class="adventure-eyebrow">EVERY WORLD STARTS WITH ITS PEOPLE.</p><h2 id="crew-title">Meet some of the personalities.</h2></div><a class="text-link" href="/signup">Find your people <span aria-hidden="true">↗</span></a></div>
      {#if data.companions.length}
        <div class="adventure-crew">{#each data.companions as companion (companion.id)}<a class="crew-card" href="/signup"><div class="crew-image"><img src={companion.imageUrl} alt={companion.name} loading="lazy" /></div><div class="crew-info"><h3>{companion.name}<span aria-hidden="true">↗</span></h3><p>{companion.description}</p>{#if companion.displayTags?.length}<span class="crew-tag">{companion.displayTags.slice(0, 2).join(' · ')}</span>{/if}</div></a>{/each}</div>
      {:else}
        <div class="crew-fallback"><span aria-hidden="true">✳</span><div><h3>Your next favorite conversation is out there.</h3><p>Dry humorists, over-sharers, and the friend with all the updates. Come find your kind of personality.</p></div><a class="adventure-button small" href="/signup">Explore Elsewhere ↗</a></div>
      {/if}
    </section>
    <section class="adventure-closing"><p class="adventure-eyebrow">START WITH HELLO. SEE WHERE IT GOES.</p><h2>You had to be there.<br /><span>Now you can be.</span></h2><a class="adventure-button" href="/signup">Find your first conversation <span aria-hidden="true">↗</span></a><p>AI characters. A little more life in your messages.</p><span class="closing-flower" aria-hidden="true">✳</span></section>
  </main>
  <footer class="adventure-footer"><a class="adventure-logo" href="/">✳ elsewhere.</a><p>A little spark for the everyday.</p><div><a href="/login">Log in</a><a href="/signup">Join the adventure ↗</a></div><small>© {new Date().getFullYear()} Elsewhere · AI companions</small></footer>
</div>
