---
"passlet": patch
---

Harden Apple, Google, inspection, CLI, and test support after an audit:

- Apple: cap APNs HTTP/2 concurrent streams (`maxConcurrentStreams`) and unregister tokens on `DeviceTokenNotForTopic`; stream Apple image downloads with a 10 MB byte cap; encode `pass.strings` as UTF-16LE with a BOM; reject async `onLog` failures safely.
- Google: preserve nested objects on PATCH; tolerate 409 from `publishClass`; scope the class cache by vertical; support gift-card `pin` and localized `textModulesData`; make locale lookups prototype-safe.
- Schema: validate rotating barcodes and styled values more strictly.
- Inspection and CLI: guard `inspectPkpass` against ZIP bombs and duplicate entries; handle CMS `SignerInfo.sid` and `unsignedAttrs`; make `trustedRoot` optional; enforce object/base64url shapes in `inspectGoogleJwt`; report CLI errors gracefully; use valid `TEST_PNG` fixture bytes.
