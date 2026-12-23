# @kehto/conformance

Runtime conformance suite for NIP-5D and the NAP domains a Kehto runtime
advertises: a reusable engine, a deterministic first-party Kehto target, the
reference probe napplet, and `pretty`/`json`/`junit` reporters.

```bash
pnpm add -D @kehto/cli @playwright/test
npx playwright install chromium
kehto conformance --profile minimal
kehto conformance --reporter junit --out conformance.xml
kehto conformance --ui --exec "pnpm build --watch"   # live web UI
```

Exit codes: `0` all applicable checks passed, `1` an error-severity check
failed, `2` usage or harness error.

Run the Kehto target on a dedicated browser page. Before creating probes it
installs `frame-src 'none'` for the whole page, including unrelated frames.
The report checks that policy and native WebRTC isolation at script startup.
Custom targets can return `framePolicyBeforeCreation` in `FrameEvidence` for
each probe. `nip5d/frame-policy` fails if either launch reports a missing lock
and skips if the target cannot observe the policy and no failure was reported.

The firewall check observes requests without a correlation ID for the entire
denial window. This keeps the initial gamepad snapshot from ending the probe
before the host processes its blocked subscription.

Programmatic use in a browser page

```ts
import { runConformance } from '@kehto/conformance';
import { createKehtoTarget } from '@kehto/conformance/kehto-target';

const run = await runConformance(createKehtoTarget(), { profile: 'full' });
console.log(run.statement);
```

The standard profiles use packaged domains. An opt-in target advertising
[NAP-FLOW #170](https://github.com/napplet/naps/blob/6a8139cd79629c8c0c44ac62d8e10f3d4ffd9de8/naps/NAP-FLOW.md)
reports a binary wire gap and the missing published declarations. Its Web
binding has separate offline tests while NIP-5D still specifies JSON objects.

See [docs/packages/conformance.md](../../docs/packages/conformance.md) for the
check catalog, profiles, authority refs and the spec-gap policy.
