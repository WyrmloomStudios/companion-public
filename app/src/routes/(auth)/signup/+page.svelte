<script lang="ts">
  let { form } = $props();

  const TIMEZONES = [
    { label: "UTC", value: "UTC" },
    { label: "US — Eastern (New York)", value: "America/New_York" },
    { label: "US — Central (Chicago)", value: "America/Chicago" },
    { label: "US — Mountain (Denver)", value: "America/Denver" },
    { label: "US — Pacific (Los Angeles)", value: "America/Los_Angeles" },
    { label: "US — Alaska", value: "America/Anchorage" },
    { label: "US — Hawaii", value: "Pacific/Honolulu" },
    { label: "Canada — Atlantic", value: "America/Halifax" },
    { label: "Canada — Toronto", value: "America/Toronto" },
    { label: "Canada — Vancouver", value: "America/Vancouver" },
    { label: "UK — London", value: "Europe/London" },
    { label: "Europe — Paris / Berlin", value: "Europe/Paris" },
    { label: "Europe — Helsinki", value: "Europe/Helsinki" },
    { label: "Europe — Moscow", value: "Europe/Moscow" },
    { label: "Asia — Dubai", value: "Asia/Dubai" },
    { label: "Asia — Kolkata", value: "Asia/Kolkata" },
    { label: "Asia — Bangkok", value: "Asia/Bangkok" },
    { label: "Asia — Singapore", value: "Asia/Singapore" },
    { label: "Asia — Tokyo", value: "Asia/Tokyo" },
    { label: "Asia — Seoul", value: "Asia/Seoul" },
    { label: "Asia — Shanghai", value: "Asia/Shanghai" },
    { label: "Australia — Sydney", value: "Australia/Sydney" },
    { label: "Australia — Perth", value: "Australia/Perth" },
    { label: "New Zealand", value: "Pacific/Auckland" },
    { label: "Brazil — São Paulo", value: "America/Sao_Paulo" },
    { label: "Argentina — Buenos Aires", value: "America/Argentina/Buenos_Aires" },
    { label: "Mexico — Mexico City", value: "America/Mexico_City" },
    { label: "South Africa — Johannesburg", value: "Africa/Johannesburg" },
    { label: "Nigeria — Lagos", value: "Africa/Lagos" },
    { label: "Egypt — Cairo", value: "Africa/Cairo" },
  ];

  const detected = typeof Intl !== "undefined"
    ? Intl.DateTimeFormat().resolvedOptions().timeZone
    : "UTC";

  const defaultTz = TIMEZONES.find((tz) => tz.value === detected)?.value ?? "UTC";
  let timezone = $state(defaultTz);
</script>

<svelte:head>
  <title>Early access — Elsewhere</title>
</svelte:head>

<div class="auth-shell">
  <a href="/" class="auth-brand" aria-label="Elsewhere home">
    <svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <path
        d="M18 3C18 3 7 14 7 22.5C7 28.3 11.7 33 17.5 33C18 33 18.5 32.97 19 32.9C13.6 32.2 9.5 27.7 9.5 22.5C9.5 15.2 17 6.5 18 5.3C19 6.5 26.5 15.2 26.5 22.5C26.5 27.7 22.4 32.2 17 32.9C17.5 32.97 18 33 18.5 33C24.3 33 29 28.3 29 22.5C29 14 18 3 18 3Z"
        fill="url(#fg-signup)"
      />
      <defs>
        <linearGradient id="fg-signup" x1="18" y1="3" x2="18" y2="33">
          <stop stop-color="#F4A261" />
          <stop offset="1" stop-color="#E8734A" />
        </linearGradient>
      </defs>
    </svg>
    <span>Elsewhere</span>
  </a>

  <div class="auth-card">
    <h1>Early access</h1>
    <p class="auth-sub">
      Create your account. No credit card required. Elsewhere's companions are AI — the conversations are
      generated, not human.
    </p>

    <form method="POST">
      {#if form?.error}
        <p class="auth-error">{form.error}</p>
      {/if}

      <div class="auth-field">
        <label for="signup-email">Email</label>
        <input
          id="signup-email"
          name="email"
          type="email"
          autocomplete="email"
          placeholder="you@example.com"
        />
      </div>

      <div class="auth-field">
        <label for="signup-password">Password</label>
        <input
          id="signup-password"
          name="password"
          type="password"
          autocomplete="new-password"
          placeholder="At least 8 characters"
        />
      </div>

      <div class="auth-field">
        <label for="signup-confirm">Confirm password</label>
        <input
          id="signup-confirm"
          name="confirmPassword"
          type="password"
          autocomplete="new-password"
          placeholder="Repeat password"
        />
      </div>

      <div class="auth-field">
        <label for="signup-invite">Invite code</label>
        <input
          id="signup-invite"
          name="inviteCode"
          type="text"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          placeholder="From whoever invited you"
        />
      </div>

      <div class="auth-field">
        <label for="signup-timezone">Your timezone</label>
        <select id="signup-timezone" name="timezone" bind:value={timezone}>
          {#each TIMEZONES as tz}
            <option value={tz.value}>{tz.label}</option>
          {/each}
        </select>
      </div>

      <button type="submit" class="auth-submit">Create account</button>
    </form>

    <p class="auth-footer">
      Already have an account?
      <a href="/login">Log in</a>
    </p>
  </div>
</div>
