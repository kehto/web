/**
 * acl-state.ts — ACL state container with persistence hooks.
 *
 * Wraps @kehto/acl's pure functions with persistence via
 * AclPersistence. No localStorage or DOM references.
 */

import type { Capability } from '@kehto/acl/capabilities';
import type { AclState, Identity } from '@kehto/acl';
import {
  createState, check, grant, revoke, block, unblock,
  serialize, deserialize, getQuota, setQuota,
  CAP_RELAY_READ, CAP_RELAY_WRITE, CAP_CACHE_READ, CAP_CACHE_WRITE,
  CAP_HOTKEY_FORWARD,
  CAP_STATE_READ, CAP_STATE_WRITE,
  toKey,
} from '@kehto/acl';
import type { AclPersistence, AclEntryExternal } from './types.js';

// The runtime compiles without the DOM lib; hosts provide console.
declare const console: { warn(message: string): void };

const CAP_IDENTITY_READ  = 1 << 5;    // 32  (reclaimed from CAP_SIGN_EVENT)
const CAP_KEYS_BIND      = 1 << 6;    // 64  (reclaimed from CAP_SIGN_NIP04)
const CAP_KEYS_FORWARD   = 1 << 7;    // 128 (reclaimed from CAP_SIGN_NIP44)
const CAP_MEDIA_CONTROL  = 1 << 10;   // 1024
const CAP_NOTIFY_SEND    = 1 << 11;   // 2048
const CAP_NOTIFY_CHANNEL = 1 << 12;   // 4096
const CAP_THEME_READ     = 1 << 13;   // 8192
const CAP_CONFIG_READ    = 1 << 14;   // 16384 (v1.7 Phase 39 NAP-CONFIG)
const CAP_RESOURCE_FETCH = 1 << 15;   // 32768 (v1.7 Phase 40 NAP-RESOURCE)
// 1 << 16 (65536) RETIRED — was identity:decrypt (v1.8); removed as a spec
// violation. Left as a permanent gap; do NOT reuse this bit (persisted ACL
// grants are bitfields — reassigning it would silently re-grant old state).
const CAP_CVM_CALL       = 1 << 17;   // 131072 (NAP-CVM ContextVM bridge)
const CAP_OUTBOX_READ    = 1 << 18;   // 262144 (NAP-OUTBOX read-side routing)
const CAP_OUTBOX_WRITE   = 1 << 19;   // 524288 (NAP-OUTBOX shell-signed publish)
const CAP_UPLOAD_WRITE   = 1 << 20;   // 1048576 (NAP-UPLOAD shell-mediated upload)
const CAP_INTENT_READ    = 1 << 21;   // 2097152 (NAP-INTENT archetype introspection)
const CAP_INTENT_WRITE   = 1 << 22;   // 4194304 (NAP-INTENT cross-napplet dispatch)
const CAP_DM_READ        = 1 << 23;   // 8388608 (NAP-DM read/history/subscription)
const CAP_DM_WRITE       = 1 << 24;   // 16777216 (NAP-DM send)
const CAP_FS_READ        = 1 << 25;   // 33554432 (NAP-FS discovery/read/watch)
const CAP_FS_WRITE       = 1 << 26;   // 67108864 (NAP-FS mutations)
const CAP_LLM_GENERATE   = 1 << 27;   // 134217728 (NAP-LLM user-selected inference)
const CAP_INC_EMIT       = 1 << 28;   // 268435456 (NAP-INC topic emit)
const CAP_INC_SUBSCRIBE  = 1 << 29;   // 536870912 (NAP-INC topic subscribe + inc.event)
const CAP_INC_CHANNEL    = 1 << 30;   // 1073741824 (NAP-INC channel open/target)
// 1 << 31 is the sign bit of JavaScript bitwise operators: the runtime layout
// is full. A further capability needs a wider representation, not this bit.

/**
 * Runtime capability-layout revision stamped on persisted ACL state.
 *
 * - absent/0: INC borrowed `relay:read`/`relay:write` (before kehto/web#548).
 * - 1: INC has `inc:emit`, `inc:subscribe` and `inc:channel`.
 */
