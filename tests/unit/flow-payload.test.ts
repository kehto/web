// napplet/naps #170 6a8139c, #166 e52e453 and the Web binding's local size policy.
import { runInNewContext } from 'node:vm';
import { inspectFlowPayload } from '@kehto/runtime';
import { describe, expect, it, vi } from 'vitest';

describe('FLOW host payload validation', () => {
  it('charges escaped text, keys, UTF-8 and repeated ordinary records at their wire sizes', () => {
    const shared = { '文字': '\u0000\b\t\n\f\r"\\Å漢😊\ud800!\ud800\ue000\udc00' };
    const plain = Object.assign(Object.create(null), { a: [true, false, 1.5, shared], b: shared });
    const foreign = runInNewContext('({ result: [1, null] })');
    const onBytes = vi.fn();
    const value = [plain, foreign];
    expect(inspectFlowPayload(value, [], onBytes)).toBe('ok');
    expect(onBytes).toHaveBeenCalledWith(Buffer.byteLength(JSON.stringify(value)), undefined);
  });

  it('counts entire fixed stores once and rejects unreachable or duplicate transfer entries', () => {
    const storage = new ArrayBuffer(16);
    const empty = new ArrayBuffer(0);
    const values = [new BigInt64Array(storage, 8), new Float32Array(storage), storage, empty];
    const onBytes = vi.fn();
    expect(inspectFlowPayload(values, [empty, storage], onBytes)).toBe('ok');
    expect(onBytes).toHaveBeenCalledWith(21, new Set([storage, empty]));
    expect(inspectFlowPayload(values, [empty, empty])).toBe('invalid');
    expect(inspectFlowPayload(values, [new ArrayBuffer(16)])).toBe('invalid');
    expect(inspectFlowPayload('empty', [empty])).toBe('invalid');
    expect(storage.byteLength).toBe(16);
    expect(() => new Uint8Array(empty)).not.toThrow();
  });

  it('distinguishes an aliased single store from a second buffer and bounds malformed lists', () => {
    const a = new ArrayBuffer(4);
    const b = new ArrayBuffer(4);
    const views = [new Uint8Array(a), new Float32Array(a)];
    expect(inspectFlowPayload(views, [a])).toBe('ok');
    expect(inspectFlowPayload(views, [a, a])).toBe('invalid');
    expect(inspectFlowPayload(views, [b])).toBe('invalid');
    expect(inspectFlowPayload([a, b, b], [b])).toBe('ok');
    expect(inspectFlowPayload([a, b], [a, b, a])).toBe('invalid');
    expect(inspectFlowPayload([a, b], [a, new ArrayBuffer(1)])).toBe('invalid');
    expect(Reflect.apply(inspectFlowPayload, undefined, [views, { 0: a, length: 1 }])).toBe('invalid');
    for (const length of [-1, 0.5]) {
      const transfer = new Proxy([a], {
        get: (target, key) => key === 'length' ? length : Reflect.get(target, key),
      });
      expect(inspectFlowPayload([a, b], transfer)).toBe('invalid');
    }
    expect([a.byteLength, b.byteLength]).toEqual([4, 4]);
  });

  it('rejects shared, resizable and detached bytes, non-data fields and cycles without executing getters', () => {
    const detached = new ArrayBuffer(4);
    structuredClone(detached, { transfer: [detached] });
    const getter = vi.fn();
    const record = Object.defineProperty({}, 'hidden', { value: 1 });
    const access = Object.defineProperty({}, 'key', { enumerable: true, get: getter });
    const cycle: object[] = [];
    cycle.push(cycle);
    const invalid = [
      detached, new ArrayBuffer(0, { maxByteLength: 4 }), new Uint8Array(new SharedArrayBuffer(2)), { nested: cycle },
      new DataView(new ArrayBuffer(4)), record, access, cycle, new Array(1),
      Object.assign([1], { name: 'side channel' }), { [Symbol('field')]: 2 }, undefined, NaN,
      Object.create(Object.create(null)), Object.create(Object.assign(Object.create(null), { constructor: Date })),
    ];
    const accepted = vi.fn();
    for (const value of invalid) expect(inspectFlowPayload(value, [], accepted)).toBe('invalid');
    expect(accepted).not.toHaveBeenCalled();
    expect(getter).not.toHaveBeenCalled();
  });

  it('stops at the node limit and includes framing bytes in its byte limit', () => {
    const flat = Array(65_536).fill(null);
    expect(inspectFlowPayload(flat)).toBe('overloaded');
    expect(inspectFlowPayload([flat.slice(0, -2), 0])).toBe('overloaded');
    // Reuse a single untouched virtual store. The check must never copy it.
    const storage = new ArrayBuffer(256 * 1024 * 1024 - 7);
    expect(inspectFlowPayload([storage, storage, 123])).toBe('ok');
    expect(inspectFlowPayload([storage, 'abc'])).toBe('overloaded');
    expect(inspectFlowPayload([storage, 123, {}])).toBe('overloaded');
    expect(inspectFlowPayload({ a: storage, b: null })).toBe('overloaded');
    expect(inspectFlowPayload([storage, new ArrayBuffer(5)])).toBe('overloaded');
  });
});
