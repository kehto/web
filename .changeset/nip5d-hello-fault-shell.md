---
'@kehto/shell': patch
---

Close every port a rejected window-level message transfers. Per NIP-5D (nostr-protocol/nips#2303 at `15b7044`), a `napplet.hello` without exactly one port, or any other window-level message before the handoff, is a bootstrap fault. The shell now closes all of its ports, binds nothing and revokes on every such path. Before, non-hello messages and post-bind second hellos left their ports open. A host without `ShellAdapter.onNappletRevoked` now gets one console warning, because NIP-5D requires the host to remove the iframe.
