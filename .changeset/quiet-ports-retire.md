---
"@kehto/shell": patch
---

Close transferred runtime worker ports when their frame registration ends. A replacement iframe can send its hello while the old session retires, and only the fresh registration receives subsequent deliveries.
