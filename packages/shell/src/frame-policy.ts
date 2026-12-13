/**
 * @kehto/shell -- the embedding-page policy that keeps a napplet frame on its verified document.
 *
 * NIP-5D treats a second `load`, a second `napplet.hello` or the port closing as evidence that the verified document
 * was replaced. None of these can observe a napplet that navigates its frame before its own first `load`: only the
 * replacement fires `load`, and browsers fire no MessagePort `close` event. CSP checks every navigation of a child
 * frame against the embedding page's `frame-src`, including one the frame starts itself, while an unfetched `srcdoc`
 * document still loads. Setting this policy on the host page therefore blocks the replacement outright.
 * Required before iframe creation by https://github.com/dskvr/nips/blob/c56ab13d/5D.md#identity
 */

/** The `frame-src` directive a host page sets so napplet frames cannot navigate away from their `srcdoc`. */
export const NAPPLET_FRAME_POLICY = "frame-src 'none'";

/**
 * Render the host-page `<meta>` element carrying {@link NAPPLET_FRAME_POLICY}. Place it in the host page's `<head>`;
 * a `meta` CSP outside `<head>` is ignored. An equivalent HTTP `Content-Security-Policy` header works too.
 *
 * @returns The meta element HTML
 * @example
 * ```ts
 * const head = `<head>${renderNappletFramePolicyMeta()}</head>`;
 * ```
 */
export function renderNappletFramePolicyMeta(): string {
  return `<meta http-equiv="Content-Security-Policy" content="${NAPPLET_FRAME_POLICY}">`;
}

/**
 * Whether a host document carries {@link NAPPLET_FRAME_POLICY} in a `<meta>` CSP. A policy delivered only as an HTTP
 * header is not visible here.
 *
 * @param doc - The host page document
 * @returns True when a CSP meta element contains the directive
 * @example
 * ```ts
 * if (!hasNappletFramePolicy(document)) throw new Error('napplet frames are not navigation-locked');
 * ```
 */
export function hasNappletFramePolicy(doc: Pick<Document, 'querySelectorAll'>): boolean {
  // CSP3 §2.2.1 keeps the first occurrence of a directive per policy.
  // A separate enforcing policy can only restrict the first policy further.
  const metas = doc.querySelectorAll<HTMLMetaElement>(':root > head > meta[http-equiv="Content-Security-Policy" i]');
  return [...metas].some(({ content }) => content.split(',').some((policy) => {
    for (const directive of policy.split(';')) {
      const [name, ...sources] = directive.toLowerCase().split(/[\t\n\f\r ]+/).filter(Boolean);
      if (name === 'frame-src') return sources.length === 1 && sources[0] === "'none'";
    }
    return false;
  }));
}

/**
 * Check the embedding page before creating a napplet iframe. Header-only
 * hosts can call {@link installNappletFramePolicy} before this check.
 * On a live page, install a fresh enforcing policy once. The DOM alone
 * cannot distinguish a parsed meta from one edited after parsing.
 *
 * @param doc - The document that will own the frame.
 * @returns Nothing when the page declares the required policy.
 * @throws If the host cannot establish the frame restriction.
 * @example
 * ```ts
 * assertNappletFramePolicy(document);
 * const frame = document.createElement('iframe');
 * ```
 */
export function assertNappletFramePolicy(doc: Document): void {
  if (!doc || !hasNappletFramePolicy(doc)) {
    throw new Error(`[kehto] Missing frame-src lock. Add renderNappletFramePolicyMeta() to the host head or call installNappletFramePolicy(document) before creating any napplet iframe.`);
  }
  if (doc.defaultView) installNappletFramePolicy(doc);
}

const installed = new WeakSet<Document>();

/**
 * Apply the NIP-5D frame restriction to the entire embedding document.
 * Use on a dedicated host page before creating frames, including when a
 * response header already enforces the policy. Browsers hide that header.
 *
 * @param doc - The embedding HTML document.
 * @returns Nothing once the policy is installed.
 * @throws If there is no document head or the policy cannot be installed.
 * @example
 * ```ts
 * installNappletFramePolicy(document);
 * ```
 */
export function installNappletFramePolicy(doc: Document): void {
  if (!doc.head) throw new Error('[kehto] Cannot install the frame-src lock without a document head.');
  if (!installed.has(doc) || !hasNappletFramePolicy(doc)) {
    // Set both attributes before insertion. Changes to a parsed meta are ignored.
    const meta = doc.createElement('meta');
    meta.httpEquiv = 'Content-Security-Policy';
    meta.content = NAPPLET_FRAME_POLICY;
    doc.head.append(meta);
    if (!hasNappletFramePolicy(doc)) throw new Error('[kehto] Could not install the frame-src lock.');
    installed.add(doc);
  }
}
