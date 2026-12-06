---
"@kehto/mocks": minor
---

Breaking: `MOCK_INC_TOPICS.shellStateGet` is removed. NAP-INC (napplet/naps#162 @ `005a70f`) dropped the `shell:*` topic prefix and forbids the runtime consuming a topic (`KEHTO_INC_SHELL_TOPICS_RETIRED`). The NAP-INC, NAP-IDENTITY, NAP-INTENT, NAP-SHELL and NAP-THEME spec refs move to master `005a70fd3e3f`; only `NAP-INC.md` changed upstream.
