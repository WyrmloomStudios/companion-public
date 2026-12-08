<script lang="ts">
  import "$lib/styles/auth.css";

  let { children } = $props();
</script>

<div class="auth-page">
  {@render children()}
</div>
