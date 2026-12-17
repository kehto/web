# NIP-5D browser isolation

Updated the host and conformance suite for [NIP-5D c56ab13d](https://github.com/dskvr/nips/blob/c56ab13d448b9995db58885813e9901569a96218/5D.md).
The affected browser paths conform to the checked draft, NAP-SHELL at
`napplet/naps@005a70fd` and NAP-WEBRTC PR 59 at `fb4dd6f0`.
No NAP wire change or new specification gap was needed.

The embedding page blocks frame network navigation before creation.
Admission rechecks the owner document after consent. Native RTC globals
are disabled before the port handoff. A failed bootstrap stops parsing.
The bridge rejects port reuse, checks for children through deferred dispatch
and removes frames on faults. Paja retains a blank slot on deliberate
retirement so the next launch can install a fresh frame.

Shell, Paja and conformance have changesets, package guidance and reviewed
floorplans. The browser harness now loads prepared fixtures via `srcdoc`.

## Verification

- Build and type checks passed. Vitest passed 4,678 tests in 351 files.
- Chromium passed 201 tests. The opt-in evil suite was skipped.
- Minimal and full profiles passed both new checks with and without shell.
  Full still reports the existing NAP-UPLOAD package field mismatch.
- Documentation, strict floorplan checks for all three packages and the
  quality gate passed. The repository scan scored 100/100 with one existing
  warning in Paja's LLM panel.
