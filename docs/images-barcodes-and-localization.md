# Images, Barcodes, Relevance, NFC, and Localization

## Images

### Apple Wallet

Apple embeds images inside the `.pkpass` archive. Supply either an `http(s)` URL (downloaded once per template and cached on the `Wallet` instance, 10 s timeout) or a `Uint8Array` / `Buffer`, either alone or with resolution variants:

```ts
apple: {
  icon: {
    base: icon1x,        // icon.png
    retina: icon2x,      // icon@2x.png
    superRetina: icon3x, // icon@3x.png
  },
  logo: logo2x,          // logo.png
  primaryLogo: pLogo,    // primaryLogo.png (poster / modern passes)
  secondaryLogo: sLogo,  // secondaryLogo.png (poster event tickets)
  strip: stripBytes,     // strip.png (coupons, store cards, event tickets)
  background: bgBytes,   // background.png (event tickets)
  artwork: artBytes,     // artwork.png (poster event tickets & poster generic, iOS 27+)
  thumbnail: thumbBytes, // thumbnail.png (generic, event tickets)
  footer: footerBytes,   // footer.png (boarding passes)
}
```

- `apple.icon` is required on every Apple pass (`APPLE_MISSING_ICON`).
- Any named image URL that fails to download rejects `create()`. Pass bytes to avoid runtime network fetches.
- On event tickets, `strip` cannot be combined with `background` or `thumbnail`.
- **Untrusted image URLs (SSRF):** passlet fetches `apple` image URLs server-side. Never pass raw user-supplied URLs into Apple image slots; validate or allowlist the scheme and host first.

### Google Wallet

Google fetches images from public HTTPS URLs — image bytes are not accepted.

- `google.logo` — required on loyalty and transit passes (`GOOGLE_MISSING_LOGO`).
- `google.wideLogo` — wide logo variant on supported layouts.
- `google.hero` — full-width hero image (Google recommends `1032×336`).
- `google.images` — image modules (`imageModulesData`) in pass details.

## Barcodes

Supported cross-platform formats (case-sensitive):

`QR` (default) · `PDF417` · `Aztec` · `Code128` · `Code39` · `Codabar` · `EAN13` · `ITF`

```ts
barcode: { format: "QR", value: "MEMBER-123", altText: "MEMBER-123" }
```

- Supply `barcodes: [...]` to emit multiple Apple barcodes (preferred format first, fallback after). Google keeps the first entry.
- Apple emits `QR`, `PDF417`, and `Aztec` in both `barcodes` and the legacy `barcode` key; `Code128` and iOS 27+ formats (`Code39`, `Codabar`, `EAN13`, `ITF`) are emitted in `barcodes` only.
- **Rotating barcodes (Google):** set `content.google.rotatingBarcode` with TOTP parameters for time-based rotating codes on Android.

## Relevance & NFC

- **Locations:** `locations: [{ latitude, longitude, altitude?, relevantText? }]` (up to 10 entries; Apple `locations`, Google `merchantLocations`).
- **Dates:** `apple.relevantDates` accepts moments (`{ date }`) or intervals (`{ startDate, endDate }`) as W3C timestamps with time zone. Event tickets and boarding passes derive relevance automatically from `startsAt`/`endsAt` or `departure`/`arrival` when zoned.
- **Beacons (Apple):** `apple.beacons: [{ proximityUUID, major?, minor?, relevantText? }]`.
- **Apple NFC:** `apple.nfc: { message, encryptionPublicKey, requiresAuthentication? }`.
- **Google Smart Tap:** `google.enableSmartTap: true` with `google.redemptionIssuers: [...]` on the template and `content.google.smartTapRedemptionValue` per recipient.

## Localization

Provide `locales` keyed by BCP 47 language tags (`"es"`, `"fr-CA"`, `"zh-Hans"`):

```ts
locales: {
  es: {
    name: "Club de Café",       // translates template.name
    points: "Puntos",           // translates field label for key "points"
    tier_value: "Oro",          // translates static field value for key "tier"
  },
}
```

- **Apple:** emitted as `<tag>.lproj/pass.strings` (UTF-16LE with BOM, as Apple specifies UTF-16 for non-ASCII strings: https://developer.apple.com/documentation/walletpasses/creating-the-source-for-a-pass). Unknown keys are written verbatim so you can also localize literal strings like `logoText`.
- **Google:** emitted as `translatedValues` on localized strings.
