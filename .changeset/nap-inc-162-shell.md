---
"@kehto/shell": minor
---

NAP-INC (napplet/naps#162 @ `005a70f`): the shell adapter reports a missing napplet port to the runtime, so an INC channel it cannot deliver on closes with `reason: "delivery failed"`. The injected binding keeps its `buffer overflow` terminal record when the runtime's reasonless `inc.channel.closed` arrives before the handle exists. New `NappletCompatOptions` (`compat: { intentOverInc: false }` on `prepareNappletSrcdoc`, `renderNappletNamespacePrelude` and the browser admission request) lets a shell turn off the `KEHTO_COMPAT_INTENT_INC` fallback; it stays on by default.
