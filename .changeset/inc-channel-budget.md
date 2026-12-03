---
'@kehto/runtime': patch
---

Stop charging established NAP-INC channel traffic. `inc.channel.emit` and `inc.channel.broadcast` no longer spend the permission coordinator's shared storage/INC/config budget and no longer pass the legacy Firewall gate, so a sustained channel stream is not silently dropped. `inc.channel.open` is still charged and still gets its correlated `rate limit exceeded` denial (NAP-INC master `377bf939`, auth-on-open).
