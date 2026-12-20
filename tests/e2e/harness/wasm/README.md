# WASM projection browser test

This opt-in test exercises Kehto's browser binding for the WASM projection.
It runs a real Snake Scoreboard module from a trusted local
[napplet/wasm checkout](https://github.com/napplet/wasm). Use its matching
toolkit and guest. Keep the two checkouts separate.

1. In the toolkit checkout, install the Rust `wasm32-unknown-unknown` target
   and build the example with `node bin/napplet-wasm.mjs build examples/snake`.
2. In Kehto, run `pnpm install --frozen-lockfile`, `pnpm build` and
   `pnpm exec playwright install chromium`.
3. Run `pnpm test:wasm /path/to/wasm`. An optional second argument names a
   screenshot file, for example `/tmp/kehto-snake.png`.

The runner bundles the local toolkit with the built Kehto packages in memory.
It signs a copy of the metadata with a disposable test key and serves the
bundle and module on loopback. Chromium runs headless with audio muted and
requests confined to that origin. The test checks rejected signatures, altered
bytes, required and optional contracts, guest requests, rendered pixels,
keyboard input, a theme push and cleanup. A second signed test manifest adds
optional INC to the same module. The harness injects a subscription for that
instance, checks that incompatible topics never reach an earlier host peer,
sends binary data and verifies that one failed channel leaves another open.
No relay or wallet is needed.
