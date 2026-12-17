import { compile } from 'svelte/compiler';
import { defineConfig } from 'vite';

/**
 * Compile `.svelte` files with the Svelte compiler itself, so the fixture depends on nothing but `svelte` and its
 * runtime is exactly the published one.
 */
const svelte = () => ({
  name: 'fixture-svelte-compile',
  transform(code, id) {
    if (!id.endsWith('.svelte')) return null;
    const { js } = compile(code, { filename: id, generate: 'client', css: 'injected' });
    return { code: js.code, map: js.map };
  },
});

export default defineConfig({
  plugins: [svelte()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    minify: true,
    lib: { entry: 'src/main.js', formats: ['es'], fileName: () => 'napplet.js' },
  },
});
