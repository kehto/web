---
quick_id: 261223-1eb
status: complete
branch: feat/nap-flow
implementation: 8fabff0ef3a9f53b26374fbae3e069c1105e5093
tests: ba69cbe30691057d0ec90c96296be01313e51267
---

# Optional Web FLOW support

The runtime can offer bounded work to one processor on its authenticated
private port. An explicit `flow` grant and a host controller are required.
Existing INC endpoints keep their original routing. The default shell,
Paja and mock environment leave FLOW unavailable.

The guest factory and validator come from
[napplet/web at a112d0db](https://github.com/napplet/web/commit/a112d0db9d28f3e999ee0ea6fb38676b8fa67daf).
The runtime and shell docs cover transfer ownership, credit and memory limits,
worker placement, setup and reproducible regeneration. Four changesets cover
runtime, shell, mocks and conformance.

## Protocol decision

Checked against [NAP-FLOW #170 at 6a8139cd](https://github.com/napplet/naps/blob/6a8139cd79629c8c0c44ac62d8e10f3d4ffd9de8/naps/NAP-FLOW.md)
and [Web transfer #166 at e52e4538](https://github.com/napplet/naps/blob/e52e4538d4b4f20ab644c51eadb8063fc2ff4adb/projections/web.md).
The [NIP-5D wire wording](https://github.com/nostr-protocol/nips/pull/2303)
currently specifies JSON objects. Binary FLOW remains experimental until
that wording changes. The conformance catalog records the wire gap and
detects the missing operations in released package declarations.

## Local verification

| Gate | Result |
| --- | --- |
| Build and type checks | 21 build tasks and 12 package type checks passed |
| Unit suite | 4,795 tests in 361 files passed |
| Focused coverage | 108 tests passed. V8 covered 445/445 statements, 344/344 branches, 66/66 functions and 331/331 instrumented lines across the FLOW-specific files |
| Strict TypeDoc and VitePress | 12 public package docs passed the audit |
| Source integrity | Pinned regeneration produced a clean diff. `pnpm flow:check` passed |
| Quality scan | 100/100 |
| Sandboxed offline Chromium | Binary handoff, aliasing, callback isolation and revocation passed |
| Full local Chromium suite | 216 passed, one opt-in suite skipped, one external-link navigation failed with public DNS disabled |
| Isolated popup rerun | The original case passed when a local response served its exact example URL |

Focused coverage includes the runtime FLOW directory, the shell's dedicated
FLOW modules, the mock entry and the draft catalog. The generated Web
expression is a string in the module report. A separate Chromium case runs
it in an iframe. The broader integration run passed 1,242 tests. V8 recorded
490 of 492 changed executable lines in the selected runtime, shell, mock
and catalog sources. The other two run inside the serialized namespace
prelude, verified through the private port and browser tests.

The full browser run used the repository specifications with a private
headless launcher. The isolated popup rerun used a runner-only
response for `https://example.com/docs` to avoid public network access.
The original popup assertions and repository fixture are unchanged.
