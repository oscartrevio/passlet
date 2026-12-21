---
"passlet": patch
---

Default `createTestAppleCredentials()` in `passlet/testing` to 2048-bit RSA keys for OpenSSL 3 and Bun TLS compatibility, and simplify `passlet` CLI argument and `.env` parsing using Node's built-in `node:util` helpers.
