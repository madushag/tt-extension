# Privacy Policy — Cash Manager for tastytrade (Unofficial)

**Last updated:** December 25, 2026  
**Publisher:** Madusha Gamage  
**Contact:** madusha.gamage@gmail.com

Cash Manager for tastytrade (Unofficial) is a free, open-source Chrome extension that helps users monitor and manage cash-related information and orders in their tastytrade brokerage accounts. It is an independent project and is not affiliated with, endorsed by, or supported by tastytrade.

## Information processed

The extension processes information necessary to provide its features, including:

- Brokerage account numbers and account display names.
- Cash balances, reported margin requirements, positions, dividends, market quotes, and estimated yields.
- Order history, order previews, order identifiers and statuses, and order details such as symbols, quantities, prices, and order actions.
- User-selected preferences, account ordering, Auto-Invest consent, and trading safeguards.

The extension uses the user's existing authenticated tastytrade browser session. It does not request or store brokerage passwords or separate API keys. The browser attaches applicable session cookies to authenticated requests; the extension does not read or store the values of HttpOnly session cookies.

## How information is used

Information is used to display account and cash-management information, provide notifications, calculate estimates, preview and submit user-directed orders, cancel supported orders, and, when explicitly enabled, evaluate and submit automated ETF orders.

Auto-Invest is optional and requires account-specific consent. It can submit real orders without per-order confirmation. Users can disable it for individual accounts or use the global stop control to stop future automated orders. Disabling automation does not cancel orders already dispatched to or accepted by the broker.

## Data storage and retention

The extension processes brokerage information within browser contexts. It stores account-specific information using Chrome local extension storage on the device, including account identifiers, display ordering, selected ETFs, Auto-Invest settings, notification and trading cooldowns, and records of in-flight or unconfirmed orders used for order reconciliation and duplicate prevention. Unconfirmed order records may include the account identifier, symbol, action, quantity, price, time, and reason for the unconfirmed status.

General settings, including check frequency, cash cushion, order limits, and the selected box-spread benchmark, may be saved using Chrome sync storage. If Chrome sync is enabled, Google may synchronize these preferences across the user's signed-in Chrome devices. Account-specific information is stored locally, not in Chrome sync.

Local settings and records are retained as needed for the extension's operation until they are updated, resolved, cleared, or the extension is removed. Synced preferences are subject to the user's Chrome sync settings.

## Information sharing and third-party services

The extension communicates with tastytrade over HTTPS using the user's authenticated session. Information necessary for account queries, market data, order previews, order submissions, and cancellations is sent to tastytrade. Brokerage information is handled by tastytrade under its own terms and privacy practices.

The extension also uses Chrome's storage, scheduling, and notification services. Notifications appear through the browser or operating system and omit account names, balances, and broker order IDs.

The extension has no developer-operated data collection service and contains no analytics, telemetry, or advertising trackers. The publisher does not receive brokerage account data through the extension. The extension does not sell user data, use it for unrelated advertising or profiling, or use it for creditworthiness or lending decisions.

If you contact the publisher by email or voluntarily submit information through the public GitHub issue tracker, that information may be used to respond to your request. Do not include brokerage credentials, session tokens, account numbers, or sensitive financial details in public issues.

## Your controls

You can:

- Disable Auto-Invest per account or stop it globally.
- Use **Settings → Clear local data** to remove the extension's locally stored data and Auto-Invest preferences.
- Manage synced preferences through Chrome's sync settings.
- Log out of tastytrade or remove the extension through Chrome's extension manager.
- Contact the publisher with privacy questions or concerns.

Clearing data, logging out, disabling automation, or uninstalling the extension does not cancel existing brokerage orders. Review and manage any working or unconfirmed orders directly with tastytrade.

## Chrome Web Store Limited Use

The extension's use of information received from Google APIs adheres to the Chrome Web Store User Data Policy, including the Limited Use requirements.

## Changes to this policy

This policy may be updated to reflect changes in the extension's functionality or data-handling practices. Material changes will be disclosed as required, and the updated policy will be published with a revised date.

For privacy questions or requests, contact **madusha.gamage@gmail.com**.

Source code: https://github.com/madushag/tt-extension
