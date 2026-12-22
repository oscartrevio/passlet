# Deploying & External Signers

## Production checklist

1. **Reuse one `Wallet` per process.** `Wallet` caches parsed X.509 certificates, downloaded Apple template images, Google OAuth tokens, known Google class IDs, and the persistent HTTP/2 APNs connection.
2. **Enforce HTTPS and `Cache-Control: no-store, private`.** iOS requires TLS in production and passes contain personal recipient data.
3. **Authenticate every request** that downloads a `.pkpass` or requests a Google save link.
4. **Monitor certificate expiry.** Apple Pass Type ID certificates expire after 1 year. Run `npx passlet doctor --json` in CI or a scheduled health check to alert before expiry.
5. **Runtime support:** Node.js 20.19+ or 22.12+. On Cloudflare Workers, enable `nodejs_compat`. Next.js route handlers must set `export const runtime = "nodejs"`.
6. **Google ID alphabet:** with Google configured, template `id`s and `serialNumber`s may contain only `A-Z a-z 0-9 . _ -`. Prefer `crypto.randomUUID()` for serial numbers.
7. **Validate Apple image URLs:** passlet downloads `apple` image URLs server-side. Never pass unvalidated user-supplied URLs into Apple image slots; validate and allowlist hosts first to prevent SSRF.

## External signers (KMS / HSM)

Keep your Apple private key inside AWS KMS, Google Cloud KMS, Azure Key Vault, or an HSM by supplying `apple.signer` instead of `apple.signerKey`:

```ts
const wallet = new Wallet({
  apple: {
    passTypeIdentifier: process.env.APPLE_PASS_TYPE_IDENTIFIER!,
    teamId: process.env.APPLE_TEAM_ID!,
    signerCert: process.env.APPLE_SIGNER_CERT!,
    wwdr: process.env.APPLE_WWDR!,
    signer: {
      digestAlgorithm: "sha256", // default; "sha1" also supported
      async sign(signedAttributes: Uint8Array) {
        // Compute RSASSA-PKCS1-v1_5 signature over the DER-encoded signedAttributes
        return await kmsSignRsassaPkcs1v15(signedAttributes);
      },
    },
    webService: {
      url: "https://example.com/api/wallet",
      secret: process.env.APPLE_WEB_SERVICE_SECRET!,
      registrations: dbRegistrations,
      // Required when using an external signer because APNs needs mTLS credentials:
      push: {
        cert: process.env.APPLE_SIGNER_CERT!,
        key: process.env.APPLE_PUSH_KEY!,
      },
    },
  },
});
```

Passlet verifies every external signature against `signerCert.publicKey` before sealing the `.pkpass` archive.

## Testing & Verification

Passlet ships two zero-dependency subpaths and a CLI for verifying passes without physical devices:

- **`passlet/inspect`:** `inspectPkpass(bytes)`, `inspectGoogleJwt(jwtOrUrl)`, `validateTemplateInput(template, content)`
- **`passlet/testing`:** `createTestAppleCredentials()`, `createTestGoogleCredentials()`, `createMemoryRegistrations()`, `TEST_PNG`
- **CLI (`npx passlet`):** `inspect`, `validate`, `doctor`, `errors` (all support `--json` for CI and coding agents)
