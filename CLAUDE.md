# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Cash Manager for tastytrade (unofficial) is a Manifest V3 Chrome extension (Chrome 120+) that manages idle cash on `my.tastytrade.com`: cash-ETF orders, optional Auto-Invest, and SPX box spreads. It places real orders in live brokerage accounts.

## Commands

Requires Node.js 22.22.2+, 24.15+, or 26+. There is no linter.

```bash
npm run build      # clean, tsc, copy static files into dist/, then run all tests
npm test           # tests + release probes against the existing dist/

# Compile without running tests
npx tsc && node scripts/copy-static.mjs

# One test file, or one test by name (both need an up-to-date dist/)
node --test tests/order-ticket.test.mjs
node --test --test-name-pattern="mid price" tests/order-ticket.test.mjs

# Service-worker Auto-Invest scenarios only (all Chrome APIs and the broker are mocked)
node auto-invest-release-probes.mjs dist
```

Tests import compiled JavaScript from `dist/`, so rebuild after editing `src/` or they exercise stale code. `npm test` names each test file explicitly: add new ones to the `test` script in `package.json`.

To try the extension, load `dist/` as an unpacked extension at `chrome://extensions`.

**Do not run `npm run package` unless asked.** It bumps the version, zips, and uploads to the Chrome Web Store and submits for review (`npm run upload-webstore` also uploads; `--publish` submits for review). The zip step uses PowerShell `Compress-Archive`.

## Architecture

### Request path

Extension pages and the service worker never call the tastytrade API directly. They send `TW_API_GET` / `POST` / `DELETE` messages to a tastytrade tab, where `src/extension/content.js` performs the `fetch` with the page's origin and session cookie.

`content.js` is a security boundary with an allowlist of paths, query parameters, and order-body fields. **A new endpoint, query parameter, or order field must be added there**, or the request is rejected at runtime. The mocks in the tests and probes bypass this check.

It follows that nothing works without an open, logged-in tastytrade tab.

### UI surfaces

`popup.html` / `src/popup.ts` is one UI shown two ways: as the Chrome side panel, and as an iframe that `src/extension/embed.js` injects into the tastytrade sidebar (`?mode=embedded`). The SPX box tab lives in `src/box-tab.ts`. `embed.js` depends on tastytrade's DOM selectors.

### Order submission

- Manual orders are submitted from the UI (`popup.ts`, `box-tab.ts`); automatic orders from `src/service-worker.ts`. Both go through dry-run and then `parseConfirmedSubmit`.
- The service worker runs two alarms: the periodic idle-cash check (notifications and Auto-Invest) and a watch on unfilled automatic orders, which cancels and replaces the remainder once: at the ask (buys) or bid (sells) after about a minute when the spread is one cent, otherwise one cent more aggressive after about an hour.
- Stopping Auto-Invest globally or for one account requests cancellation of that scope's unfilled `AUTO_ORDER_TAG` orders. Those watches are marked `stopped` and are never replaced.
- State changes that affect ordering (enable/stop Auto-Invest, resolve uncertain order, clear data, privacy consent) are sent as messages to the service worker, which serializes them with order submission through `enqueueCoordinator`.
- A submit response without an order ID and status is recorded as an *uncertain order* and blocks further automatic orders for that account until reconciled.
- Auto-Invest re-checks that it is still enabled around each await, and takes a per-account cooldown lock and in-flight record before submitting. Preserve these checks when changing that flow.
- Missing or malformed broker data must fail closed (no order). `helpers/tw-validate.ts` holds the response parsing, and service-worker fetches use `strict: true`.

### Storage and privacy

- Account-specific data goes in `chrome.storage.local` through `helpers/secure-storage.ts` (AES-GCM). A new sensitive key must be listed in `SENSITIVE_LOCAL_STORAGE_KEYS` in `helpers/constants.ts`.
- Only non-account preferences go in `chrome.storage.sync`.
- No brokerage data is fetched before privacy consent (`helpers/privacy.ts`).
- There is no analytics or telemetry. Notification text omits account names, balances, and order IDs.
- Changes to data handling or permissions also need `PRIVACY.md` and the README "Permissions" section updated.

### Build

`tsc` compiles `src/**/*.ts` to ES modules with no bundler, so relative imports need the `.js` extension. `strict` is off. `src/extension/` is copied to `dist/` as is: `content.js` and `embed.js` are plain JavaScript content scripts that cannot import `helpers/constants.ts`, so message names and other constants are duplicated there and must be kept in step.

## Changelog

From `.cursor/rules/changelog.mdc`:

- After a notable change (feature, fix, security, permission, or behavior), add user-facing bullets under **Unreleased** in `CHANGELOG.md`, using Keep a Changelog categories. The extension shows these notes to users in its "What's new" dialog.
- Do not write dated version headings, or bump the version in `manifest.json`, `package.json`, or `package-lock.json`, by hand. `scripts/bump-minor.mjs` does this during packaging, and fails if **Unreleased** is empty.
