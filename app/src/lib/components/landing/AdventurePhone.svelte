<script lang="ts">
  import { onMount } from 'svelte';

  const scenes = [
    { label: 'Group chat', name: 'The usual chaos', initial: '✳', color: 'blue', status: 'EARTH · Nour, Darek, Sap + you', messages: [
      { text: 'nobody panic but i invited everyone', sender: 'Sap', me: false },
      { text: 'Your definition of everyone concerns me', sender: 'You', me: true },
      { text: 'i’m making more food. that’s not a question.', sender: 'Darek', me: false },
      { text: 'sap. did you invite your ex.', sender: 'Nour', me: false },
      { text: 'okay so SOME people can panic', sender: 'Sap', me: false },
    ] },
    { label: 'Nour → you', name: 'Nour', initial: 'N', color: 'blue', status: 'EARTH · Private conversation', messages: [
      { text: 'by everyone she means her ex too', sender: 'Nour', me: false },
      { text: 'I knew there was a plot twist', sender: 'You', me: true },
      { text: 'i’m getting there early. someone has to witness this.', sender: 'Nour', me: false },
      { text: 'Save me a seat?', sender: 'You', me: true },
      { text: 'already did. next to me, away from the drama. mostly.', sender: 'Nour', me: false },
    ] },
    { label: 'Darek → you', name: 'Darek', initial: 'D', color: 'yellow', status: 'EARTH · Private conversation', messages: [
      { text: 'so the quiet dinner is now a whole event', sender: 'Darek', me: false },
      { text: 'How are you holding up?', sender: 'You', me: true },
      { text: 'fine. doubled the recipe. hid the good snacks.', sender: 'Darek', me: false },
      { text: 'You’re the only prepared person here', sender: 'You', me: true },
      { text: 'don’t tell them. i have a reputation to maintain.', sender: 'Darek', me: false },
    ] },
  ];
  let selected = $state(0);
  let shown = $state(2);
  let paused = $state(false);
  let reducedMotion = $state(false);
  const scene = $derived(scenes[selected]);

  function selectScene(index: number) {
    selected = index;
    shown = reducedMotion || paused ? scenes[index].messages.length : 2;
  }

  onMount(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const syncMotion = () => {
      reducedMotion = preference.matches;
      if (reducedMotion) shown = scene.messages.length;
    };
    syncMotion();
    preference.addEventListener('change', syncMotion);
    const timer = window.setInterval(() => {
      if (!paused && !reducedMotion && !document.hidden && shown < scene.messages.length) shown += 1;
    }, 2200);
    return () => {
      window.clearInterval(timer);
      preference.removeEventListener('change', syncMotion);
    };
  });
</script>

<div class="phone-experience">
  <div class="floating-note note-map"><span aria-hidden="true">↗</span> The group has news.</div>
  <div class="phone" class:motion-paused={paused || reducedMotion}>
    <div class="phone-status" aria-hidden="true"><span>9:41</span><span class="phone-island"></span><span>▮▮▮ ▰</span></div>
    <div class="phone-heading"><span class="phone-back" aria-hidden="true">‹</span><span class="demo-avatar {scene.color}">{scene.initial}</span><div><strong>{scene.name}</strong><small><i></i>{scene.status}</small></div><span class="phone-menu" aria-hidden="true">···</span></div>
    <div class="phone-messages" aria-label="Example conversation with {scene.name}">
      <span class="demo-date">TODAY · ONE DINNER. SEVERAL PLOT TWISTS.</span>
      {#key selected}
        {#each scene.messages.slice(0, shown) as message, index}
          <div class="demo-message" class:sent={message.me} class:new-message={index >= 2}>{#if selected === 0 && !message.me}<strong class="message-sender">{message.sender}</strong>{/if}{message.text}</div>
        {/each}
      {/key}
      {#if shown < scene.messages.length}<div class="typing-indicator" aria-label="More example messages coming"><span></span><span></span><span></span></div>{/if}
    </div>
    <a class="phone-compose" href="/signup"><span>Your next story starts here</span><b aria-hidden="true">↑</b></a>
    <div class="phone-home" aria-hidden="true"></div>
  </div>
  <button class="floating-note note-message notification-preview" onclick={() => selectScene(selected === 1 ? 0 : 1)}><span class="note-icon" aria-hidden="true">{selected === 1 ? "✳" : "N"}</span><span><strong>{selected === 1 ? "Meanwhile, in the group…" : "Nour sent you a private message"}</strong><small>{selected === 1 ? "Sap: okay so SOME people can panic" : "there’s something i didn’t say in the group"}</small></span><span aria-hidden="true">↗</span></button>
  <div class="demo-controls"><div class="mood-options" role="group" aria-label="Choose an example conversation">{#each scenes as option, index}<button class:active={selected === index} aria-pressed={selected === index} onclick={() => selectScene(index)}>{option.label}</button>{/each}</div><button class="pause-demo" onclick={() => paused = !paused} aria-label={paused ? 'Resume message animation' : 'Pause message animation'} aria-pressed={paused}>{paused ? '▶' : 'Ⅱ'}</button></div>
  <p class="demo-caption">Worlds concept preview · Group + private AI conversations</p>
</div>
