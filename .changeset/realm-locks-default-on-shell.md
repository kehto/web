---
"@kehto/shell": minor
---

The realm locks (`experimental.nestedContextLock` and `experimental.resourceHintLock`, the napplet iframe security policy) are now on by default in `prepareNappletSrcdoc`, `admitBrowserDocument` and `ShellBridge.observeFrame`. Both entry points scan the verified bytes for static frame and resource-hint markup themselves. Only an explicit `false` turns a lock off, and that logs a `[KEHTO_REALM_LOCK_OPT_OUT]` security warning once per lock per page. New exports: `resolveNappletRealmLocks`, `REALM_LOCK_OPT_OUT_WARNING_ID`, `ResolvedNappletRealmLocks`. Breaking: a napplet that ships a frame or a `dns-prefetch` / `preconnect` / `prerender` link is now refused unless the host opts out. See `KEHTO_REALM_LOCK_OPT_OUT` in docs/compatibility.md.
