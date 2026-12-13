---
"@kehto/conformance": patch
---

Keep the firewall probe open for the full observation window when a request has no correlation ID. A startup gamepad snapshot could previously end the check before the host received the blocked subscription.
