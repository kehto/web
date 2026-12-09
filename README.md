# Kehto Runtime Toolkit

[![CI](https://github.com/kehto/web/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/kehto/web/actions/workflows/ci.yml)
[![Version Packages](https://github.com/kehto/web/actions/workflows/publish.yml/badge.svg)](https://github.com/kehto/web/actions/workflows/publish.yml)
[![Release](https://github.com/kehto/web/actions/workflows/release.yml/badge.svg)](https://github.com/kehto/web/actions/workflows/release.yml)
[![Publish Web to GitHub Pages](https://github.com/kehto/web/actions/workflows/pages.yml/badge.svg?branch=main)](https://github.com/kehto/web/actions/workflows/pages.yml)
[![AI Slop Score](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fkehto%2Fweb%2Fbadges%2Faislop-score.json)](https://github.com/kehto/web/actions/workflows/aislop-badge.yml)

<!-- AI Slop Badge scans main and publishes generated JSON to the badges branch.
     Manual runs on other branches calculate the score without publishing it. -->

Kehto is an unopinionated toolkit and protocol kernel for building NIP-5D Nostr
applet ("napplet") runtimes. It supplies routing, lifecycle, capability, service,
and browser-shell primitives without deciding a runtime's origin, signer, or
deployment policy. Paja is Kehto's reference developer runtime.

> **Alpha status:** kehto/web is under heavy development and is far from complete,
> It presently offers components but still requires the implementer to
> manage envelope security, process isolation, performance optimization and more.
> It is presently being dogfooded where lessons and implementations will be reflected
> back into the packages. Additionally, NIP-5D is still under development,
> and NAP contracts are not final. Package APIs, capability names, `requires` declarations,
> and `supports()` behavior may change as the spec evolves.


It provides packages for building a napplet host client by handling capability
enforcement, message routing, host service registration, gateway artifacts, and
development tooling. The applet-side packages (`@napplet/core`, `@napplet/shim`,
`@napplet/sdk`, and `@napplet/vite-plugin`) live in the
[@napplet](https://github.com/napplet/web) repo; Kehto supplies the
runtime toolkit, while Paja demonstrates one complete implementation.

## Start Here

- Public web portal: <https://kehto.github.io/web/>
- Paja Runtime: <https://kehto.github.io/web/paja/>
- Docs: <https://kehto.github.io/web/docs/>
- Runtime conformance UI: <https://kehto.github.io/web/conformance/>
- Floorplans (architecture maps per package): <https://kehto.github.io/web/floorplans/>
- Alpha status: [docs/alpha-status.md](./docs/alpha-status.md)
- Local docs entry: [docs/index.md](./docs/index.md)
- Package reference index: [docs/packages/index.md](./docs/packages/index.md)
- Generated API reference index: [docs/reference/api.md](./docs/reference/api.md)

If you are building a host app, start with the
[minimal host shell tutorial](./docs/tutorials/minimal-host-shell.md), then use
the package table below to jump into the implementation surface you need.

To run the same pointer-entry Paja Runtime published on GitHub Pages, use:

```bash
pnpm install
pnpm paja
```

Then open <http://127.0.0.1:4175/web/paja/> and enter a napplet `naddr` or
`nevent`. This builds only Paja and its workspace dependencies, not the
documentation site.

## Experimental NAPs and agent skill

You can prototype an experimental NAP, such as `x-echo`, with one ES module
registered through `ShellAdapter.extensions` or the Paja config `extensions`
list. You don't change any Kehto package. The
[how-to](./docs/how-tos/experimental-nap.md) walks through it.

The [`kehto-experimental-nap`](./skills/kehto-experimental-nap/SKILL.md) agent
skill guides a coding agent through the same steps in a downstream repo. It ships
in this repo and inside the published `@kehto/shell` package. Install it into a
project's agent skills directory:

```bash
# from the published package (after installing @kehto/shell)
mkdir -p .claude/skills && cp -R node_modules/@kehto/shell/skills/kehto-experimental-nap .claude/skills/
# or straight from the repository
npx degit kehto/web/skills/kehto-experimental-nap .claude/skills/kehto-experimental-nap
```

## Packages

| Package | Use it for | Package root | Markdown docs | VitePress docs |
|---------|------------|--------------|---------------|----------------|
| `@kehto/acl` | Pure capability state, grants, blocks, quotas, and policy checks. | [packages/acl](./packages/acl/) | [docs/packages/acl.md](./docs/packages/acl.md) | [ACL docs](https://kehto.github.io/web/docs/packages/acl) |
| `@kehto/firewall` | Pure scoped approval and access policy. | [packages/firewall](./packages/firewall/) | [docs/packages/firewall.md](./docs/packages/firewall.md) | [Firewall docs](https://kehto.github.io/web/docs/packages/firewall) |
| `@kehto/rate-limit` | Optional temporal budgets, burst controls and legacy behavioral migration. | [packages/rate-limit](./packages/rate-limit/) | [docs/packages/rate-limit.md](./docs/packages/rate-limit.md) | [Rate-limit docs](https://kehto.github.io/web/docs/packages/rate-limit) |
| `@kehto/runtime` | Browser-agnostic NIP-5D dispatch, ACL gates, service registry, sessions, manifests, replay checks, and event buffering. | [packages/runtime](./packages/runtime/) | [docs/packages/runtime.md](./docs/packages/runtime.md) | [Runtime docs](https://kehto.github.io/web/docs/packages/runtime) |
| `@kehto/shell` | Browser iframe/session adapter over a Kehto runtime, gateway loading, postMessage transport, hosted `supports()`, and shell policy. | [packages/shell](./packages/shell/) | [docs/packages/shell.md](./docs/packages/shell.md) | [Shell docs](https://kehto.github.io/web/docs/packages/shell) |
| `@kehto/services` | Reference handlers for identity, relay, keys, media, notify, config, resource, cache, theme, and audio surfaces. | [packages/services](./packages/services/) | [docs/packages/services.md](./docs/packages/services.md) | [Services docs](https://kehto.github.io/web/docs/packages/services) |
| `@kehto/mocks` | Deterministic mock services for every NAP domain (merged and draft), so a shell has data while implementing a NAP without a real relay, device, downloader, or provider. | [packages/mocks](./packages/mocks/) | [docs/packages/mocks.md](./docs/packages/mocks.md) | [Mocks docs](https://kehto.github.io/web/docs/packages/mocks) |
| `@kehto/nip` | Tree-shakable bundle of unique Nostr NIP utilities, including NIP-5A/5D napplet artifact verification and optional Cache Storage reuse, plus NIP-51/65/66/89 helpers. | [packages/nip](./packages/nip/) | [docs/packages/nip.md](./docs/packages/nip.md) | [NIP docs](https://kehto.github.io/web/docs/packages/nip) |
| `@kehto/wm` | Structural window-management contracts for shell-owned layout strategies. | [packages/wm](./packages/wm/) | [docs/packages/wm.md](./docs/packages/wm.md) | [WM docs](https://kehto.github.io/web/docs/packages/wm) |
| `@kehto/conformance` | Runtime conformance suite for NIP-5D and advertised NAPs: engine, first-party Kehto target, probe fixtures, reporters, behind `kehto conformance`. | [packages/conformance](./packages/conformance/) | [docs/packages/conformance.md](./docs/packages/conformance.md) | [Conformance docs](https://kehto.github.io/web/docs/packages/conformance) |
| `@kehto/paja` | Reference developer runtime with concrete browser, relay, resource, and signer choices. | [packages/paja](./packages/paja/) | [docs/packages/paja.md](./docs/packages/paja.md) | [Paja docs](https://kehto.github.io/web/docs/packages/paja) |

Package roots link to package-local READMEs and source. Markdown docs are the
same pages used by the VitePress site.

## Documentation Map

| Need | Local markdown | Published docs |
|------|----------------|----------------|
| Understand the architecture | [docs/concepts/architecture.md](./docs/concepts/architecture.md) | [Architecture](https://kehto.github.io/web/docs/concepts/architecture) |
| Understand runtime vs shell boundaries | [docs/concepts/runtime-shell-boundaries.md](./docs/concepts/runtime-shell-boundaries.md) | [Runtime and shell boundaries](https://kehto.github.io/web/docs/concepts/runtime-shell-boundaries) |
| Decide how to cache napplets on the web | [docs/concepts/napplet-web-cache-strategy.md](./docs/concepts/napplet-web-cache-strategy.md) | [Napplet web cache strategy](https://kehto.github.io/web/docs/concepts/napplet-web-cache-strategy) |
| Implement the shipped artifact cache | [docs/how-tos/implement-napplet-artifact-cache.md](./docs/how-tos/implement-napplet-artifact-cache.md) | [Implement a napplet artifact cache](https://kehto.github.io/web/docs/how-tos/implement-napplet-artifact-cache) |
| Build a minimal host shell | [docs/tutorials/minimal-host-shell.md](./docs/tutorials/minimal-host-shell.md) | [Minimal host shell](https://kehto.github.io/web/docs/tutorials/minimal-host-shell) |
| Integrate a napplet with Kehto | [docs/tutorials/napplet-integration.md](./docs/tutorials/napplet-integration.md) | [Napplet integration](https://kehto.github.io/web/docs/tutorials/napplet-integration) |
| Register runtime services | [docs/how-tos/register-service.md](./docs/how-tos/register-service.md) | [Register a service](https://kehto.github.io/web/docs/how-tos/register-service) |
| Build an experimental `x-` NAP without changing Kehto | [docs/how-tos/experimental-nap.md](./docs/how-tos/experimental-nap.md) | [Build an experimental NAP](https://kehto.github.io/web/docs/how-tos/experimental-nap) |
| Grant capabilities | [docs/how-tos/grant-capability.md](./docs/how-tos/grant-capability.md) | [Grant a capability](https://kehto.github.io/web/docs/how-tos/grant-capability) |
| Verify gateway artifacts | [docs/how-tos/verify-gateway-artifact.md](./docs/how-tos/verify-gateway-artifact.md) | [Verify gateway artifacts](https://kehto.github.io/web/docs/how-tos/verify-gateway-artifact) |
| Read shell policy documents | [docs/policies/index.md](./docs/policies/index.md) | [Policies](https://kehto.github.io/web/docs/policies/) |
| Browse generated API docs | [docs/reference/api.md](./docs/reference/api.md) | [API reference](https://kehto.github.io/web/docs/reference/api) |

## Playground (retired)

The `@kehto/playground` demo app is deprecated and has been removed; it is no
longer maintained. Use [Paja](./docs/packages/paja.md) to host napplets. The old
<https://kehto.github.io/web/playground/> URL now redirects to Paja; see
`KEHTO_PLAYGROUND_RETIRED` in the
[compatibility register](./docs/compatibility.md). Its source remains in git
history.

The harness uses port 4173. If another local
service owns the harness port, run `KEHTO_HARNESS_PORT=42873 pnpm test:e2e`.
The harness, Playwright base URL, and resource redirect fixtures share this port.

## Repository Layout

| Path | Contents |
|------|----------|
| [packages/acl](./packages/acl/) | Capability and ACL primitives. |
| [packages/firewall](./packages/firewall/) | Pure scoped approval policy. |
| [packages/runtime](./packages/runtime/) | Protocol runtime and service routing. |
| [packages/shell](./packages/shell/) | Browser shell adapter and gateway/session integration. |
| [packages/services](./packages/services/) | Reference service implementations. |
| [packages/nip](./packages/nip/) | Standalone Nostr NIP utilities (per-NIP subpaths). |
| [packages/wm](./packages/wm/) | Window-management type contracts. |
| [docs](./docs/) | VitePress documentation source. |
| [specs](./specs/) | Pinned protocol specifications consumed by this repo. |
| [scripts](./scripts/) | Build and audit helpers. |

## Local Commands

```bash
pnpm install
pnpm build
pnpm type-check
pnpm test:unit
pnpm exec playwright install chromium
pnpm test:e2e
```

Browser tests use Playwright's matching full Chromium installation in modern
headless mode by default, as CI does. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` only when explicitly testing a
different browser executable.

Docs and Pages artifact commands:

```bash
pnpm docs:site:dev
pnpm docs:check
pnpm build:pages
pnpm audit:pages
```

Generated API docs are produced by:

```bash
pnpm docs:api
```

Release automation setup, registry permissions, and recovery commands are in the
[release runbook](docs/guides/releases.md).

## License

[MIT](LICENSE) © 2026 Kehto contributors.

## NIP-5D event compatibility

Current manifests use a direct artifact `x` hash, plain-text `content`, independent
`z`/`i` routing declarations, and required `R` / optional `O` domains. Kehto also
accepts legacy aggregate events through an isolated compatibility adapter.
Existing `aggregateHash` host/cache/ACL fields carry the verified artifact hash
for current events; legacy identities keep their original aggregate. Both paths
verify signatures and bytes before runtime injection and `srcdoc` execution.
For the schema and removal boundary, see [event migration](docs/migrations/NIP-5D-EVENT-SCHEMA.md).
