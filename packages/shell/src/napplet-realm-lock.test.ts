import { describe, expect, it } from 'vitest';
import { needsTrustedTypes, renderNappletRealmLock } from './napplet-realm-lock.js';

describe('napplet realm locks', () => {
  it('renders a no-op when no lock is on', () => {
    expect(renderNappletRealmLock(undefined)).toBe('(function(){})');
    expect(renderNappletRealmLock({})).toBe('(function(){})');
    expect(renderNappletRealmLock({ nestedContextLock: false, resourceHintLock: false })).toBe('(function(){})');
    expect(needsTrustedTypes(undefined)).toBe(false);
  });

  it('installs only the requested locks and one shared default policy', () => {
    const frame = renderNappletRealmLock({ nestedContextLock: true });
    expect(frame).toContain('nested browsing contexts');
    expect(frame).not.toContain('prerender hints');
    expect(frame.match(/createPolicy\(["']default["']/g)).toHaveLength(1);

    const hints = renderNappletRealmLock({ resourceHintLock: true });
    expect(hints).toContain('dns-prefetch, preconnect or prerender');
    expect(hints).not.toContain('nested browsing contexts');

    const both = renderNappletRealmLock({ nestedContextLock: true, resourceHintLock: true });
    expect(both).toContain('nested browsing contexts');
    expect(both).toContain('dns-prefetch, preconnect or prerender');
    expect(both.match(/createPolicy\(["']default["']/g)).toHaveLength(1);
  });

  it('removes XSLTProcessor under either lock', () => {
    expect(renderNappletRealmLock({ nestedContextLock: true })).toMatch(/["']XSLTProcessor["']/);
    expect(renderNappletRealmLock({ resourceHintLock: true })).toMatch(/["']XSLTProcessor["']/);
  });

  it('inspects DOMParser results under either lock (DTD entities hide markup from string checks)', () => {
    expect(renderNappletRealmLock({ nestedContextLock: true })).toMatch(/["']parseFromString["']/);
    expect(renderNappletRealmLock({ resourceHintLock: true })).toMatch(/["']parseFromString["']/);
  });

  it('requires the Trusted Types directives for either lock', () => {
    expect(needsTrustedTypes({ nestedContextLock: true })).toBe(true);
    expect(needsTrustedTypes({ resourceHintLock: true })).toBe(true);
  });

  it('serializes into a function that parses on its own', () => {
    const source = renderNappletRealmLock({ nestedContextLock: true, resourceHintLock: true });
    expect(() => new Function(`return ${source};`)).not.toThrow();
  });

  describe('napplet-registered Trusted Types policies', () => {
    type Rules = Record<string, unknown>;
    const lockedRealm = (experimental: { nestedContextLock?: boolean; resourceHintLock?: boolean }) => {
      const registered: string[] = [];
      const nativeCreatePolicy = function createPolicy(name: string, rules: Rules) {
        if (registered.includes(name) || name !== 'default') throw new TypeError(`Policy "${name}" disallowed.`);
        registered.push(name);
        return { name, ...rules };
      };
      const factoryProto = { createPolicy: nativeCreatePolicy };
      const trustedTypes = Object.create(factoryProto) as { createPolicy: (name: string, rules?: Rules | null) => Record<string, (input: string) => string> & { name: string } };
      const document = { implementation: { createHTMLDocument: () => ({ createElement: () => ({}) }) } };
      const lock = new Function(`return ${renderNappletRealmLock(experimental)};`)() as (win: object) => void;
      lock({ trustedTypes, document });
      return { trustedTypes, factoryProto, registered, nativeCreatePolicy };
    };

    it.each([
      { nestedContextLock: true },
      { resourceHintLock: true },
      { nestedContextLock: true, resourceHintLock: true },
    ])('registers default natively, then hands napplets a string-returning stand-in (%o)', (experimental) => {
      const { trustedTypes, registered } = lockedRealm(experimental);
      expect(registered).toEqual(['default']);
      const policy = trustedTypes.createPolicy('svelte-trusted-html', { createHTML: (html: unknown) => `${String(html)}!` });
      expect(policy.name).toBe('svelte-trusted-html');
      expect(policy.createHTML('<p>')).toBe('<p>!');
      expect(Object.isFrozen(policy)).toBe(true);
      // The CSP admits no new name, so nothing new reaches the native factory.
      expect(registered).toEqual(['default']);
    });

    it('stringifies callback results and rejects a missing callback, like the native policy', () => {
      const { trustedTypes } = lockedRealm({ nestedContextLock: true });
      const policy = trustedTypes.createPolicy('app', { createHTML: () => null, createScript: () => 42 });
      expect(policy.createHTML('x')).toBe('');
      expect(policy.createScript('x')).toBe('42');
      expect(() => policy.createScriptURL('x')).toThrow(TypeError);
      expect(() => trustedTypes.createPolicy('bare', null).createHTML('x')).toThrow(/no createHTML member/);
    });

    it('refuses a second default policy', () => {
      const { trustedTypes } = lockedRealm({ nestedContextLock: true });
      expect(() => trustedTypes.createPolicy('default', { createHTML: (s: unknown) => s })).toThrow(/already registered/);
    });

    it('pins the stand-in on the factory prototype and the instance', () => {
      const { trustedTypes, factoryProto, nativeCreatePolicy } = lockedRealm({ nestedContextLock: true });
      for (const target of [factoryProto, trustedTypes]) {
        const descriptor = Object.getOwnPropertyDescriptor(target, 'createPolicy');
        expect(descriptor?.value).not.toBe(nativeCreatePolicy);
        expect(descriptor).toMatchObject({ writable: false, configurable: false });
        expect(() => { 'use strict'; delete (target as { createPolicy?: unknown }).createPolicy; }).toThrow(TypeError);
      }
      expect(Object.getPrototypeOf(trustedTypes).createPolicy).toBe(trustedTypes.createPolicy);
    });
  });
});
