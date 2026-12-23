import { FLOW_BINDING_SOURCE } from './flow-binding.js';

type Schedule = (drain: () => void) => void;
// The pinned factory passes a private, validated copy of the caller's list.
type Post = (message: object, transfer?: ArrayBuffer[]) => boolean;
type CreateFlow = (post: Post, schedule: Schedule) => {
  readonly api: object;
  receive(value: unknown): void;
  dispose(reason?: 'failed' | 'revoked'): void;
};
export type FlowInstaller = (target: Window, port: MessagePort) => object;

/** Serialized without module dependencies into the existing private-port bootstrap. */
export function installFlow(create: CreateFlow): FlowInstaller {
  return (target, port) => {
    let active = true;
    const post = port.postMessage.bind(port);
    const timer = target.setTimeout.bind(target);
    const scheduler = (target as Window & {
      scheduler?: { postTask(callback: () => void, options: { priority: string }): Promise<void> };
    }).scheduler;
    const task = scheduler?.postTask.bind(scheduler);
    const priority = Object.freeze({ __proto__: null, priority: 'user-blocking' });
    // Microtasks still see window.event.currentTarget during port delivery.
    // Enter guest listeners from a separate task, using captured platform calls.
    const defer: Schedule = task ? callback => { void task(callback, priority); }
      : callback => { timer(callback, 0); };
    const schedule: Schedule = callback => defer(() => { if (active) callback(); });
    const binding = create((message, transfer) => {
      if (!active) return false;
      if (transfer?.length) post(message, transfer);
      else post(message);
      return true;
    }, schedule);
    const data = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data')!.get!;
    const read = Function.prototype.call.bind(data);
    port.addEventListener('message', event => { if (active) binding.receive(read(event)); });
    const dispose = (reason: 'failed' | 'revoked') => () => {
      if (!active) return;
      active = false;
      defer(() => binding.dispose(reason));
    };
    port.addEventListener('messageerror', dispose('failed'), { once: true });
    port.addEventListener('close', dispose('revoked'), { once: true });
    return binding.api;
  };
}

export function renderFlowInstaller(): string {
  return `(${installFlow.toString()})(${FLOW_BINDING_SOURCE})`;
}
