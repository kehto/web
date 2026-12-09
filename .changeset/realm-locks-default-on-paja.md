---
"@kehto/paja": minor
---

The frame-creation lock now defaults to `on` (was `auto`) and also applies to development targets (`--target-url`). Choosing `off` or `auto` prints a `[KEHTO_PAJA_FRAME_LOCK_WEAKENED]` security warning on the CLI and in the host console, and shows it as an alert under the Security sidebar control. That control loses its "(experimental)" label and shows the effective host default. New exports: `DEFAULT_NESTED_CONTEXT_LOCK_SETTING`, `describeNestedContextLockRisk`.