const ACL_STATE_REVISION = 1;

const CAP_MAP: Record<Capability, number> = {
  'relay:read': CAP_RELAY_READ,
  'relay:write': CAP_RELAY_WRITE,
  'cache:read': CAP_CACHE_READ,
  'cache:write': CAP_CACHE_WRITE,
  'hotkey:forward': CAP_HOTKEY_FORWARD,
  'state:read': CAP_STATE_READ,
  'state:write': CAP_STATE_WRITE,
  'identity:read': CAP_IDENTITY_READ,
  'keys:bind': CAP_KEYS_BIND,
  'keys:forward': CAP_KEYS_FORWARD,
  'media:control': CAP_MEDIA_CONTROL,
  'notify:send': CAP_NOTIFY_SEND,
  'notify:channel': CAP_NOTIFY_CHANNEL,
  'theme:read': CAP_THEME_READ,
  'config:read': CAP_CONFIG_READ,
  'resource:fetch': CAP_RESOURCE_FETCH,
  'cvm:call': CAP_CVM_CALL,
  'outbox:read': CAP_OUTBOX_READ,
  'outbox:write': CAP_OUTBOX_WRITE,
  'upload:write': CAP_UPLOAD_WRITE,
  'intent:read': CAP_INTENT_READ,
  'intent:write': CAP_INTENT_WRITE,
  'dm:read': CAP_DM_READ,
  'dm:write': CAP_DM_WRITE,
  'fs:read': CAP_FS_READ,
  'fs:write': CAP_FS_WRITE,
  'llm:generate': CAP_LLM_GENERATE,
  'inc:emit': CAP_INC_EMIT,
  'inc:subscribe': CAP_INC_SUBSCRIBE,
  'inc:channel': CAP_INC_CHANNEL,
};

const RUNTIME_CAP_ALL = Object.values(CAP_MAP).reduce((bits, bit) => bits | bit, 0);

function capToBit(cap: Capability): number {
  return CAP_MAP[cap] ?? 0;
}

/** Convert a bitfield to an array of capability strings. */
function bitsToCapabilities(bits: number): Capability[] {
  const result: Capability[] = [];
  for (const [cap, bit] of Object.entries(CAP_MAP)) {
    if (bits & bit) result.push(cap as Capability);
  }
  return result;
}

/**
 * KEHTO_ACL_INC_CAPS_MIGRATED: carry relay-borrowed INC grants into INC's own
 * capabilities once. A pre-revision-1 entry that held `relay:write` gains
 * `inc:emit`; one that held `relay:read` gains `inc:subscribe` and
 * `inc:channel`, so a napplet keeps exactly the INC access it had. The state is
 * stamped with revision 1, so after the next persist a later INC revoke stays
 * revoked. Warns once per load that changed an entry, without identities.
 */
function migrateIncCapabilities(state: AclState): AclState {
  if ((state.revision ?? 0) >= ACL_STATE_REVISION) return state;
  let changed = 0;
  const entries: Record<string, AclState['entries'][string]> = {};
  for (const [key, entry] of Object.entries(state.entries)) {
    let caps = entry.caps;
    if (caps & CAP_RELAY_WRITE) caps |= CAP_INC_EMIT;
    if (caps & CAP_RELAY_READ) caps |= CAP_INC_SUBSCRIBE | CAP_INC_CHANNEL;
    if (caps !== entry.caps) changed += 1;
    entries[key] = caps === entry.caps ? entry : { ...entry, caps };
  }
  if (changed > 0) {
    console.warn(`KEHTO_ACL_INC_CAPS_MIGRATED: copied relay grants of ${changed} persisted ACL `
      + 'entr' + (changed === 1 ? 'y' : 'ies') + ' into inc:emit/inc:subscribe/inc:channel. NAP-INC no longer requires '
      + 'relay:read or relay:write; grant or revoke the inc:* capabilities instead. Call persist() to save the '
      + 'migrated state (warns once per load that migrates). See docs/compatibility.md.');
  }
  return { ...state, entries, revision: ACL_STATE_REVISION };
}

