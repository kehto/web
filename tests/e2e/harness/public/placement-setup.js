// Runtime worker setup module for the placement host (kehto/web#568).
// It reports each envelope's type and direction to the host page, so e2e specs
// can observe traffic that no longer passes through the main thread.
export function setupRuntimeWorker(context) {
  return {
    onNappletMessage(windowId, message) {
      context.notifyHost('envelope', windowId, 'in', message.type);
    },
    onSendToNapplet(windowId, message) {
      context.notifyHost('envelope', windowId, 'out', message.type);
    },
  };
}
