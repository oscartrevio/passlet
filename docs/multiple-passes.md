# Multiple Passes & Grouping

Issue several passes in a single download — such as a family's event tickets or every leg of a multi-segment trip — with `wallet.createBundle()`.

## Issuing a bundle

```ts
const bundle = await wallet.createBundle([
  {
    template: concertTicket,
    content: {
      serialNumber: "order-42-seat-1",
      group: "order-42",
      values: { seat: "A12" },
      barcode: { format: "QR", value: "ORDER-42-1" },
    },
  },
  {
    template: concertTicket,
    content: {
      serialNumber: "order-42-seat-2",
      group: "order-42",
      values: { seat: "A13" },
      barcode: { format: "QR", value: "ORDER-42-2" },
    },
  },
]);
```

- **Limits:** 1 to 10 items, distinct `serialNumber` values, and at most 150 MB for the Apple bundle. Violations throw `PASS_BUNDLE_INVALID`.
- **Mixed templates:** items may mix different pass templates (even templates built by another `Wallet`, which are validated against the issuing `Wallet`'s credentials first).
- **Apple output (`bundle.apple`):** always a `.pkpasses` archive (even for 1 item). Serve with `APPLE_PASSES_CONTENT_TYPE` (`application/vnd.apple.pkpasses`) and a `.pkpasses` filename. Signing runs in parallel on Node's thread pool.
- **Google output (`bundle.google`):** one signed JWT referencing every object in the bundle. Pass it to `googleSaveUrl(bundle.google)` so one tap adds all passes.

## Grouping passes

Set the same `content.group` string on related passes:

- **Apple:** sets `groupingIdentifier` on `boardingPass` and `eventTicket` passes (the only two styles Apple groups).
- **Google:** sets `groupingInfo.groupingId` on every pass type.
