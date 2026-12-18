# Pass Types

Every pass type is created through a method on `Wallet`. One template produces both an Apple `.pkpass` and a Google Wallet class + object.

| Method | Apple style | Google vertical | Special requirements |
| --- | --- | --- | --- |
| `wallet.loyalty()` | `storeCard` | `loyaltyClass` / `loyaltyObject` | `google.logo` required with Google |
| `wallet.eventTicket()` | `eventTicket` | `eventTicketClass` / `eventTicketObject` | `startsAt`, `endsAt`, `venue: { name, address }` |
| `wallet.boardingPass()` | `boardingPass` | `flightClass` / `flightObject` (or `transit*`) | `transitType` for Apple; `carrier`, `flightNumber`, `origin`, `destination`, `departure` + `values.passengerName` for Google flights; `google.logo` for transit |
| `wallet.coupon()` | `coupon` | `offerClass` / `offerObject` | `redemptionChannel` (`"online" \| "instore" \| "both"`, defaults to `"both"`) |
| `wallet.giftCard()` | `storeCard` | `giftCardClass` / `giftCardObject` | `currency` (ISO 4217 for Google), `values.balance` decimal string |
| `wallet.generic()` | `generic` | `genericClass` / `genericObject` | General-purpose cards |

All pass types require `apple.icon` when Apple credentials are configured.

## Convention field keys

Passlet maps well-known field keys to native Google Wallet slots (and omits them from `textModulesData` so values never appear twice) and to Apple semantic tags:

- **Loyalty:** `points` → Google `loyaltyPoints` (allowlisted for `notify: true`), `member` → `accountName`, `memberId` → `accountId`.
- **Event ticket:** `seat`, `row`, `section`, `gate` → Google `seatInfo` (allowlisted for `notify: true`) and Apple `semantics.seats`; `venue` → Apple `semantics.venueName`.
- **Boarding pass (air):** `passengerName` (in `values.passengerName` or a `passengerName` field) → Google `passengerName`; `seat` → Google `boardingAndSeatingInfo.seatNumber` (allowlisted for `notify: true`) and Apple `semantics.seats`; `gate`, `terminal`, `boardingZone`/`boardingGroup` → Apple semantics.
- **Boarding pass (ground transit):** opt in with `google.transit` (`{ transitType, operatorName, originName, destinationName, ... }`) to issue Google `transitClass`/`transitObject` instead of `flightClass`.
- **Gift card:** `balance` → Google `balance` (decimal string with up to 6 fractional digits, converted to exact `micros`), `cardNumber` → `cardNumber`, `pin` → `pin`.

## Apple Poster Generic Passes & Featured Actions (iOS 27+)

Set `apple.poster: true` on any template (commonly `generic`, `loyalty`, `coupon`, or `giftCard`) to emit Apple's `posterGeneric` style dictionary alongside the legacy style dictionary for backward compatibility on devices before iOS 27:

```ts
const membership = wallet.generic({
  id: "museum-member",
  name: "Natural History Museum",
  color: "#1c1917",
  apple: {
    poster: true,
    icon,
    artwork: posterArtworkPng,      // 358×448 @1x unblurred artwork
    primaryLogo: primaryLogoPng,    // up to 126×30 @1x
    featuredActions: [
      {
        identifier: "benefits",
        type: "membershipBenefits",
        url: "https://museum.example.com/benefits",
      },
      {
        identifier: "directions",
        type: "place",
        url: "https://maps.apple.com/?q=Natural+History+Museum",
      },
    ],
  },
  google: {
    logo: "https://museum.example.com/logo.png",
    hero: "https://museum.example.com/poster.png",
  },
  fields: [
    field.header("memberNo", "Guest No."),
    field.primary("memberName", "Name"),
    field.footer("tier", "Tier", "Family Pass"),
    field.additionalInfo("hours", "Hours", "Daily 10am–5pm"),
    field.back("terms", "Terms", "Non-transferable."),
  ],
});
```

On iOS/watchOS 27+, Wallet prioritizes `posterGeneric` (combining primary/secondary/auxiliary into `primaryFields`, plus `headerFields`, `footerFields`, `additionalInfoFields`, and `backFields`). Older devices seamlessly fall back to the legacy `generic` / `storeCard` / `coupon` dictionary on the same pass.

## Apple Poster Event Tickets (iOS 18+)

Pass `preferredStyleSchemes: ["posterEventTicket"]`, `eventLogoText`, `artwork` or `background`, and optional event guide URLs (`bagPolicyURL`, `directionsInformationURL`, `orderFoodURL`, `merchandiseURL`, `sellURL`, `transferURL`, etc.) under `apple` on `wallet.eventTicket()`.
