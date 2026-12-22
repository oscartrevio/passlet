---
name: passlet
description: Generate, update, bundle, and inspect Apple Wallet and Google Wallet passes with the passlet library. Use when issuing loyalty cards, event tickets, boarding passes, coupons, gift cards, generic passes, or Apple poster generic passes.
license: MIT
metadata:
  author: oscartrevio
---

## Setup

Install `passlet` (ES module; Node.js 20.19+ or 22.12+, where `require("passlet")` also works) and follow the [Credentials guide](https://passlet.oscartrev.io/docs/credentials.md). Generate passes on the server; never expose private keys in client code. Reuse one `Wallet` and its templates per process.

Configure `apple`, `google`, or both:

- **Apple:** Pass Type ID certificate (`signerCert`), unencrypted RSA PEM private key (`signerKey`, or external `signer`), matching WWDR PEM certificate (`wwdr`), `passTypeIdentifier`, and `teamId`. `new Wallet()` validates the cert chain, key match, and certificate `UID`/`OU` against `passTypeIdentifier`/`teamId`.
- **Google:** `issuerId`, `clientEmail`, and `privateKey` from a service-account JSON key. Grant `clientEmail` **Developer** access in the Google Pay & Wallet Console.

## Define and issue

Use `wallet.loyalty`, `wallet.eventTicket`, `wallet.boardingPass`, `wallet.coupon`, `wallet.giftCard`, or `wallet.generic`. Templates hold shared configuration; `create()` supplies recipient data.

```ts
import { readFile } from "node:fs/promises";

import { field } from "passlet";

const pass = wallet.eventTicket({
  id: "summer-fest",
  name: "Summer Fest",
  color: "#1c1917",
  apple: {
    icon: {
      base: await readFile("./assets/icon.png"),
      retina: await readFile("./assets/icon@2x.png"),
    },
  },
  fields: [
    field.primary("event", "Event", "Summer Fest"),
    field.secondary("seat", "Seat"),
    field.back("terms", "Terms", "No refunds."),
  ],
});

const { apple, google } = await pass.create({
  serialNumber: "ticket-2444",
  values: { seat: "A12" },
  barcode: { format: "QR", value: "TICKET-2444" },
});
```

### Template & content rules

- Keep template `id` stable and each recipient's `serialNumber` unique. With Google configured, both may contain only `A-Z a-z 0-9 . _ -` (prefer `crypto.randomUUID()` for serials).
- Field builders: `header`, `primary`, `secondary`, `auxiliary`, `back`, plus `footer` and `additionalInfo` for Apple poster passes. Their third argument is a default value or a `FieldDef` options object.
- `values` override defaults; an omitted key keeps its default; `null` hides the field (and clears it on Google updates).
- `color` is the shared six-digit hex background (`#rrggbb`). Apple-only colors and images go under `apple`; Google images go under `google`.
- Apple accepts image bytes (`Uint8Array`) or `http(s)` URLs and requires `apple.icon`. Google accepts public URLs only (never bytes); loyalty and transit passes require `google.logo`.
- Apple iOS 27+ Poster Generic Pass: set `apple.poster: true` (emits `posterGeneric` alongside the legacy style dictionary for backward compatibility), `apple.artwork` (unblurred 358×448 @1x), optional `apple.primaryLogo`, `apple.featuredActions` (e.g. `membershipBenefits`, `place`, `viewSchedule`), and `field.footer()` / `field.additionalInfo()`.
- Barcode formats are case-sensitive: `QR` (default), `PDF417`, `Aztec`, `Code128`, `Code39`, `Codabar`, `EAN13`, `ITF`.
- Air flights require `carrier`, `flightNumber`, `origin`, `destination`, `departure`, and for Google a passenger name (`values.passengerName` or a `passengerName` field). Boarding passes require `transitType` for Apple; ground transport opts into `google.transit`.
- Dates take W3C timestamps with a time zone (`"2026-12-09T13:00-07:00"` or `"2026-12-09T20:00:00Z"`); event and flight times may omit the zone.
- Google `appLinkData` takes `android: { packageName }`, `web: { uri, description }`, and `displayText` (at most 30 chars); Google no longer supports iOS app links.

## Serve & bundle

- **Apple:** `apple` is a `Uint8Array<ArrayBuffer>`. Serve verbatim with `APPLE_PASS_CONTENT_TYPE`, a `.pkpass` filename, `Content-Length`, and `Cache-Control: no-store, private`.
- **Google:** `google` is a JWT string. Redirect `302` to `googleSaveUrl(google)` (with `Cache-Control: no-store, private`) or pass it to an "Add to Google Wallet" button.
- Unconfigured providers return `null`; check outputs before using them. Any image URL that fails to load rejects `create()`.
- **Bundles:** `wallet.createBundle([{ template, content }, ...])` issues 1 to 10 passes with distinct serial numbers (`PASS_BUNDLE_INVALID` otherwise). `apple` is always a `.pkpasses` bundle (`APPLE_PASSES_CONTENT_TYPE`); `google` is one JWT covering all passes. Set `content.group` to group related passes.

## Update, publish, message, and expire

### Shared update flow

Keep pass state in your database and pass `load(serialNumber)` to `new Wallet()`, returning `{ template, content, updatedAt }` or `null` (build `content` with the same helper used for `create()`). Bump `updatedAt`, save first, then call:

```ts
await wallet.update(serialNumber, { notify: true });
```

### Apple web service & APNs

- Configure `apple.webService: { url, secret, registrations, onError?, push? }`. Generate `secret` once (`openssl rand -base64 32`) and never rotate it — issued pass tokens derive from it. `push: { cert, key }` is required when signing with an external `signer`.
- Implement `registrations` (`add`, `remove`, `devices`, `serialNumbers`, and optionally `updatablePasses(deviceLibraryIdentifier, passesUpdatedSince)`) on a real database, never an in-memory map on serverless.
- Mount `wallet.handler` at `url`:
  - Next.js: `app/api/wallet/[...path]/route.ts` exporting `GET`, `POST`, `DELETE` with `export const runtime = "nodejs"`.
  - Express: `app.use("/api/wallet", toNodeListener(wallet.handler))` **before** body parsers.
  - Hono: `app.all("/api/wallet/*", (c) => wallet.handler(c.req.raw))`.
- Apple shows a lock-screen notification only for fields whose `changeMessage` contains `%@`.
- Void an Apple pass by returning `content: { ...content, apple: { voided: true } }` in the `LoadedPass` from `load` and calling `wallet.update(serialNumber)`.

### Google publish, messages, and expiration

- **Class changes:** `create()` creates a missing class but never overwrites an existing one. Call `await pass.publish()` from setup/deploy code after changing shared template config; it patches only passlet-owned fields so out-of-band edits (like a flight gate) survive.
- **Notifications:** `wallet.update(serial, { notify: true })` alerts only for Google's allowlisted fields (loyalty `points`, event `seat`/`row`/`section`/`gate`, flight `seat`), max 3/day/pass, and does nothing on generic passes.
- **Messages:** `await pass.sendMessage(serialNumber, { header, body, messageType: "TEXT_AND_NOTIFY" })` sends a Google push notification (max 3/day/pass; use `"TEXT"` beyond that). Store sent messages in `content.google.messages` too so later `wallet.update()` calls preserve them.
- **Expire:** `await pass.expire(serialNumber)` moves a Google object to `EXPIRED` (Google cannot delete passes) and throws `GOOGLE_NOT_CONFIGURED` without Google credentials.

## Verify locally (without a phone)

- **CLI:**
  - `npx passlet doctor --json` — verifies Apple cert chain, UID/OU match, expiry, Google RSA key, and `GOOGLE_LOGO_URL`.
  - `npx passlet inspect ./pass.pkpass --json` — checks ZIP integrity, `pass.json`, `manifest.json` SHA-1s, PKCS#7 signature & chain, and silent iOS rejection rules. Also accepts a Google JWT or save URL.
  - `npx passlet validate ./template.json --content ./content.json --json` — validates inputs against passlet's exact schema with no credentials.
  - `npx passlet errors [CODE] --json` — queries the structured error catalog.
- **Programmatic:** import `inspectPkpass`, `inspectGoogleJwt`, `validateTemplateInput` from `passlet/inspect`, and `createTestAppleCredentials`, `createTestGoogleCredentials`, `createMemoryRegistrations`, `TEST_PNG` from `passlet/testing`.

## Failures

Catch `WalletError` around `new Wallet()`, template factories, and async calls. Contract: `code`, `status`, `message`, `why`, `fix`, plus `issues` (schema errors), `retryAfter` (Google HTTP delays in seconds), and `results` (`{ apple, google }` `PromiseSettledResult` when both wallets are configured — including `APPLE_REGISTRATIONS_FAILED`).

Branch on `code`, never message text. Only two automatic retries exist: refreshing an expired/rejected cached Google access token once, and retrying APNs pushes dropped by a closed connection once. Keep `cause`, private keys, `.pkpass` bytes, and JWTs out of public logs and responses.

Full guides and auto-generated error catalog: [passlet.oscartrev.io/llms-full.txt](https://passlet.oscartrev.io/llms-full.txt) · [docs/errors.md](https://passlet.oscartrev.io/docs/errors.md) · [examples](https://github.com/oscartrevio/passlet/tree/main/examples).
