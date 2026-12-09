<script>
  let count = $state(0);
  const markup = '<em id="html-block">rendered through {@html}</em>';
</script>

<main id="svelte-root" data-count={count}>
  <h1>Svelte {count}</h1>
  <button id="increment" onclick={() => count++}>increment</button>
  {@html markup}
</main>
