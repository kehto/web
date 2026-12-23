import { FLOW_BINDING_SOURCE } from './flow-binding.js';

type Schedule = (drain: () => void) => void;
// The pinned factory passes a private, validated copy of the caller's list.
type Post = (message: object, transfer?: ArrayBuffer[]) => void;
type CreateFlow = (post: Post, schedule: Schedule) => {
  readonly api: object;
  receive(value: unknown): void;
  dispose(reason?: 'failed' | 'revoked'): void;
};
export type FlowInstaller = (target: Window, port: MessagePort) => object;

/** Serialized without module dependencies into the existing private-port bootstrap. */
export function installFlow(create: CreateFlow): FlowInstaller {
  return (target, port) => {
    const post = port.postMessage.bind(port);
    const timer = target.setTimeout.bind(target);
    const scheduler = (target as Window & {
      scheduler?: { postTask(callback: () => void, options: { priority: string }): Promise<void> };
    }).scheduler;
    const task = scheduler?.postTask.bind(scheduler);
    const priority = Object.freeze({ __proto__: null, priority: 'user-blocking' });
    // Microtasks still see window.event.currentTarget during port delivery.
    // Enter guest listeners from a separate task, using captured platform calls.
    const schedule: Schedule = task ? callback => { void task(callback, priority); }
      : callback => { timer(callback, 0); };
    const binding = create((message, transfer) => {
      if (transfer?.length) post(message, transfer);
      else post(message);
    }, schedule);
    const data = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data')!.get!;
    const read = Function.prototype.call.bind(data);
    port.addEventListener('message', event => binding.receive(read(event)));
    const dispose = (reason: 'failed' | 'revoked') => () => schedule(() => binding.dispose(reason));
    port.addEventListener('messageerror', dispose('failed'), { once: true });
    port.addEventListener('close', dispose('revoked'), { once: true });
    return binding.api;
  };
}

export function renderFlowInstaller(): string {
  return `(${installFlow.toString()})(${FLOW_BINDING_SOURCE})`;
}
