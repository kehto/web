import { describe, expect, it } from 'vitest';
import { hasNappletFramePolicy, installNappletFramePolicy, NAPPLET_FRAME_POLICY, renderNappletFramePolicyMeta } from './frame-policy.js';

function host(...contents: string[]) {
  return { querySelectorAll: () => contents.map((content) => ({ content })) } as unknown as Pick<Document, 'querySelectorAll'>;
}

describe('napplet frame policy', () => {
  it('renders the host-page meta element', () => {
    expect(NAPPLET_FRAME_POLICY).toBe("frame-src 'none'");
    expect(renderNappletFramePolicyMeta()).toBe(`<meta http-equiv="Content-Security-Policy" content="frame-src 'none'">`);
  });

  it('installs an enforcing policy once and sets both attributes before insertion', () => {
    const metas: HTMLMetaElement[] = [];
    const doc = {
      createElement: () => ({}),
      head: { append: (meta: HTMLMetaElement) => metas.push({ ...meta }) },
      querySelectorAll: () => metas,
    } as unknown as Document;
    installNappletFramePolicy(doc);
    installNappletFramePolicy(doc);
    expect(metas).toEqual([{ httpEquiv: 'Content-Security-Policy', content: "frame-src 'none'" }]);
    expect(() => installNappletFramePolicy({} as Document)).toThrow(/document head/);
  });

  it('finds the directive alone or within a larger policy, and nothing weaker', () => {
    expect(hasNappletFramePolicy(host("frame-src 'none'"))).toBe(true);
    expect(hasNappletFramePolicy(host("img-src 'self'; frame-src 'none'"))).toBe(true);
    expect(hasNappletFramePolicy(host("FrAmE-SrC\t'NONE'"))).toBe(true);
    expect(hasNappletFramePolicy(host("frame-src *; frame-src 'none'"))).toBe(false);
    expect(hasNappletFramePolicy(host("frame-src 'none' https:"))).toBe(false);
    expect(hasNappletFramePolicy(host("frame-src *", "frame-src 'none'"))).toBe(true);
    expect(hasNappletFramePolicy(host())).toBe(false);
    expect(hasNappletFramePolicy(host("frame-src 'self'"))).toBe(false);
  });
});
