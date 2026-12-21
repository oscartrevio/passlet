# Updating Passes

Passlet treats your database as the single source of truth for issued passes. Save the new state first, bump `updatedAt`, then call `wallet.update(serialNumber, { notify: true })`.

## Architecture

1. Pass a `load(serialNumber)` callback to `new Wallet({ apple, google, load })` that returns `{ template, content, updatedAt }` or `null`. Build `content` with the exact same helper you use for `create()`.
2. For Apple updates, configure `apple.webService` and mount `wallet.handler` at `apple.webService.url`.
3. When your data changes, save it with a new `updatedAt`, then call `await wallet.update(serialNumber, { notify: true })`.

```ts
const wallet = new Wallet({
  apple: {
    ...appleCredentials,
    webService: {
      url: "https://example.com/api/wallet",
      secret: process.env.APPLE_WEB_SERVICE_SECRET!, // >= 32 chars, never rotate
      registrations: dbRegistrations,
      onError: (error, request) => console.error(request.url, error),
    },
  },
  google: googleCredentials,
  load: async (serialNumber) => {
    const row = await db.passes.findUnique({ where: { serialNumber } });
    if (!row) return null;
    return {
      template: rewardsCard,
      content: buildContent(row),
      updatedAt: row.updatedAt,
    };
  },
});
```

## Apple web service & APNs

- **Secret:** generate once with `openssl rand -base64 32` and keep it permanently in your secret manager. Every issued pass's `authenticationToken` derives from it via HMAC-SHA256.
- **Registrations storage:** implement `add`, `remove`, `devices`, `serialNumbers` (and optionally `updatablePasses(deviceLibraryIdentifier, passesUpdatedSince)` so device polls avoid calling `load` per pass) on a real database — never an in-memory map on serverless.
- **Mounting `wallet.handler`:**
  - Next.js App Router: `app/api/wallet/[...path]/route.ts` exporting `export const GET = wallet.handler; export const POST = wallet.handler; export const DELETE = wallet.handler;` with `export const runtime = "nodejs"`.
  - Express: `app.use("/api/wallet", toNodeListener(wallet.handler))` before body-parsing middleware.
  - Hono: `app.all("/api/wallet/*", (c) => wallet.handler(c.req.raw))`.
- **Notifications:** Apple displays a lock-screen alert only for fields whose `changeMessage` contains `"%@"`.
- **APNs connection:** create one `Wallet` per process and reuse it so `update()` reuses a single HTTP/2 APNs connection (closes automatically after 1 hour idle and never keeps the process alive).
- **Voiding an Apple pass:** return `content: { ...content, apple: { voided: true } }` from `load()` (as `LoadedPass.content`) and call `wallet.update(serialNumber)`.

## Google Wallet updates

- **Objects:** `wallet.update()` patches the existing Google object (or creates it if missing). Fields set to `null` in `values` are removed from the pass.
- **Notifications (`{ notify: true }`):** Google pushes notifications only for allowlisted fields (`points` on loyalty, `seat`/`row`/`section`/`gate` on event tickets, `seat` on flights), capped at 3 per pass per day. It has no effect on generic passes.
- **Messages (`pass.sendMessage`):** to send a notification or alert to any Google pass holder (including generic passes), call:

```ts
await pass.sendMessage(serialNumber, {
  header: "Gate update",
  body: "Now boarding at Gate B12.",
  messageType: "TEXT_AND_NOTIFY", // at most 3/day per pass; use "TEXT" beyond that
});
```

A later `wallet.update()` rewrites messages from `content.google.messages`, so persist sent messages there if you want them kept.

- **Publishing template changes (`pass.publish`):** `create()` creates missing Google classes but never overwrites an existing shared class. After changing template-level options, call `await pass.publish()` from a deploy script or admin task. It patches only the fields passlet owns, preserving out-of-band edits like a flight gate or terminal.
- **Expiring a Google pass (`pass.expire`):** Google's API cannot delete passes; `await pass.expire(serialNumber)` moves the object to `EXPIRED` (and later `update()`/`create()` calls preserve that state). Throws `GOOGLE_NOT_CONFIGURED` without Google credentials.

## Partial failures with both wallets configured

`create()`, `createBundle()`, and `update()` run both providers to completion even if one fails, then throw the first failure (Apple's, then Google's). Inspect `error.results.apple` and `error.results.google` (`PromiseSettledResult`) to see whether the other wallet already succeeded.
