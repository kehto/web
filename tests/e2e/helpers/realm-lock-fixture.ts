/**
 * Prepare a lock-battery fixture for the realm-lock e2e specs.
 *
 * The realm locks are on by default in `prepareNappletSrcdoc`, so these specs pass every lock explicitly: a flag the
 * test does not name is `false`, which keeps each test's "lock on" / "no lock" meaning exact.
 *
 * `prepareNappletSrcdoc` also scans the bytes while a lock is on. The specs run it in Node, where there is no
 * `DOMParser`, so the scan uses its conservative lexical backstop, which flags the frame and hint tokens the batteries
 * carry as script string literals. A browser host parses them correctly and never instantiates script text. So the
 * scan sees only the fixture head (the part that sets up the document) and the body is spliced in afterwards; the CSP
 * and the realm lock still precede every authored byte. The byte scan itself is covered by the scan unit tests and by
 * the "static markup" tests in each spec.
 */
import { prepareNappletSrcdoc } from '../../../packages/shell/dist/index.js';
import type { NappletSrcdocOptions } from '../../../packages/shell/dist/index.js';

/** The realm locks a fixture asks for; unnamed locks are off. */
export interface FixtureLocks {
  readonly nestedContextLock?: boolean;
  readonly resourceHintLock?: boolean;
}

/**
 * @param html - Fixture document; must contain `</head>` when any lock is on.
 * @param options - Srcdoc options other than the locks.
 * @param locks - Locks the test turns on; omitted means no lock.
 * @returns The prepared srcdoc.
 */
export function prepareFixtureSrcdoc(
  html: string,
  options: Omit<NappletSrcdocOptions, 'experimental'>,
  locks: FixtureLocks = {},
): string {
  const experimental = { nestedContextLock: locks.nestedContextLock === true, resourceHintLock: locks.resourceHintLock === true };
  if (!experimental.nestedContextLock && !experimental.resourceHintLock) return prepareNappletSrcdoc(html, { ...options, experimental });
  const split = html.indexOf('</head>');
  if (split < 0) throw new Error('lock fixture needs a </head> to splice its body after');
  const head = html.slice(0, split + '</head>'.length);
  const prepared = prepareNappletSrcdoc(`${head}</html>`, { ...options, experimental });
  return `${prepared.slice(0, -'</html>'.length)}${html.slice(split + '</head>'.length)}`;
}
