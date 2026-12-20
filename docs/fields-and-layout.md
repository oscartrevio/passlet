# Fields and Layout

Build display fields with the `field` helper and pass them to `fields: [...]` on any template.

## Slots

| Builder | Apple `pass.json` | Google Wallet | Notes |
| --- | --- | --- | --- |
| `field.header(key, label, arg?)` | `headerFields` | `textModulesData` | Top-right corner; keep to 1 short field |
| `field.primary(key, label, arg?)` | `primaryFields` | `subheader`/`header` (generic) or convention slot | Prominent area; boarding passes place a transit icon between the 2 primary fields |
| `field.secondary(key, label, arg?)` | `secondaryFields` | `textModulesData` | Row below primary |
| `field.auxiliary(key, label, arg?)` | `auxiliaryFields` | `textModulesData` | Supports `{ row: 0 }` or `{ row: 1 }` on Apple event tickets |
| `field.back(key, label, arg?)` | `backFields` | `textModulesData` | Details screen; supports `attributedValue` HTML `<a>` links and `dataDetectorTypes` on Apple |
| `field.footer(key, label, arg?)` | `footerFields` | `textModulesData` | Footer of Apple `posterGeneric` passes (up to 2 fields, iOS 27+) |
| `field.additionalInfo(key, label, arg?)` | `additionalInfoFields` | `textModulesData` | Additional Info tile below Apple poster passes |

## Defaults, overrides, and hiding fields

The third argument to any `field.*()` builder is either a default string value or a full `FieldDef` options object:

```ts
fields: [
  field.primary("points", "Points", {
    value: "0",
    numberStyle: "decimal",
    changeMessage: "You now have %@ points!",
  }),
  field.secondary("tier", "Tier", "Bronze"),
  field.back("website", "Website", {
    value: "https://example.com",
    attributedValue: '<a href="https://example.com">Visit Coffee Club</a>',
    dataDetectorTypes: ["link"],
  }),
];
```

At `create()` or `load()` time:

- `values: { points: "1250" }` overrides the template default.
- Omitting a key keeps the template default (or omits the field if no default was set).
- `values: { tier: null }` hides the field for that recipient (and clears it on Google updates).

## Formatting

- **Dates & times:** set `dateStyle` and/or `timeStyle` (`"none" | "short" | "medium" | "long" | "full"`). Static date values must be W3C timestamps with a time zone (`"2026-12-09T13:00-07:00"` or `"2026-12-09T20:00:00Z"`). Optional `ignoresTimeZone` and `isRelative` apply on Apple.
- **Numbers & currency:** set `numberStyle` (`"decimal" | "percent" | "scientific" | "spellOut"`) and/or `currencyCode` (ISO 4217, e.g. `"USD"`). Static values must be numeric when `numberStyle` is set.
- **Alignment:** `textAlignment` (`"left" | "center" | "right" | "natural"`) applies to Apple header, secondary, and auxiliary fields.
- **Change messages:** `changeMessage` must include `"%@"` (e.g. `"Gate changed to %@"`). Apple Wallet only shows a lock-screen notification when an updated field has a `changeMessage` containing `"%@"`.
