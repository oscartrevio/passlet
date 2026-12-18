# Serving Passes

Pass files and Google save links contain signed, recipient-specific data. Always authenticate the caller before issuing a pass, serve over HTTPS, and disable caching.

## Apple `.pkpass` headers

```http
Content-Type: application/vnd.apple.pkpass
Content-Disposition: attachment; filename="member-123.pkpass"
Content-Length: 24576
Cache-Control: no-store, private
```

- Use the exported `APPLE_PASS_CONTENT_TYPE` constant (`application/vnd.apple.pkpass`). iOS Safari ignores passes served under `application/octet-stream` or with a `; charset=...` suffix.
- For `.pkpasses` bundles returned by `wallet.createBundle()`, use `APPLE_PASSES_CONTENT_TYPE` (`application/vnd.apple.pkpasses`) and a `.pkpasses` filename.
- Sanitize `serialNumber` before putting it in `Content-Disposition`.
- On `node:http` / Express, send `Buffer.from(apple)` with `res.end(...)` so the framework does not alter headers or add an ETag. On Fetch-based frameworks (Next.js App Router, Hono), pass `apple` directly to `new Response(apple, { headers })`.

## Google save URL

```ts
import { googleSaveUrl } from "passlet";

const url = googleSaveUrl(googleJwt);
// → "https://pay.google.com/gp/v/save/<jwt>"
```

Either respond `302 Found` with `Location: url` and `Cache-Control: no-store, private`, or return the URL in JSON for an official "Add to Google Wallet" button (remember to add your frontend origin to `google.origins`).

## Framework checklists

- **Next.js App Router:** add `export const runtime = "nodejs"` and `export const dynamic = "force-dynamic"` to every pass route handler.
- **Express 5:** mount `wallet.handler` with `app.use(prefix, toNodeListener(wallet.handler))` **before** `express.json()` so passlet reads the raw body stream.
- **Hono:** use `@hono/node-server`; pass `wallet.handler` directly to `app.all("/api/wallet/*", (c) => wallet.handler(c.req.raw))`.

See runnable code in [examples/](../examples/README.md).
