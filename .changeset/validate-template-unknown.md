---
"passlet": patch
---

Widen `validateTemplateInput(template, content)` in `passlet/inspect` to accept `unknown` inputs so callers do not need type assertions on untrusted JSON, and reject falsy invalid `content` values instead of skipping validation.
