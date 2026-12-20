<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/oscartrevio/passlet/main/.github/assets/header-dark.svg">
  <img src="https://raw.githubusercontent.com/oscartrevio/passlet/main/.github/assets/header.svg" alt="Passlet" width="100%">
</picture>

<h3>Apple Wallet and Google Wallet passes from one TypeScript API</h3>

<p>
  <a href="https://www.npmjs.com/package/passlet"><img src="https://img.shields.io/npm/v/passlet?style=flat-square&color=000" alt="npm"></a>
  <a href="https://github.com/oscartrevio/passlet/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/oscartrevio/passlet/ci.yml?branch=main&style=flat-square&label=CI" alt="CI"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-000?style=flat-square" alt="License: MIT"></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-strict-000?style=flat-square" alt="TypeScript: strict"></a>
</p>

<p>
  <a href="https://passlet.oscartrev.io"><b>Playground</b></a>
  &nbsp;·&nbsp;
  <a href="docs/getting-started.md">Docs</a>
  &nbsp;·&nbsp;
  <a href="examples/README.md">Examples</a>
  &nbsp;·&nbsp;
  <a href="packages/passlet/CHANGELOG.md">Changelog</a>
</p>

</div>

## What is this?

Apple and Google both put cards in a phone's wallet: loyalty cards, tickets, boarding passes. They agree on nothing else. Apple wants a signed `.pkpass` archive; Google wants a JWT backed by a REST API, with different field names, layouts and rules.

Passlet lets you describe a pass once. One call returns a signed `.pkpass` for Apple and a save link for Google, and one more keeps both up to date on the holder's phone.

## Quick start

```sh
npm install passlet
```

```ts
import { field, Wallet } from "passlet";

const wallet = new Wallet({
  apple: appleCredentials,
  google: googleCredentials,
});

const rewards = wallet.loyalty({
  id: "rewards",
  name: "Coffee Club",
  apple: { icon: "https://example.com/icon.png" },
  google: { logo: "https://example.com/logo.png" },
  fields: [field.primary("points", "Points")],
});

const pass = await rewards.create({
  serialNumber: "member-123",
  values: { points: "1250" },
});
// pass.apple → .pkpass bytes · pass.google → JWT for googleSaveUrl()
```

Runs on the server, Node.js 20.19+ or 22.12+, with no dependencies. Leave out either wallet to use just one. Getting credentials: [Credentials](docs/credentials.md).

## Pass types

| Method | For | Apple | Google |
| --- | --- | --- | --- |
| `loyalty()` | Rewards and memberships | Store card | Loyalty |
| `eventTicket()` | Concerts, matches, conferences | Event ticket | Event ticket |
| `boardingPass()` | Flights, trains, buses, ferries | Boarding pass | Flight or transit |
| `coupon()` | Offers and discounts | Coupon | Offer |
| `giftCard()` | Prepaid balances | Store card | Gift card |
| `generic()` | Anything else | Generic | Generic |

## Features

- Apple and Google from one definition: a signed `.pkpass` and a Google save link from the same call
- Fields on the front and back, with date, number and currency formatting
- Barcodes: QR, PDF417, Aztec, Code 128 and more, plus rotating codes on Google
- Images from URLs or bytes: icons, logos, strips, thumbnails and Google hero images
- Translations for every field, in both wallets
- Lock-screen relevance by date and location, and NFC (Apple NFC passes, Google Smart Tap)
- Updates after issue, with a notification on the holder's phone when a value changes
- Several passes in one download, like a family's tickets or every leg of a trip
- Apple iOS 27+ Poster Generic Passes (`apple.poster: true`) and Featured Actions
- Built-in CLI (`npx passlet inspect`, `doctor`, `validate`, `errors`) plus `passlet/inspect` and `passlet/testing` for verification without a phone

## Documentation

- [Getting started](docs/getting-started.md): first pass for both wallets
- [Credentials](docs/credentials.md): Apple certificates and Google service accounts
- [Pass types](docs/pass-types.md): what each type supports on each wallet, including Poster Generic Passes
- [Fields and layout](docs/fields-and-layout.md): slots, formatting, change messages
- [Images, barcodes and localization](docs/images-barcodes-and-localization.md)
- [Serving passes](docs/serving-passes.md): headers, save links, caching
- [Several passes at once](docs/multiple-passes.md): bundles and grouping
- [Updating passes](docs/updating-passes.md): `load`, the web service, notifications, messages
- [Deploying and external signers](docs/deploying.md): KMS/HSM signers, production checklist, CLI & testing helpers
- [Errors](docs/errors.md): auto-generated catalog of every `WalletError` code
- [Examples](examples/README.md): Express, Hono and Next.js servers
- Upgrading: [to v4](https://github.com/oscartrevio/passlet/releases/tag/passlet%404.0.0) · [to v3](https://github.com/oscartrevio/passlet/releases/tag/passlet%403.0.0)
- For AI agents: [llms.txt](https://passlet.oscartrev.io/llms.txt) · [llms-full.txt](https://passlet.oscartrev.io/llms-full.txt) · [skill.md](https://passlet.oscartrev.io/skill.md) · MCP endpoint at `https://passlet.oscartrev.io/mcp` (`npx skills add oscartrevio/passlet`)

## Contributing

Issues and PRs welcome. Setup, tests and releases are in [CONTRIBUTING.md](CONTRIBUTING.md); report security issues as described in [SECURITY.md](SECURITY.md).

## License

[MIT](./LICENSE)

---

Built by [Oscar Treviño](https://www.oscartrev.io)
