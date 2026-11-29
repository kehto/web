---
'@kehto/paja': patch
---

Treat a verified launcher's `paja.intent.launcher.*` message that arrives before its NIP-5D handoff as a bootstrap fault. The frame is now revoked and removed. Before, the message was dropped while Paja kept waiting for a hello.
