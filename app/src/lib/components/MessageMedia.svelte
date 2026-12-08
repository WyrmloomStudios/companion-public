<script lang="ts">
  import { embedSrc, formatBytes, hostOf, type MediaAttachment } from "$lib/chat/media";

  let { attachments }: { attachments: MediaAttachment[] } = $props();
</script>

<div class="msg-media">
  {#each attachments as att, index (att.id ?? `${att.url}-${index}`)}
    {#if att.kind === "link"}
      {@const src = embedSrc(att)}
      {#if src}
        <iframe
          class="media-embed"
          class:media-embed-audio={att.provider !== "youtube"}
          {src}
          title={att.title ?? att.name}
          loading="lazy"
          allow="autoplay; encrypted-media; picture-in-picture"
          allowfullscreen
          referrerpolicy="strict-origin-when-cross-origin"
          sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation allow-forms"
        ></iframe>
      {:else}
        <a class="link-card" href={att.url} target="_blank" rel="noopener noreferrer">
          {#if att.thumbnail}
            <img class="link-card-thumb" src={att.thumbnail} alt="" loading="lazy" />
          {/if}
          <span class="link-card-text">
            <span class="link-card-title">{att.title ?? att.name}</span>
            <span class="link-card-host">{hostOf(att.url)}</span>
          </span>
        </a>
      {/if}
    {:else if att.isImage}
      <a class="media-frame" href={att.url} target="_blank" rel="noopener noreferrer">
        <img src={att.url} alt={att.name} loading="lazy" />
      </a>
    {:else if att.isVideo}
      <!-- svelte-ignore a11y_media_has_caption -->
      <video class="media-frame" src={att.url} controls playsinline preload="metadata" aria-label={att.name}></video>
    {:else}
      <a href={att.url} download={att.name} class="media-file">
        <span aria-hidden="true">📎</span> {att.name} ({formatBytes(att.size)})
      </a>
    {/if}
  {/each}
</div>
