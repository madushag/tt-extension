# Changelog

All notable changes to Cash Manager for tastytrade (Unofficial) are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.6.0] - 2026-12-30

### Added
- Cash Allocations now shows each account's tastytrade icon, with the same shape and color, next to its name.
- The SPX Box review now shows the expiration date, the matching Treasury yield, the interest earned or paid after fees, and the rate at your limit price.

### Changed
- SPX Box review legs are labeled by strike and type, such as "7000 Call", and Estimated BP Effect now says whether buying power is reduced or increased.
- SPX Box review amounts now carry red debit and green credit tags, matching the cash-ETF order ticket.

### Fixed
- Pending and open SPX boxes missing from the option chain now use a DTE that matches tastytrade's count.
- Auto-Invest now treats a quote with no readable timestamp as stale, so it does not start or reprice an order from it.
- A submit that fails without a clear answer from tastytrade now marks the account as having an unconfirmed order, for Auto-Invest and manual orders. An order tastytrade explicitly rejects does not.
- The SPX Box ticket now records an unconfirmed submit, and does not submit while the account has one.

## [0.5.0] - 2026-12-29

### Changed
- Auto-Invest buys and idle-cash notifications now trigger above the configured cash cushion instead of a fixed $1,000. Buys require enough excess cash for at least one share.
- When the bid and ask are one cent apart, an Auto-Invest order still unfilled after about a minute is replaced at the ask for buys or the bid for sells. All replacements are now submitted as soon as the cancellation is confirmed.
- Stopping Auto-Invest, or turning it off for an account, now requests cancellation of its unfilled Auto-Invest orders and shows the result.

### Removed
- The Excess Cash estimate note under each account's balances. The same explanation remains in the Excess Cash tooltip.

### Fixed
- An Auto-Invest buy replacement now reduces its share count to fit above the cash cushion instead of being dropped.
- When the mid price falls between cents, Auto-Invest and the order ticket now round buys down and sells up.
- The order ticket labels sell quotes correctly, subtracts fees from sell previews, and shows whether an order increases or reduces buying power.

## [0.4.0] - 2026-12-28

### Added
- After an update, Cash Manager shows a What's new dialog once with that version's changelog notes.

### Changed
- Auto-Invest now starts Day Limit buys and sells at the mid price. If an order is still unfilled after about an hour, Cash Manager cancels the remainder and replaces it one cent more aggressive.

## [0.2.0] - 2026-12-26

First public release on the Chrome Web Store.

### Added

- Cash dashboard for balances, idle-cash estimates, cash-ETF holdings (BIL, SGOV, VBIL), and estimated dividend income across tastytrade accounts.
- Embedded **Cash** sidebar module on `my.tastytrade.com` and Chrome Side Panel access.
- Cash-ETF order tickets with quotes, price slider, dry-run preview, and submit.
- Optional per-account Auto-Invest with consent, cash cushion, order caps, cooldowns, duplicate-order protection, and **Stop all Auto-Invest**.
- SPX box spread builder for borrow and lend, including expiration dates, Treasury yield comparison, auto-select strikes, dry-run, and pending/open boxes.
- Settings for check frequency, cash tickers, cash cushion, and automatic order caps.
- First-run privacy consent, AES-GCM encryption for local account data, and idle-cash notifications.
- In-app help tooltips and Buy me a coffee support link.

## [0.1.0] - 2026-12-25

Internal development version. User-facing features later shipped in 0.2.0.

### Added

- Initial extension with cash overview, order placement, Auto-Invest, native tastytrade embedding, SPX box tools, privacy consent, and settings.
