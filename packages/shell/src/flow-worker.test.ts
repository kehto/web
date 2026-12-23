import type { FlowInboundMessage, FlowTarget, NappletMessage } from '@kehto/runtime';
import { describe, expect, it, vi } from 'vitest';
import { FlowWorker } from './flow-worker.js';

const opened = { type: 'flow.opened', flowId: 'v', capacity: 2, ticksPerSecond: 25, format: 'example.measure' } as const;
const pull = { type: 'flow.pull', flowId: 'v', id: 'a', start: 5, length: 1, payload: null } as const;

function intermediate() {
  const post = vi.fn<FlowTarget['post']>();
  const isAllowed = vi.fn(() => true);
  const isCurrent = vi.fn(() => true);
  const fault = vi.fn();
  const worker = new FlowWorker({ supportsTransfer: true, isCurrent, isAllowed, post }, fault);
  const send = vi.fn();
  const receive = (message: { type: string } & Record<string, unknown>) => worker.toController(message as NappletMessage, send);
  worker.toProcessor(opened);
  return { worker, post, fault, send, receive, isCurrent, isAllowed };
}

describe('FLOW on the internal worker hop', () => {
  it('moves each distinct buffer once in both directions and drops extra routing fields', () => {
    const { worker, post, fault, send, receive } = intermediate();
    const storage = new ArrayBuffer(16);
    const aliased = { storage, view: new Int32Array(storage, 4, 1) };
    const request = { ...pull, payload: aliased };
    worker.toProcessor(request);
    expect(post).toHaveBeenLastCalledWith(request, [storage]);
    const output = new ArrayBuffer(4);
    const response = { type: 'flow.pull.result', flowId: 'v', id: 'a', payload: new Uint16Array(output) };
    receive({ ...response, target: 'elsewhere', unrelated: storage });
    expect(send).toHaveBeenLastCalledWith(response, [output]);
    receive({ type: 'flow.signal', flowId: 'v', payload: 'status' });
    expect(send).toHaveBeenLastCalledWith({ type: 'flow.signal', flowId: 'v', payload: 'status' }, undefined);
    expect(fault).not.toHaveBeenCalled();
  });

  it('ignores unknown, stale and cancelled responses before touching the payload', () => {
    const { worker, receive, send, fault } = intermediate();
    const read = vi.fn(() => { throw new Error('stale output'); });
    const answer = { type: 'flow.pull.result', id: 'a', flowId: 'v', get payload() { return read(); } };
    receive(answer);
    worker.toProcessor(pull);
    worker.toProcessor({ type: 'flow.cancel', flowId: 'v', reason: 'expired', pullId: 'a' });
    receive(answer);
    receive({ type: 'flow.future', flowId: 'v' });
    receive({ type: 'flow.signal', flowId: 'unknown', get payload() { return read(); } });
    worker.toProcessor({ ...pull, id: 'b' });
    const error = { type: 'flow.pull.result', flowId: 'v', id: 'b', error: 'unavailable' };
    receive(error);
    receive(error);
    receive({ type: 'flow.close', flowId: 'v' });
    receive(answer);
    expect(read).not.toHaveBeenCalled();
    expect(send.mock.calls).toEqual([[error], [{ type: 'flow.close', flowId: 'v' }]]);
    expect(fault).not.toHaveBeenCalled();
  });

  it.each([
    { type: 'flow.opened' }, { type: 'flow.cancel' }, { type: 'flow.pull' }, { type: 'flow.closed' },
    { type: 'flow.pull.result', id: '', payload: null },
    { type: 'flow.pull.result', id: 'a', error: 'x', payload: null },
    { type: 'flow.pull.result', id: 'a', error: 3 },
    { type: 'flow.signal', payload: new DataView(new ArrayBuffer(1)) },
  ])('ends the affected flow before forwarding an invalid $type', envelope => {
    const { worker, receive, fault, send } = intermediate();
    worker.toProcessor(pull);
    receive({ ...envelope, flowId: 'v' });
    const correlated = 'id' in envelope && envelope.id === 'a';
    expect(fault.mock.calls).toEqual([correlated ? ['v', 'invalid', 'a'] : ['v', 'invalid']]);
    expect(send).not.toHaveBeenCalled();
  });

  it('distinguishes overload from transport errors in both directions', () => {
    const { worker, fault, receive, send, post } = intermediate();
    worker.toProcessor(pull);
    receive({ type: 'flow.pull.result', flowId: 'v', id: 'a', error: 'x'.repeat(65_537) });
    expect(fault).toHaveBeenLastCalledWith('v', 'overloaded', 'a');
    worker.toProcessor(opened);
    send.mockImplementationOnce(() => { throw new Error('host gone'); });
    receive({ type: 'flow.signal', flowId: 'v', payload: true });
    expect(fault).toHaveBeenLastCalledWith('v', 'failed');
    post.mockReturnValueOnce(false);
    worker.toProcessor(opened);
    post.mockImplementationOnce(() => { throw new Error('port lost'); });
    worker.toProcessor(opened);
    expect(fault.mock.calls).toEqual([['v', 'overloaded', 'a'], ['v', 'failed'], ['v', 'failed'], ['v', 'failed']]);
  });

  it('revokes both directions on permission loss and never posts to a successor', () => {
    const { worker, isAllowed, isCurrent, post, receive, fault, send } = intermediate();
    isAllowed.mockReturnValue(false);
    receive({ type: 'flow.signal', flowId: 'v', payload: true });
    worker.toProcessor(pull);
    expect(fault.mock.calls).toEqual([['v', 'revoked'], ['v', 'revoked']]);
    const closed: FlowInboundMessage = { type: 'flow.closed', reason: 'revoked', flowId: 'v' };
    worker.toProcessor(closed);
    expect(post).toHaveBeenLastCalledWith(closed, undefined);
    isCurrent.mockReturnValue(false);
    worker.toProcessor(closed);
    receive({ type: 'flow.close', flowId: 'v' });
    expect(post).toHaveBeenCalledTimes(2);
    expect(send).not.toHaveBeenCalled();
  });
});
