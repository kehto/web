---
"@kehto/shell": minor
"@kehto/paja": patch
"@kehto/conformance": minor
---

Enforce NIP-5D frame navigation restrictions before launching napplets. Shell hosts must set `frame-src 'none'` in the head or call `installNappletFramePolicy(document)` before frame creation, pass `hostDocument` to browser admission, and observe the actual iframe. Run Kehto conformance on a dedicated page because the target now applies this restriction to the entire document. Paja checks every new or replacement frame.

The bridge refuses reused ports, checks for children before accepting the hello and releasing deferred messages, and removes observed frames after a protocol fault. The conformance report covers the host policy and native WebRTC isolation.
