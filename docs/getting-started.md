# Getting Started

Passlet generates signed Apple Wallet `.pkpass` archives and Google Wallet save JWTs from one TypeScript API, with zero runtime dependencies.

## Prerequisites

- **Node.js 20.19+ or 22.12+** (ES module; `require("passlet")` also works in CommonJS apps on these Node versions).
- Server-side runtime only — never bundle signing keys or service-account credentials into client code.
- Credentials for Apple, Google, or both (see [Credentials](./credentials.md)). Omit either provider to issue passes for only one platform.

## Install

```sh
npm install passlet
```

## First pass

Construct one `Wallet` at startup and reuse it across requests. Define a template once, then call `create()` per recipient:

```ts
import { readFile } from "node:fs/promises";
import {
  APPLE_PASS_CONTENT_TYPE,
  field,
  googleSaveUrl,
  Wallet,
} from "passlet";

const wallet = new Wallet({
  apple: {
    passTypeIdentifier: process.env.APPLE_PASS_TYPE_IDENTIFIER!,
    teamId: process.env.APPLE_TEAM_ID!,
    signerCert: process.env.APPLE_SIGNER_CERT!,
    signerKey: process.env.APPLE_SIGNER_KEY!,
    wwdr: process.env.APPLE_WWDR!,
  },
  google: {
    issuerId: process.env.GOOGLE_ISSUER_ID!,
    clientEmail: process.env.GOOGLE_CLIENT_EMAIL!,
    privateKey: process.env.GOOGLE_PRIVATE_KEY!,
  },
});

const rewards = wallet.loyalty({
  id: "coffee-rewards",
  name: "Coffee Club",
  color: "#1c1917",
  apple: {
    icon: {
      base: await readFile("./assets/icon.png"),
      retina: await readFile("./assets/icon@2x.png"),
    },
  },
  google: {
    logo: "https://example.com/logo.png",
  },
  fields: [
    field.primary("points", "Points"),
    field.secondary("tier", "Tier", "Gold"),
    field.back("terms", "Terms", "Points expire after 12 months."),
  ],
});

const pass = await rewards.create({
  serialNumber: "member-123",
  values: { points: "1250" },
  barcode: { format: "QR", value: "MEMBER-123" },
});

// pass.apple  → Uint8Array<ArrayBuffer> (.pkpass) — serve with APPLE_PASS_CONTENT_TYPE
// pass.google → signed JWT string — redirect to googleSaveUrl(pass.google)
```

## Verify without a phone

Run the built-in CLI to validate credentials, templates, and signed `.pkpass` files locally:

```sh
npx passlet doctor
npx passlet inspect ./member-123.pkpass
npx passlet validate ./template.json
```

For automated tests without real Apple certificates, import `createTestAppleCredentials` and `inspectPkpass` from `passlet/testing` and `passlet/inspect`.

## Next steps

- [Credentials](./credentials.md) — set up Apple Pass Type ID certificates and Google service accounts
- [Pass types](./pass-types.md) — loyalty, event tickets, boarding passes, coupons, gift cards, generic, and Apple poster generic passes
- [Fields and layout](./fields-and-layout.md) — slots, date/number/currency formatting, change messages
- [Serving passes](./serving-passes.md) — required HTTP headers, caching, Next.js / Hono / Express setup
- [Updating passes](./updating-passes.md) — `load`, Apple web service (`wallet.handler`), APNs pushes, Google notifications
