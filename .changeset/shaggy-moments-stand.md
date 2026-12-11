---
'tuf-js': patch
---

Write downloaded targets atomically: copy to a temp file in the target directory, then rename it into place, instead of copying directly to the final path. A direct copy let a concurrent reader of the same target path observe a partially-written file (see sigstore/sigstore-js#1752, filed against a downstream consumer of `downloadTarget`).
