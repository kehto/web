/**
 * Canonical capability string constants for `@kehto/acl`.
 *
 * @module
 */
/**
 * All capability strings recognized by @kehto/acl.
 *
 * Ordering: v1.1 surface first (relay/cache/hotkey/state), then the
 * v1.2 additions for the seven naps + theme. The v1.1 `sign:event`,
 * `sign:nip04`, `sign:nip44` strings were intentionally removed — no
 * napplet-visible signing exists in canonical NIP-5D; signing flows
 * through shell-internal `relay.publishEncrypted` instead.
 */
export const ALL_CAPABILITIES = [
  // v1.1 kept:
  'relay:read', 'relay:write',
  'cache:read', 'cache:write',
  'hotkey:forward',
  'state:read', 'state:write',
  // v1.2 additions (seven naps + theme):
  'identity:read',
  'keys:bind', 'keys:forward',
  'media:control',
  'notify:send', 'notify:channel',
  'theme:read',
  // v1.7 Phase 39 — NAP-CONFIG reference service (9th domain):
  'config:read',
  // v1.7 Phase 40 — NAP-RESOURCE reference service (10th domain):
  'resource:fetch',
  // NAP-CVM — ContextVM bridge (11th domain): call MCP-over-Nostr servers.
  'cvm:call',
  // NAP-OUTBOX — outbox-aware relay routing (12th domain): read = query/
  // subscribe/resolveRelays/close; write = publish (shell-signed fanout).
  'outbox:read', 'outbox:write',
  // NAP-UPLOAD — shell-mediated file/blob upload (13th domain): a single write
  // cap gates the network-egress + identity-linking upload op; status queries
  // ride the same grant (a napplet only inspects its own uploads).
  'upload:write',
  // NAP-INTENT — archetype intent dispatch (14th domain): read = available/
  // handlers introspection (and receipt of shell pushes); write = invoke (the
  // focus-stealing cross-napplet dispatch op).
  'intent:read', 'intent:write',
  // NAP-DM — runtime-mediated direct messages: read = status/conversations/
  // messages/subscribe/unsubscribe and receive pushes; write = send.
  'dm:read', 'dm:write',
  // NAP-FS — runtime-owned virtual filesystem: discovery/read/list/pickers/
  // watches vs byte writes, create, delete, move, and save destinations.
  'fs:read', 'fs:write',
  // NAP-LLM — user-selected language model inference: one grant covers select/
  // describe/generate/cancel requests and receipt of results and deltas. Per-
  // generation disclosure consent is a separate runtime obligation, not an ACL bit.
  'llm:generate',
  // NAP-INC — inter-napplet communication, independent of relay access
  // (NAP-INC declares no dependency): emit = topic emit; subscribe = topic
  // subscribe/unsubscribe and receipt of inc.event; channel = open a channel
  // or be its target. Traffic on an open channel needs no further grant.
  'inc:emit', 'inc:subscribe', 'inc:channel',
] as const;

/** Union of every capability string in ALL_CAPABILITIES. */
export type Capability = typeof ALL_CAPABILITIES[number];

/** identity.getProfile/getFollows/getList/getZaps/getMutes/getBlocked/getBadges */
export const CAP_IDENTITY_READ   = 'identity:read' as const;
/** keys.registerAction / keys.unregisterAction / keys.bindings */
export const CAP_KEYS_BIND       = 'keys:bind' as const;
/** keys.forward / keys.action */
export const CAP_KEYS_FORWARD    = 'keys:forward' as const;
/** media.* (all actions) */
export const CAP_MEDIA_CONTROL   = 'media:control' as const;
/** notify.send / notify.dismiss / notify.badge / notify.action / notify.clicked / notify.dismissed / notify.controls / notify.send.result */
export const CAP_NOTIFY_SEND     = 'notify:send' as const;
/** notify.channel.register / notify.permission.request / notify.permission.result */
export const CAP_NOTIFY_CHANNEL  = 'notify:channel' as const;
/** theme.get / theme.changed */
export const CAP_THEME_READ      = 'theme:read' as const;
/** config.get / config.subscribe / config.unsubscribe / config.registerSchema / config.openSettings */
export const CAP_CONFIG_READ     = 'config:read' as const;
/** resource.bytes / resource.bytesMany / resource.cancel (inbound) + resource result/error pushes */
export const CAP_RESOURCE_FETCH  = 'resource:fetch' as const;
/** cvm.discover / cvm.request / cvm.close (inbound) + cvm.*.result / cvm.event (outbound) */
export const CAP_CVM_CALL        = 'cvm:call' as const;
/** outbox.query / outbox.subscribe / outbox.close / outbox.resolveRelays (read-side outbox access) */
export const CAP_OUTBOX_READ     = 'outbox:read' as const;
/** outbox.publish (shell-signed, outbox-aware publish fanout) */
export const CAP_OUTBOX_WRITE    = 'outbox:write' as const;
/** upload.upload / upload.status (shell-mediated file/blob upload + status query) */
export const CAP_UPLOAD_WRITE    = 'upload:write' as const;
/** intent.available / intent.handlers (read-side archetype introspection + push receipt) */
export const CAP_INTENT_READ     = 'intent:read' as const;
/** intent.invoke (focus-stealing cross-napplet archetype dispatch) */
export const CAP_INTENT_WRITE    = 'intent:write' as const;
/** dm.status / dm.conversations / dm.messages / dm.subscribe / dm.unsubscribe / dm.message */
export const CAP_DM_READ         = 'dm:read' as const;
/** dm.send */
export const CAP_DM_WRITE        = 'dm:write' as const;
/** fs.info / pickFile(s) / pickDirectory / stat / list / read / watch / unwatch / changed */
export const CAP_FS_READ         = 'fs:read' as const;
/** fs.pickSaveFile / write / mkdir / remove / move */
export const CAP_FS_WRITE        = 'fs:write' as const;
/** llm.select / llm.describe / llm.generate / llm.cancel (inbound) + llm.*.result / llm.delta (outbound) */
export const CAP_LLM_GENERATE    = 'llm:generate' as const;
/** inc.emit (topic emit to subscribed napplets) */
export const CAP_INC_EMIT        = 'inc:emit' as const;
/** inc.subscribe / inc.unsubscribe (inbound) + inc.event delivery */
export const CAP_INC_SUBSCRIBE   = 'inc:subscribe' as const;
/** inc.channel.open, as opener and as target; open channels need no further grant */
export const CAP_INC_CHANNEL     = 'inc:channel' as const;
