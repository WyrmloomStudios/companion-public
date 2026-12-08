<script lang="ts">
  import { page } from "$app/state";
  let { form } = $props();
</script>

<svelte:head>
  <title>Log in — Elsewhere</title>
</svelte:head>

<div class="auth-shell">
  <a href="/" class="auth-brand" aria-label="Elsewhere home">
    <svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <path
        d="M18 3C18 3 7 14 7 22.5C7 28.3 11.7 33 17.5 33C18 33 18.5 32.97 19 32.9C13.6 32.2 9.5 27.7 9.5 22.5C9.5 15.2 17 6.5 18 5.3C19 6.5 26.5 15.2 26.5 22.5C26.5 27.7 22.4 32.2 17 32.9C17.5 32.97 18 33 18.5 33C24.3 33 29 28.3 29 22.5C29 14 18 3 18 3Z"
        fill="url(#fg-login)"
      />
      <defs>
        <linearGradient id="fg-login" x1="18" y1="3" x2="18" y2="33">
          <stop stop-color="#F4A261" />
          <stop offset="1" stop-color="#E8734A" />
        </linearGradient>
      </defs>
    </svg>
    <span>Elsewhere</span>
  </a>

  <div class="auth-card">
    <h1>Welcome back</h1>
    <p class="auth-sub">Log in to continue to your companion.</p>

    {#if page.url.searchParams.get("registered")}
      <p class="auth-success">Account created. You can sign in now.</p>
    {/if}

    <form method="POST">
      {#if form?.error}
        <p class="auth-error">{form.error}</p>
      {/if}

      <div class="auth-field">
        <label for="login-email">Email</label>
        <input
          id="login-email"
          name="email"
          type="email"
          autocomplete="email"
          placeholder="you@example.com"
        />
      </div>

      <div class="auth-field">
        <label for="login-password">Password</label>
        <input
          id="login-password"
          name="password"
          type="password"
          autocomplete="current-password"
          placeholder="••••••••"
        />
      </div>

      <button type="submit" class="auth-submit">Log in</button>
    </form>

    <p class="auth-footer">
      New to Elsewhere?
      <a href="/signup">Request early access</a>
    </p>
  </div>
</div>
