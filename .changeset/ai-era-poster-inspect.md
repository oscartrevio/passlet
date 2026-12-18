---
"passlet": minor
---

- Add Apple iOS 27+ Poster Generic Pass support (`apple.poster`, `apple.artwork`, `apple.primaryLogo`, `apple.secondaryLogo`, `apple.featuredActions`, `field.footer()`, and `field.additionalInfo()`), emitting `posterGeneric` alongside the legacy style dictionary for backward compatibility.
- Eagerly validate Apple `signerCert` `UID`/`OU` attributes against `passTypeIdentifier` and `teamId` in `new Wallet()`, throwing `APPLE_INVALID_SIGNER_CERT` instead of silently producing an unreadable `.pkpass`.
- Export zero-dependency `passlet/inspect` (`inspectPkpass`, `inspectGoogleJwt`, `validateTemplateInput`), `passlet/testing` (`createTestAppleCredentials`, `createTestGoogleCredentials`, `createMemoryRegistrations`, `TEST_PNG`), and the `passlet` CLI (`inspect`, `validate`, `doctor`, `errors`).
- Include `SKILL.md` in the published npm tarball for offline AI agent discovery.
