# Experimental namespace

Kehto's **experimental namespace** is a convention for opinionated host
policies that are not part of the NIP-5D baseline. It lets Kehto explore
solutions without imposing them on downstream consumers.

## Rules of the convention

- **Off by default, until it graduates.** A new policy starts off, so enabling
  it is a deliberate host choice. A policy that protects users from untrusted
  napplets can **graduate to on by default** (see below): it then keeps its key,
  only an explicit `false` turns it off, and the opt-out is loudly warned.
- **Namespaced.** Policies live under an `experimental` options object
  (`NappletExperimentalOptions` in `@kehto/shell`, surfaced on
  `prepareNappletSrcdoc`/`NappletSrcdocOptions` and on Paja's host config), each
  a named boolean key.
- **Unstable.** An experimental policy may change behavior or be removed without
  a major version bump. Hosts should treat it as provisional.
- **Documented cost.** Each policy documents what it changes and what it may
  break, because experimental policies are opinionated by design.
- **Tracked.** A policy that changes the napplet execution contract records a
  `docs/compatibility.md` entry describing the contract change and when it
  applies.

## Not the same as NAP `x-` extensions

The NAP `x-` extensions (`ShellAdapter.extensions`) are experimental *protocol
domains* a napplet negotiates and calls. The experimental namespace is for host
*hardening and behavior policies* that a napplet does not speak to and cannot
negotiate. Keep the two separate: a new protocol capability is an `x-` NAP; a new
opinionated host policy is an experimental flag.

## Realm locks are on by default

The two realm locks, `nestedContextLock` and `resourceHintLock` (together, the
napplet iframe security policy), have graduated: they are **on by default** in
`@kehto/shell` (`prepareNappletSrcdoc`, `admitBrowserDocument`, `observeFrame`)
and in Paja. A napplet is untrusted code, and without them it can mint a fresh
realm outside its CSP, or make the browser contact a host of its choosing, and
exfiltrate private data.

Opting out is possible but loud:

- `@kehto/shell`: set the flag to `false`. Each opted-out lock logs
  `[KEHTO_REALM_LOCK_OPT_OUT] SECURITY: …` once per page, naming what the
  napplet can now do and how to restore the default.
- Paja: `--nested-context-lock off` or `auto` (or the config key, or the
  Security sidebar) prints `[KEHTO_PAJA_FRAME_LOCK_WEAKENED] SECURITY WARNING: …`
  on the CLI and in the host console, and shows it as an alert in the sidebar.

Opt out only for a napplet you fully trust, for example one built on a framework
that cannot run under Trusted Types (Angular). See `KEHTO_REALM_LOCK_OPT_OUT` in
[compatibility](../compatibility.md).

## Current policies

| Flag | Default | Package(s) | What it does | Cost |
|------|---------|------------|--------------|------|
| `nestedContextLock` | **on** | `@kehto/shell`, `@kehto/paja` | Prevents a napplet from creating any nested browsing context (iframe/frame/object/embed/…): a Trusted Types `default` policy plus pinned element factories reject frame elements in the realm, and the host rejects static frame markup before load. See [NIP-5D conformance](./NIP-5D-CONFORMANCE.md#nested-browsing-contexts). | Requires Trusted Types in the napplet CSP (`NIP5D_TRUSTED_TYPES_REQUIRED` in [compatibility](../compatibility.md)); a napplet's own Trusted Types policy (Svelte 5 registers one) gets a pinned stand-in whose output is a plain string, so it still loads and its output is checked by the `default` policy (`trustedTypes.isHTML` reports `false` for it), but its own policy named `default` is refused; a string sink carrying a literal frame-tag token is rejected even in text or an attribute. |
| `resourceHintLock` | **on** | `@kehto/shell`, `@kehto/paja` | Prevents a napplet from adding `<link rel="dns-prefetch" \| "preconnect" \| "prerender">`, which browsers act on outside the napplet CSP: the shared Trusted Types `default` policy and pinned `rel` / `relList` / attribute writers reject those relations, `XSLTProcessor` is removed, and the host rejects static hint markup before load. Paja turns it on whenever `nestedContextLock` resolves on. See [NIP-5D conformance](./NIP-5D-CONFORMANCE.md#resource-hints). | Same Trusted Types requirement as `nestedContextLock`; refuses napplets whose own markup ships a hint link; a `document.write` chunk with an unmatched `<` is rejected, even in plain text; `DOMParser` results holding a hint link throw; canonical relations (`stylesheet`, `icon`, …) are unaffected. |
| `runtimePlacement` | `'main'` (off) | `@kehto/shell` | `createShellBridge(hooks, { experimental: { runtimePlacement: 'worker' } })` moves napplet ports, routing, ACL, INC and worker-capable services into a runtime worker; frames, `napplet.hello` and the NIP-5D frame checks stay on the main thread ([kehto/web#568](https://github.com/kehto/web/issues/568), see the [shell package doc](../packages/shell.md#runtime-placement-experimental)). | `bridge.runtime` throws `[KEHTO_RUNTIME_IN_WORKER]`; main-thread `permissions`, `legacyFirewall` and `filterNappletMessage` must come from a worker setup module or the bridge refuses to start; sync host hooks read a pushed copy; nested-context checks run per activity batch; the host page CSP needs `worker-src` for the worker URL. Paja does not use it yet. |
| `servicePlacement` | `'runtime'` (off) | `@kehto/shell` | `servicePlacement: { relay: 'worker' }` with `runtimePlacement: 'worker'` runs a service in its own dedicated worker, reached from the runtime worker over an ordered link; `bridge.attachMediaPort` hands an `AudioWorkletNode.port` to a worker ([kehto/web#568](https://github.com/kehto/web/issues/568) phase 2, see the [shell package doc](../packages/shell.md#service-placement-experimental)). | Needs a `serviceWorkers[name]` module or bundled worker; invalid or conflicting placements throw; a service worker that fails to start stops the runtime worker; in the service worker `hasCapability` returns `false` and `authorizeOperation` is absent; a failed service worker ends relay work with `relay service unavailable`. |

## Setting a policy

### In `@kehto/shell` (library embedders)

`prepareNappletSrcdoc` takes a boolean per flag. The realm locks need nothing:

```ts
// Locked: the default. Throws if the verified bytes declare a frame or a hint link.
const srcdoc = prepareNappletSrcdoc(verifiedHtml, { domains });

// Opted out, for a napplet you fully trust. Logs [KEHTO_REALM_LOCK_OPT_OUT].
const unlocked = prepareNappletSrcdoc(verifiedHtml, {
  domains,
  experimental: { nestedContextLock: false, resourceHintLock: false },
});
```

While a lock is on, `prepareNappletSrcdoc` and `admitBrowserDocument` scan the
verified bytes themselves (`assertNappletHasNoFrame`,
`assertNappletHasNoResourceHint`); call those first if you want the error before
any other work. Opting out lifts only the prevention: `bridge.observeFrame`
always revokes a napplet that holds a child frame, because NIP-5D requires that
detection (nostr-protocol/nips#2303 at `a3b2cfbe`).

### In Paja (developers)

Paja is the usual place a developer turns a policy on or off, so its setting is
a tri-state rather than a bare boolean:

| Value | Behavior |
|-------|----------|
| `on` (default) | Always apply the lock. |
| `off` | Never apply it. Unsafe: warned on the CLI, in the console and in the sidebar. |
| `auto` | Apply it only to a napplet granted a **privacy-sensitive** NAP domain. Unsafe for every other napplet: warned the same way. |

Privacy-sensitive domains today: **`dm`** (NAP-DM — decrypted direct messages).
The set is intentionally small and lives in `@kehto/paja`
(`resolveNestedContextLock`).

```bash
# CLI
kehto paja --target-url http://127.0.0.1:5173 --nested-context-lock on
```

```json
// paja config file (--config)
{ "experimental": { "nestedContextLock": "on" } }
```

```ts
// programmatic runtime-pointer host config
const config = createPajaRuntimeHostConfig({
  experimental: { nestedContextLock: 'on' },
});
```

The resource-hint lock has no separate Paja setting: it follows the resolved
nested-context decision, since both need Trusted Types.

Paja resolves `auto` per napplet at load time against the domains the host
actually grants, so a messaging napplet gets the lock while a plain viewer does
not. The lock applies to development targets (`--target-url`) as well as
resolved napplets.

#### GUI switch (deployed runtime)

A deployed Paja runtime cannot be reconfigured by a CLI flag, so its host-page
Security sidebar carries a **Frame-creation lock** control (Host default / On /
Auto / Off). The choice persists in that host origin's `localStorage` and applies
on the next napplet load. Precedence: a GUI choice wins over the serialized host
config; "Host default" clears the override and defers to the config (CLI /
config file / `on`). Choosing Off or Auto, or a host default of either, shows a
strong security warning (`role="alert"`) under the control.