function toIdentity(pubkey: string, dTag: string, hash: string): Identity {
  return { pubkey, dTag, hash };
}

/** An ACL authority change that can invalidate runtime-owned routes. */
export type AclMutation =
  | { readonly type: 'revoke'; readonly dTag: string; readonly aggregateHash: string; readonly capability: Capability }
  | { readonly type: 'block'; readonly dTag: string; readonly aggregateHash: string };

/** Receives synchronous in-memory revoke/block changes, before any explicit persistence. */
export type AclMutationObserver = (mutation: AclMutation) => void;

/**
 * ACL state container — wraps @kehto/acl's pure functions with
 * persistence and a convenient imperative API.
 *
 * @example
 * ```ts
 * const aclState = createAclState(persistence);
 * aclState.load();
 * const allowed = aclState.check(pubkey, dTag, hash, 'relay:read');
 * ```
 */
export interface AclStateContainer {
  check(pubkey: string, dTag: string, aggregateHash: string, capability: Capability): boolean;
  grant(pubkey: string, dTag: string, aggregateHash: string, capability: Capability): void;
  revoke(pubkey: string, dTag: string, aggregateHash: string, capability: Capability): void;
  block(pubkey: string, dTag: string, aggregateHash: string): void;
  unblock(pubkey: string, dTag: string, aggregateHash: string): void;
  isBlocked(pubkey: string, dTag: string, aggregateHash: string): boolean;
  getEntry(pubkey: string, dTag: string, aggregateHash: string): AclEntryExternal | undefined;
  getAllEntries(): AclEntryExternal[];
  getStateQuota(pubkey: string, dTag: string, aggregateHash: string): number;
  /**
   * Set a principal's live storage quota without changing grants or stored data.
   * Call persist() separately to save the policy.
   * @param pubkey - Retained identity argument; policy is keyed by dTag and hash.
   * @param dTag - Verified napplet identifier.
   * @param aggregateHash - Verified artifact hash.
   * @param bytes - Integer byte count from zero through Number.MAX_SAFE_INTEGER.
   * @throws RangeError if bytes is not a non-negative safe integer.
   * @example
   * ```ts
   * acl.setStateQuota('', dTag, aggregateHash, 1024 * 1024);
   * acl.persist();
   * ```
   */
  setStateQuota(pubkey: string, dTag: string, aggregateHash: string, bytes: number): void;

  /**
   * Save live state without rolling back live policy on failure.
   * @returns True if the backend completed; false if it threw.
   * @example
   * ```ts
   * if (!acl.persist()) showSaveError();
   * ```
   */
  persist(): boolean;
  load(): void;
  /**
   * Reset live state to the configured default and attempt to clear storage.
   * @returns True if storage cleared; false if only the live reset succeeded.
   * @example
   * ```ts
   * if (!acl.clear()) showSaveError();
   * ```
   */
  clear(): boolean;
}

/**
 * Create an ACL state container backed by @kehto/acl and persisted
 * via the given persistence hooks.
 *
 * @param persistence - Storage backend for ACL state
 * @param defaultPolicy - Default ACL policy for unknown identities
 * @param onMutation - Internal runtime observer for revoke and block facts
 * @param pinDefaultPolicy - When true, `defaultPolicy` replaces the policy stored in persisted state on load
 * @returns An AclStateContainer instance
 *
 * @example
 * ```ts
 * const aclState = createAclState(persistence, 'permissive');
 * aclState.load();
 * ```
 */
