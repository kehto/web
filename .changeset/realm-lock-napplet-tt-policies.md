---
"@kehto/shell": patch
"@kehto/paja": patch
---

The realm locks (`experimental.nestedContextLock` / `resourceHintLock`) no longer crash napplets that register their own Trusted Types policy. The locked CSP admits only `trusted-types default`, so Svelte 5's unguarded `trustedTypes.createPolicy('svelte-trusted-html', …)` threw at module load and the napplet never mounted. After registering `default`, the prelude now pins a stand-in `createPolicy` on `TrustedTypePolicyFactory.prototype` and the `trustedTypes` instance: for any name but `default` it returns a frozen policy whose `createHTML` / `createScript` / `createScriptURL` run the napplet's callback and return a plain string, so every sink write still passes through Kehto's `default` policy. The CSP directive is unchanged. A napplet policy's output is now a string (`trustedTypes.isHTML` is `false` for it), and a napplet policy named `default` is still refused. Paja picks this up through its bundled shell.