export function createAclState(
  persistence: AclPersistence,
  defaultPolicy: 'permissive' | 'restrictive' = 'permissive',
  onMutation?: AclMutationObserver,
  pinDefaultPolicy = false,
): AclStateContainer {
  let state: AclState = { ...createState(defaultPolicy), revision: ACL_STATE_REVISION };

  function ensureRuntimeDefaultEntry(id: Identity): void {
    if (state.defaultPolicy !== 'permissive') return;
    if (state.entries[toKey(id)]) return;
    state = grant(state, id, RUNTIME_CAP_ALL);
  }

  return {
    check(pubkey: string, dTag: string, aggregateHash: string, capability: Capability): boolean {
      const id = toIdentity(pubkey, dTag, aggregateHash);
      return check(state, id, capToBit(capability));
    },

    grant(pubkey: string, dTag: string, aggregateHash: string, capability: Capability): void {
      const id = toIdentity(pubkey, dTag, aggregateHash);
      ensureRuntimeDefaultEntry(id);
      state = grant(state, id, capToBit(capability));
    },

    revoke(pubkey: string, dTag: string, aggregateHash: string, capability: Capability): void {
      const id = toIdentity(pubkey, dTag, aggregateHash);
      ensureRuntimeDefaultEntry(id);
      state = revoke(state, id, capToBit(capability));
      onMutation?.({ type: 'revoke', dTag, aggregateHash, capability });
    },

    block(pubkey: string, dTag: string, aggregateHash: string): void {
      const id = toIdentity(pubkey, dTag, aggregateHash);
      ensureRuntimeDefaultEntry(id);
      state = block(state, id);
      onMutation?.({ type: 'block', dTag, aggregateHash });
    },

    unblock(pubkey: string, dTag: string, aggregateHash: string): void {
      const id = toIdentity(pubkey, dTag, aggregateHash);
      ensureRuntimeDefaultEntry(id);
      state = unblock(state, id);
    },

    isBlocked(pubkey: string, dTag: string, aggregateHash: string): boolean {
      const id = toIdentity(pubkey, dTag, aggregateHash);
      // A blocked identity fails all checks — check with all runtime caps.
      // If blocked, check returns false even for all caps
      return !check(state, id, RUNTIME_CAP_ALL) && this.getEntry(pubkey, dTag, aggregateHash)?.blocked === true;
    },

    getEntry(pubkey: string, dTag: string, aggregateHash: string): AclEntryExternal | undefined {
      const id = toIdentity(pubkey, dTag, aggregateHash);
      const key = `${id.dTag}:${id.hash}`;
      const entry = state.entries[key];
      if (!entry) return undefined;
      return {
        pubkey: pubkey || '',
        dTag,
        aggregateHash,
        capabilities: bitsToCapabilities(entry.caps),
        blocked: entry.blocked,
        stateQuota: entry.quota,
      };
    },

    getAllEntries(): AclEntryExternal[] {
      return Object.entries(state.entries).map(([key, entry]) => {
        const separator = key.lastIndexOf(':');
        return {
          pubkey: '',
          dTag: key.slice(0, separator),
          aggregateHash: key.slice(separator + 1),
          capabilities: bitsToCapabilities(entry.caps),
          blocked: entry.blocked,
          stateQuota: entry.quota,
        };
      });
    },

    getStateQuota(pubkey: string, dTag: string, aggregateHash: string): number {
      const id = toIdentity(pubkey, dTag, aggregateHash);
      return getQuota(state, id);
    },

    setStateQuota(pubkey: string, dTag: string, aggregateHash: string, bytes: number): void {
      if (!Number.isSafeInteger(bytes) || bytes < 0) {
        throw new RangeError('State quota must be a non-negative safe integer byte count');
      }
      const id = toIdentity(pubkey, dTag, aggregateHash);
      ensureRuntimeDefaultEntry(id);
      state = setQuota(state, id, bytes);
    },

    persist(): boolean {
      try {
        persistence.persist(serialize(state));
        return true;
      } catch {
        return false;
      }
    },

    load(): void {
      try {
        const raw = persistence.load();
        if (!raw) return;
        const loaded = migrateIncCapabilities(deserialize(raw));
        state = pinDefaultPolicy ? { ...loaded, defaultPolicy } : loaded;
      } catch {
        state = { ...createState(defaultPolicy), revision: ACL_STATE_REVISION };
      }
    },

    clear(): boolean {
      state = { ...createState(defaultPolicy), revision: ACL_STATE_REVISION };
      try {
        persistence.persist('');
        return true;
      } catch {
        return false;
      }
    },
  };
}
