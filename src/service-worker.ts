import {
	ACCOUNT_CHECK_ALARM_NAME,
	ACCOUNT_TICKER_STORAGE_KEY,
	AUTO_INVEST_ACCOUNTS_STORAGE_KEY,
	AUTO_INVEST_SETTINGS_STORAGE_KEY,
	AUTO_ORDER_FAST_WATCH_PERIOD_MINUTES,
	AUTO_ORDER_ONE_CENT_REPRICE_AFTER_MS,
	AUTO_ORDER_REPRICE_AFTER_MS,
	AUTO_ORDER_TAG,
	AUTO_ORDER_WATCH_ALARM_NAME,
	AUTO_ORDER_WATCH_PERIOD_MINUTES,
	AUTO_ORDER_WATCHES_STORAGE_KEY,
	AUTO_TRADE_COOLDOWN_MS,
	AUTO_TRADE_LOCKS_STORAGE_KEY,
	CHROME_ALARM_MIN_INTERVAL_MS,
	EXCESS_CASH_NOTIFY_THRESHOLD,
	IN_FLIGHT_ORDERS_STORAGE_KEY,
	MSG_AUTO_TRADE_EXECUTED,
	MSG_CLEAR_LOCAL_DATA,
	MSG_GET_ORDER_COORDINATOR_STATE,
	MSG_GRANT_PRIVACY_CONSENT,
	MSG_RESOLVE_UNCERTAIN_ORDER,
	MSG_SET_AUTO_INVEST,
	MSG_STOP_ALL_AUTO_INVEST,
	NOTIFIED_ACCOUNTS_STORAGE_KEY,
	NOTIFY_REPEAT_INTERVAL_MS,
	UNCERTAIN_ORDERS_STORAGE_KEY
} from './helpers/constants.js';
import { grantPrivacyConsent, hasPrivacyConsent } from './helpers/privacy.js';
import {
	clearSecureStorage,
	decodeStorageValue,
	getAccountTickers,
	getAutoInvestAccounts,
	getAutoOrderWatches,
	getAutoTradeLocks,
	getInFlightOrders,
	getNotifiedAccounts,
	getUncertainOrders,
	localRemove,
	localSet
} from './helpers/secure-storage.js';
import { getAutoInvestSettings, getCheckIntervalMs, resolveCashTicker } from './helpers/settings.js';
import {
	autoInvestNaturalRepricePrice,
	autoInvestRepricePrice,
	cancelOrder,
	computeAutoTradeProposal,
	createTabTwDelete,
	createTabTwGet,
	createTabTwPost,
	dryRunEquityOrder,
	dryRunFees,
	fetchAccountOrderSnapshot,
	fetchAllAccountExcessCash,
	fetchAllLiveOrders,
	fetchSymbolPositions,
	fetchTickerQuotes,
	findTastytradeTabId,
	getTodayDateKey,
	hasBlockingWarnings,
	isUsMarketHours,
	projectedCashAfterOrder,
	quoteIsFresh,
	quoteMidPrice,
	quoteSpreadAcceptable,
	submitEquityOrder
} from './helpers/tw-api.js';
import { PENDING_ORDER_STATUSES, TERMINAL_ORDER_STATUSES, parseConfirmedSubmit } from './helpers/tw-validate.js';
import type {
	AccountExcessCash,
	AutoOrderWatch,
	AutoTradeProposal,
	LiveOrderItem,
	SymbolPosition,
	TickerQuote,
	TickerQuotes,
	TwOrderAction,
	UncertainOrderRecord
} from './types/tw.js';

type NotifiedAccounts = Record<string, number>;
type AutoInvestAccounts = Record<string, boolean>;
type AutoTradeLocks = Record<string, number>;
type UncertainOrders = Record<string, UncertainOrderRecord>;
type InFlightOrders = Record<string, { startedAt: number; dispatched: boolean }>;
type AutoOrderWatches = Record<string, AutoOrderWatch>;

let isChecking = false;
let coordinatorChain: Promise<void> = Promise.resolve();
let pauseRequested = false;
let scheduledPeriodInMinutes: number | null = null;

function enqueueCoordinator<T>(work: () => Promise<T>): Promise<T> {
	const run = coordinatorChain.then(work, work);
	coordinatorChain = run.then(
		() => undefined,
		() => undefined
	);
	return run;
}

async function getUncertainOrderMap(): Promise<UncertainOrders> {
	return getUncertainOrders<UncertainOrderRecord>();
}

async function getAutoOrderWatchMap(): Promise<AutoOrderWatches> {
	return getAutoOrderWatches<AutoOrderWatch>();
}

async function saveAutoOrderWatches(watches: AutoOrderWatches): Promise<void> {
	await localSet(AUTO_ORDER_WATCHES_STORAGE_KEY, watches);
	await ensureWatchAlarm();
}

async function setAutoOrderWatch(watch: AutoOrderWatch): Promise<void> {
	const watches = await getAutoOrderWatchMap();
	watches[watch.accountNumber] = watch;
	await saveAutoOrderWatches(watches);
}

async function clearAutoOrderWatch(accountNumber: string): Promise<void> {
	const watches = await getAutoOrderWatchMap();
	if (!(accountNumber in watches)) return;
	delete watches[accountNumber];
	await saveAutoOrderWatches(watches);
}

async function isAutoTradeLocked(accountNumber: string): Promise<boolean> {
	const lockedAt = (await getAutoTradeLocks())[accountNumber];
	return typeof lockedAt === 'number' && Date.now() - lockedAt < AUTO_TRADE_COOLDOWN_MS;
}

async function setAutoTradeLock(accountNumber: string): Promise<void> {
	const locks = await getAutoTradeLocks();
	const now = Date.now();
	for (const [key, lockedAt] of Object.entries(locks)) {
		if (now - lockedAt >= AUTO_TRADE_COOLDOWN_MS) delete locks[key];
	}
	locks[accountNumber] = now;
	await localSet(AUTO_TRADE_LOCKS_STORAGE_KEY, locks);
}

async function setUncertainOrder(record: UncertainOrderRecord): Promise<void> {
	const current = await getUncertainOrderMap();
	current[record.accountNumber] = record;
	await localSet(UNCERTAIN_ORDERS_STORAGE_KEY, current);
}

async function setInFlight(accountNumber: string, dispatched: boolean): Promise<void> {
	const current = await getInFlightOrders();
	current[accountNumber] = { startedAt: Date.now(), dispatched };
	await localSet(IN_FLIGHT_ORDERS_STORAGE_KEY, current);
}

async function clearInFlight(accountNumber: string): Promise<void> {
	const current = await getInFlightOrders();
	delete current[accountNumber];
	await localSet(IN_FLIGHT_ORDERS_STORAGE_KEY, current);
}

async function migrateLegacySyncStorage(): Promise<void> {
	const legacy = await chrome.storage.sync.get([AUTO_INVEST_ACCOUNTS_STORAGE_KEY, ACCOUNT_TICKER_STORAGE_KEY]);
	const legacyTickers = legacy[ACCOUNT_TICKER_STORAGE_KEY];
	if (legacyTickers && typeof legacyTickers === 'object') {
		const local = await getAccountTickers();
		if (Object.keys(local).length === 0) {
			await localSet(ACCOUNT_TICKER_STORAGE_KEY, legacyTickers);
		}
	}
	await chrome.storage.sync.remove([AUTO_INVEST_ACCOUNTS_STORAGE_KEY, ACCOUNT_TICKER_STORAGE_KEY]);
}

function notifyMasked(id: string, title: string, message: string): void {
	chrome.notifications.create(id, {
		type: 'basic',
		iconUrl: 'icons/icon_128x128.png',
		title,
		message
	});
}

function notifyExcessCash(): void {
	notifyMasked(`excess-cash-${Date.now()}`, 'Idle cash available', 'Open Cash Manager to review an account with idle cash.');
}

function notifyAutoTradeResult(title: string, message: string): void {
	notifyMasked(`auto-result-${Date.now()}`, title, message);
}

function limitPriceFor(proposal: AutoTradeProposal, quote: TickerQuote): number | null {
	return quoteMidPrice(quote, proposal.action);
}

function isAutoOrderAction(action: string): action is TwOrderAction {
	return action === 'Buy to Open' || action === 'Sell to Close';
}

function watchStartDate(watch: AutoOrderWatch): string {
	return getTodayDateKey(new Date(Math.max(0, watch.submittedAt - 24 * 60 * 60 * 1000)));
}

function liveOrderConflicts(
	order: LiveOrderItem,
	proposal: AutoTradeProposal,
	cashTickers: readonly string[]
): boolean {
	if (!order.statusKnown) return true;
	if (order.source === AUTO_ORDER_TAG.source) return true;
	const symbols = order.legs.map((leg) => leg.symbol);
	if (symbols.includes(proposal.symbol)) return true;
	return symbols.some((symbol) => cashTickers.includes(symbol));
}

function hasConflictingPendingOrder(
	liveOrders: LiveOrderItem[],
	accountNumber: string,
	proposal: AutoTradeProposal,
	cashTickers: readonly string[]
): boolean {
	return liveOrders.some(
		(order) => order.accountNumber === accountNumber && liveOrderConflicts(order, proposal, cashTickers)
	);
}

async function autoInvestStillEnabled(accountNumber: string): Promise<boolean> {
	if (pauseRequested) return false;
	const latestAutoInvest = await getAutoInvestAccounts();
	return Boolean(latestAutoInvest[accountNumber]);
}

async function executeAutoTrade(
	tabId: number,
	account: AccountExcessCash,
	proposal: AutoTradeProposal,
	limitPrice: number,
	cashTickers: readonly string[]
): Promise<void> {
	const twPost = createTabTwPost(tabId);
	const twGet = createTabTwGet(tabId);

	try {
		if (!(await autoInvestStillEnabled(account.accountNumber))) return;
		if ((await getUncertainOrderMap())[account.accountNumber]) return;
		if (account.excessCashBalance === null) return;

		const dryRun = await dryRunEquityOrder(
			twPost,
			account.accountNumber,
			proposal.symbol,
			proposal.quantity,
			proposal.action,
			'Limit',
			'Day',
			limitPrice,
			AUTO_ORDER_TAG
		);

		if (hasBlockingWarnings(dryRun)) {
			notifyAutoTradeResult('Auto-trade not submitted', 'Dry-run returned warnings. Review the account manually.');
			return;
		}

		const fees = dryRunFees(dryRun);
		const projected = projectedCashAfterOrder(
			account.excessCashBalance,
			proposal.action,
			proposal.quantity,
			limitPrice,
			fees
		);
		const settings = await getAutoInvestSettings();
		if (proposal.action === 'Buy to Open' && projected < settings.cashCushion) {
			notifyAutoTradeResult('Auto-trade not submitted', 'Projected cash would fall below the cash cushion after fees.');
			return;
		}

		await enqueueCoordinator(async () => {
			if (!(await autoInvestStillEnabled(account.accountNumber))) return;
			if (await isAutoTradeLocked(account.accountNumber)) return;
			if ((await getUncertainOrderMap())[account.accountNumber]) return;

			await setAutoTradeLock(account.accountNumber);
			await setInFlight(account.accountNumber, false);

			if (!(await autoInvestStillEnabled(account.accountNumber))) {
				await clearInFlight(account.accountNumber);
				return;
			}

			const latestOrders = await fetchAllLiveOrders(twGet, [account], { strict: true, cashTickers });
			if (hasConflictingPendingOrder(latestOrders, account.accountNumber, proposal, cashTickers)) {
				await clearInFlight(account.accountNumber);
				return;
			}

			if (!(await autoInvestStillEnabled(account.accountNumber))) {
				await clearInFlight(account.accountNumber);
				return;
			}

			await setInFlight(account.accountNumber, true);
			const res = await submitEquityOrder(
				twPost,
				account.accountNumber,
				proposal.symbol,
				proposal.quantity,
				proposal.action,
				'Limit',
				'Day',
				limitPrice,
				AUTO_ORDER_TAG
			);
			const confirmed = parseConfirmedSubmit(res);
			await clearInFlight(account.accountNumber);

			if (confirmed && confirmed.status !== 'Filled') {
				await setAutoOrderWatch({
					accountNumber: account.accountNumber,
					orderId: confirmed.orderId,
					symbol: proposal.symbol,
					action: proposal.action,
					quantity: proposal.quantity,
					startLimitPrice: limitPrice,
					currentLimitPrice: limitPrice,
					submittedAt: Date.now(),
					repriced: false,
					cancelRequested: false
				});
			}

			if (!confirmed) {
				await setUncertainOrder({
					accountNumber: account.accountNumber,
					symbol: proposal.symbol,
					action: proposal.action,
					quantity: proposal.quantity,
					limitPrice,
					source: AUTO_ORDER_TAG.source,
					recordedAt: Date.now(),
					reason: 'Broker response did not include a confirmed order ID and status'
				});
				notifyAutoTradeResult(
					'Auto-trade status unknown',
					'The broker did not confirm an order ID. Further orders for this account are blocked until you reconcile.'
				);
				return;
			}

			notifyAutoTradeResult('Auto-trade submitted', 'A cash ETF order was accepted by the broker.');
			chrome.runtime
				.sendMessage({ type: MSG_AUTO_TRADE_EXECUTED, accountNumber: account.accountNumber })
				.catch(() => {
					// Side panel may not be open
				});
		});
	} catch (error) {
		await clearInFlight(account.accountNumber).catch(() => undefined);
		notifyAutoTradeResult(
			'Auto-trade failed',
			error instanceof Error ? error.message : 'Unknown error'
		);
	}
}

async function reconcileUncertainOrders(twGet: ReturnType<typeof createTabTwGet>, accounts: AccountExcessCash[]): Promise<void> {
	const uncertain = await getUncertainOrderMap();
	const remaining: UncertainOrders = { ...uncertain };
	for (const account of accounts) {
		const record = remaining[account.accountNumber];
		if (!record) continue;
		try {
			const live = await fetchAllLiveOrders(twGet, [account], { strict: true });
			const matched = live.some(
				(order) =>
					order.legs.some((leg) => leg.symbol === record.symbol && leg.quantity === record.quantity) &&
					(!record.source || order.source === record.source)
			);
			if (matched) delete remaining[account.accountNumber];
		} catch {
			// Keep the uncertain record until a later successful lookup
		}
	}
	await localSet(UNCERTAIN_ORDERS_STORAGE_KEY, remaining);
}

function remainingAfterFills(
	watch: AutoOrderWatch,
	status: string,
	filledQuantity: number | null,
	remainingQuantity: number | null
): number | null {
	if (status === 'Filled') return 0;
	if (filledQuantity !== null && filledQuantity > 0) return Math.max(0, watch.quantity - filledQuantity);
	if (filledQuantity === 0) return watch.quantity;
	if (remainingQuantity !== null && remainingQuantity > 0) return remainingQuantity;
	return null;
}

async function submitWatchedReplacement(
	tabId: number,
	account: AccountExcessCash,
	watch: AutoOrderWatch,
	quantity: number,
	limitPrice: number,
	cashTickers: readonly string[]
): Promise<AutoOrderWatch | null> {
	const twPost = createTabTwPost(tabId);
	const twGet = createTabTwGet(tabId);
	if (!(await autoInvestStillEnabled(account.accountNumber))) return null;
	if ((await getUncertainOrderMap())[account.accountNumber]) return watch;
	if (account.excessCashBalance === null) return watch;

	const dryRun = await dryRunEquityOrder(
		twPost,
		account.accountNumber,
		watch.symbol,
		quantity,
		watch.action,
		'Limit',
		'Day',
		limitPrice,
		AUTO_ORDER_TAG
	);
	if (hasBlockingWarnings(dryRun)) {
		notifyAutoTradeResult('Auto-trade not submitted', 'Dry-run returned warnings. Review the account manually.');
		return null;
	}

	const fees = dryRunFees(dryRun);
	const projected = projectedCashAfterOrder(account.excessCashBalance, watch.action, quantity, limitPrice, fees);
	const settings = await getAutoInvestSettings();
	if (watch.action === 'Buy to Open' && projected < settings.cashCushion) {
		notifyAutoTradeResult('Auto-trade not submitted', 'Projected cash would fall below the cash cushion after fees.');
		return null;
	}

	let nextWatch: AutoOrderWatch | null = null;
	await enqueueCoordinator(async () => {
		if (!(await autoInvestStillEnabled(account.accountNumber))) return;
		if ((await getUncertainOrderMap())[account.accountNumber]) {
			nextWatch = watch;
			return;
		}

		await setInFlight(account.accountNumber, false);
		const latestOrders = await fetchAllLiveOrders(twGet, [account], { strict: true, cashTickers });
		if (
			hasConflictingPendingOrder(
				latestOrders,
				account.accountNumber,
				{ action: watch.action, symbol: watch.symbol, quantity, reason: '' },
				cashTickers
			)
		) {
			await clearInFlight(account.accountNumber);
			nextWatch = { ...watch, cancelRequested: true };
			return;
		}

		if (!(await autoInvestStillEnabled(account.accountNumber))) {
			await clearInFlight(account.accountNumber);
			return;
		}

		await setInFlight(account.accountNumber, true);
		const res = await submitEquityOrder(
			twPost,
			account.accountNumber,
			watch.symbol,
			quantity,
			watch.action,
			'Limit',
			'Day',
			limitPrice,
			AUTO_ORDER_TAG
		);
		const confirmed = parseConfirmedSubmit(res);
		await clearInFlight(account.accountNumber);

		if (!confirmed) {
			await setUncertainOrder({
				accountNumber: account.accountNumber,
				symbol: watch.symbol,
				action: watch.action,
				quantity,
				limitPrice,
				source: AUTO_ORDER_TAG.source,
				recordedAt: Date.now(),
				reason: 'Broker response did not include a confirmed order ID and status'
			});
			notifyAutoTradeResult(
				'Auto-trade status unknown',
				'The broker did not confirm an order ID. Further orders for this account are blocked until you reconcile.'
			);
			return;
		}

		if (confirmed.status !== 'Filled') {
			nextWatch = {
				...watch,
				orderId: confirmed.orderId,
				quantity,
				currentLimitPrice: limitPrice,
				submittedAt: Date.now(),
				repriced: true,
				cancelRequested: false,
				replacementLimitPrice: undefined
			};
		}
		notifyAutoTradeResult('Auto-trade submitted', 'A cash ETF order was accepted by the broker.');
		chrome.runtime
			.sendMessage({ type: MSG_AUTO_TRADE_EXECUTED, accountNumber: account.accountNumber })
			.catch(() => {
				// Side panel may not be open
			});
	});
	return nextWatch;
}

function replacementPriceFor(watch: AutoOrderWatch, quote: TickerQuote | null | undefined, now: number): number | null {
	const stored = watch.replacementLimitPrice;
	if (typeof stored !== 'number' || !Number.isFinite(stored) || stored <= 0) {
		return autoInvestRepricePrice(watch.action, watch.currentLimitPrice);
	}
	if (
		quote &&
		!quote.tradingHalted &&
		quoteIsFresh(quote.updatedAt, now) &&
		quoteSpreadAcceptable(quote.bid, quote.ask)
	) {
		return autoInvestNaturalRepricePrice(watch.action, watch.currentLimitPrice, quote) ?? stored;
	}
	return stored;
}

async function processAutoOrderWatches(
	tabId: number,
	accounts: AccountExcessCash[],
	quotes: TickerQuotes,
	liveOrders: LiveOrderItem[],
	cashTickers: readonly string[]
): Promise<void> {
	const watches = await getAutoOrderWatchMap();
	const accountsByNumber = new Map(accounts.map((account) => [account.accountNumber, account]));
	const twGet = createTabTwGet(tabId);
	const twDelete = createTabTwDelete(tabId);
	const now = Date.now();
	let changed = false;

	for (const live of liveOrders) {
		if (live.source !== AUTO_ORDER_TAG.source || watches[live.accountNumber] || !isAutoOrderAction(live.action)) continue;
		const price = live.price ? Number.parseFloat(live.price) : NaN;
		if (!Number.isFinite(price) || price <= 0) continue;
		watches[live.accountNumber] = {
			accountNumber: live.accountNumber,
			orderId: live.id,
			symbol: live.symbol,
			action: live.action,
			quantity: live.quantity,
			startLimitPrice: price,
			currentLimitPrice: price,
			submittedAt: live.receivedAt ?? now,
			repriced: false,
			cancelRequested: false
		};
		changed = true;
	}

	for (const accountNumber of Object.keys(watches)) {
		const watch = watches[accountNumber];
		const account = accountsByNumber.get(accountNumber);
		if (!account) continue;

		const live = liveOrders.find((order) => order.accountNumber === accountNumber && order.id === watch.orderId);
		if (live) {
			if (watch.cancelRequested) continue;
			if (watch.repriced) continue;
			const age = now - watch.submittedAt;
			const naturalDue = age >= AUTO_ORDER_ONE_CENT_REPRICE_AFTER_MS;
			const stepDue = age >= AUTO_ORDER_REPRICE_AFTER_MS;
			if (!naturalDue && !stepDue) continue;
			if (!(await autoInvestStillEnabled(accountNumber))) continue;
			if (!isUsMarketHours()) continue;
			if ((await getUncertainOrderMap())[accountNumber]) continue;

			const quote = quotes[watch.symbol];
			if (!quote || quote.tradingHalted) continue;
			if (!quoteIsFresh(quote.updatedAt, now)) continue;
			if (!quoteSpreadAcceptable(quote.bid, quote.ask)) continue;

			const naturalPrice = naturalDue
				? autoInvestNaturalRepricePrice(watch.action, watch.currentLimitPrice, quote)
				: null;
			if (naturalPrice === null && !stepDue) continue;

			const nextPrice = naturalPrice ?? autoInvestRepricePrice(watch.action, watch.currentLimitPrice);
			if (nextPrice === null) {
				delete watches[accountNumber];
				changed = true;
				continue;
			}

			try {
				await cancelOrder(twDelete, accountNumber, watch.orderId);
				watches[accountNumber] = {
					...watch,
					cancelRequested: true,
					...(naturalPrice !== null ? { replacementLimitPrice: naturalPrice } : {})
				};
				changed = true;
			} catch {
				continue;
			}
			continue;
		}

		let snapshot;
		try {
			snapshot = await fetchAccountOrderSnapshot(twGet, accountNumber, watch.orderId, watchStartDate(watch));
		} catch {
			continue;
		}

		if (snapshot && PENDING_ORDER_STATUSES.has(snapshot.status)) continue;
		if (!snapshot) continue;

		if (snapshot.status === 'Filled') {
			delete watches[accountNumber];
			changed = true;
			continue;
		}

		if (!watch.cancelRequested) {
			if (TERMINAL_ORDER_STATUSES.has(snapshot.status)) {
				delete watches[accountNumber];
				changed = true;
			}
			continue;
		}

		if (snapshot.status === 'Expired' || snapshot.status === 'Rejected') {
			delete watches[accountNumber];
			changed = true;
			continue;
		}

		if (!TERMINAL_ORDER_STATUSES.has(snapshot.status) && snapshot.status !== 'Cancelled') continue;

		const remaining = remainingAfterFills(watch, snapshot.status, snapshot.filledQuantity, snapshot.remainingQuantity);
		if (remaining === null) continue;
		if (remaining <= 0) {
			delete watches[accountNumber];
			changed = true;
			continue;
		}

		if (!(await autoInvestStillEnabled(accountNumber)) || !isUsMarketHours()) {
			delete watches[accountNumber];
			changed = true;
			continue;
		}

		const nextPrice = replacementPriceFor(watch, quotes[watch.symbol], now);
		if (nextPrice === null) {
			delete watches[accountNumber];
			changed = true;
			continue;
		}

		try {
			const refreshedAccounts = await fetchAllAccountExcessCash(twGet);
			const refreshed = refreshedAccounts.find((entry) => entry.accountNumber === accountNumber) ?? account;
			const nextWatch = await submitWatchedReplacement(tabId, refreshed, watch, remaining, nextPrice, cashTickers);
			if (nextWatch) watches[accountNumber] = nextWatch;
			else delete watches[accountNumber];
			changed = true;
		} catch {
			watches[accountNumber] = { ...watch, cancelRequested: true };
			changed = true;
		}
	}

	if (changed) await saveAutoOrderWatches(watches);
	else await ensureWatchAlarm();
}

async function checkAutoOrderWatches(): Promise<void> {
	if (isChecking) return;
	isChecking = true;
	try {
		if (!(await hasPrivacyConsent())) return;
		const watches = await getAutoOrderWatchMap();
		if (Object.keys(watches).length === 0) {
			await ensureWatchAlarm();
			return;
		}

		const tabId = await findTastytradeTabId();
		if (tabId === null) return;
		const twGet = createTabTwGet(tabId);
		const settings = await getAutoInvestSettings();
		const accounts = await fetchAllAccountExcessCash(twGet);
		const [quotes, liveOrders] = await Promise.all([
			fetchTickerQuotes(twGet, settings.cashTickers, { strict: true }),
			fetchAllLiveOrders(twGet, accounts, { strict: true, cashTickers: settings.cashTickers })
		]);
		await processAutoOrderWatches(tabId, accounts, quotes, liveOrders, settings.cashTickers);
	} catch {
		// Retry on the next watch alarm
	} finally {
		isChecking = false;
	}
}

async function checkExcessCash(): Promise<void> {
	if (isChecking) return;
	isChecking = true;

	try {
		if (!(await hasPrivacyConsent())) return;

		const tabId = await findTastytradeTabId();
		if (tabId === null) return;

		const twGet = createTabTwGet(tabId);
		let accounts: AccountExcessCash[];
		let quotes: Record<string, TickerQuote | null>;
		let liveOrders: LiveOrderItem[];
		let holdingsByAccount: Map<string, SymbolPosition[]>;
		let settings: Awaited<ReturnType<typeof getAutoInvestSettings>>;
		try {
			settings = await getAutoInvestSettings();
			const [fetchedAccounts, fetchedQuotes] = await Promise.all([
				fetchAllAccountExcessCash(twGet),
				fetchTickerQuotes(twGet, settings.cashTickers, { strict: true })
			]);
			accounts = fetchedAccounts;
			quotes = fetchedQuotes;
			[liveOrders, holdingsByAccount] = await Promise.all([
				fetchAllLiveOrders(twGet, accounts, { strict: true, cashTickers: settings.cashTickers }),
				fetchSymbolPositions(twGet, accounts, settings.cashTickers, { strict: true })
			]);
			await reconcileUncertainOrders(twGet, accounts);
			await processAutoOrderWatches(tabId, accounts, quotes, liveOrders, settings.cashTickers);
			liveOrders = await fetchAllLiveOrders(twGet, accounts, { strict: true, cashTickers: settings.cashTickers });
		} catch {
			return;
		}

		const [notified, autoInvest, accountTickers, uncertain, watches] = await Promise.all([
			getNotifiedAccounts(),
			getAutoInvestAccounts(),
			getAccountTickers(),
			getUncertainOrderMap(),
			getAutoOrderWatchMap()
		]);
		const now = Date.now();
		const marketOpen = isUsMarketHours();

		for (const account of accounts) {
			const key = account.accountNumber;
			const blockedKey = `blocked-${key}`;
			const isAutoInvest = Boolean(autoInvest[key]);
			const ticker = resolveCashTicker(accountTickers[key], settings.cashTickers);

			if (isAutoInvest) {
				if (!account.balancesKnown || account.excessCashBalance === null) continue;
				if (!marketOpen) continue;
				if (uncertain[key]) continue;
				if (watches[key]) continue;
				const holdings = holdingsByAccount.get(key);
				if (!holdings) continue;
				const proposal = computeAutoTradeProposal(
					account,
					quotes,
					ticker,
					holdings,
					settings.cashCushion,
					settings.maxOrderQuantity,
					settings.maxOrderNotional
				);
				if (proposal?.blocked) {
					const lastWarnedAt = notified[blockedKey];
					if (typeof lastWarnedAt !== 'number' || now - lastWarnedAt >= NOTIFY_REPEAT_INTERVAL_MS) {
						notifyAutoTradeResult('Auto-trade needs review', 'An account needs a manual cash review.');
						notified[blockedKey] = now;
					}
					continue;
				}
				delete notified[blockedKey];

				if (!proposal || hasConflictingPendingOrder(liveOrders, key, proposal, settings.cashTickers)) continue;
				const proposalQuote = quotes[proposal.symbol];
				if (!proposalQuote || proposalQuote.tradingHalted) continue;
				if (!quoteIsFresh(proposalQuote.updatedAt, now)) continue;
				if (!quoteSpreadAcceptable(proposalQuote.bid, proposalQuote.ask)) continue;
				const limitPrice = limitPriceFor(proposal, proposalQuote);
				if (limitPrice === null || (await isAutoTradeLocked(key))) continue;
				await executeAutoTrade(tabId, account, proposal, limitPrice, settings.cashTickers);
				continue;
			}

			if (account.excessCashBalance !== null && account.excessCashBalance >= EXCESS_CASH_NOTIFY_THRESHOLD) {
				const lastNotifiedAt = notified[key];
				if (typeof lastNotifiedAt !== 'number' || now - lastNotifiedAt >= NOTIFY_REPEAT_INTERVAL_MS) {
					notifyExcessCash();
					notified[key] = now;
				}
			} else {
				delete notified[key];
			}
		}

		await localSet(NOTIFIED_ACCOUNTS_STORAGE_KEY, notified);
	} finally {
		isChecking = false;
	}
}

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

async function ensureCheckAlarm(forceReset = false): Promise<void> {
	const settings = await getAutoInvestSettings();
	const intervalMs = Math.max(getCheckIntervalMs(settings), CHROME_ALARM_MIN_INTERVAL_MS);
	const periodInMinutes = intervalMs / 60_000;

	if (!forceReset && typeof chrome.alarms.get === 'function') {
		const existing = await chrome.alarms.get(ACCOUNT_CHECK_ALARM_NAME);
		if (existing && existing.periodInMinutes === periodInMinutes) {
			scheduledPeriodInMinutes = periodInMinutes;
			return;
		}
	}

	if (forceReset || scheduledPeriodInMinutes !== periodInMinutes) {
		await chrome.alarms.clear(ACCOUNT_CHECK_ALARM_NAME);
	}
	await chrome.alarms.create(ACCOUNT_CHECK_ALARM_NAME, { periodInMinutes });
	scheduledPeriodInMinutes = periodInMinutes;
}

chrome.alarms.onAlarm.addListener((alarm) => {
	if (alarm.name === ACCOUNT_CHECK_ALARM_NAME) {
		void checkExcessCash();
		return;
	}
	if (alarm.name === AUTO_ORDER_WATCH_ALARM_NAME) {
		void checkAutoOrderWatches();
	}
});

chrome.storage.onChanged.addListener((changes, area) => {
	if (area === 'sync' && changes[AUTO_INVEST_SETTINGS_STORAGE_KEY]) {
		void ensureCheckAlarm(true);
	}
	if (area === 'local' && changes[AUTO_INVEST_ACCOUNTS_STORAGE_KEY]) {
		void decodeStorageValue(changes[AUTO_INVEST_ACCOUNTS_STORAGE_KEY].newValue)
			.then((decoded) => {
				const next = (decoded as AutoInvestAccounts | undefined) ?? {};
				pauseRequested = Object.values(next).every((enabled) => !enabled);
			})
			.catch(() => {
				pauseRequested = true;
			});
	}
});

async function ensureWatchAlarm(): Promise<void> {
	const watches = await getAutoOrderWatchMap();
	const hasWatches = Object.keys(watches).length > 0;
	if (!hasWatches) {
		await chrome.alarms.clear(AUTO_ORDER_WATCH_ALARM_NAME);
		return;
	}

	const now = Date.now();
	const fast = Object.values(watches).some(
		(watch) =>
			!watch.repriced &&
			(watch.cancelRequested || now - watch.submittedAt < AUTO_ORDER_REPRICE_AFTER_MS)
	);
	const periodInMinutes = fast ? AUTO_ORDER_FAST_WATCH_PERIOD_MINUTES : AUTO_ORDER_WATCH_PERIOD_MINUTES;

	if (typeof chrome.alarms.get === 'function') {
		const existing = await chrome.alarms.get(AUTO_ORDER_WATCH_ALARM_NAME);
		if (existing?.periodInMinutes === periodInMinutes) return;
	}

	await chrome.alarms.create(AUTO_ORDER_WATCH_ALARM_NAME, {
		delayInMinutes: periodInMinutes,
		periodInMinutes
	});
}

chrome.runtime.onInstalled.addListener(() => {
	void migrateLegacySyncStorage().catch(() => {
		// Ignore storage errors
	});
	void ensureCheckAlarm(true);
	void ensureWatchAlarm();
});

chrome.runtime.onStartup.addListener(() => {
	void ensureCheckAlarm();
	void ensureWatchAlarm();
});

if (chrome.runtime.onMessage) {
	chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
		const type = message?.type;
		if (
			type !== MSG_SET_AUTO_INVEST &&
			type !== MSG_STOP_ALL_AUTO_INVEST &&
			type !== MSG_RESOLVE_UNCERTAIN_ORDER &&
			type !== MSG_CLEAR_LOCAL_DATA &&
			type !== MSG_GET_ORDER_COORDINATOR_STATE &&
			type !== MSG_GRANT_PRIVACY_CONSENT
		) {
			return false;
		}

		void enqueueCoordinator(async () => {
			if (type === MSG_GRANT_PRIVACY_CONSENT) {
				await grantPrivacyConsent();
				return { ok: true };
			}
			if (type === MSG_SET_AUTO_INVEST) {
				const accountNumber = typeof message.accountNumber === 'string' ? message.accountNumber : '';
				const enabled = Boolean(message.enabled);
				if (!accountNumber) throw new Error('Account is required');
				const current = await getAutoInvestAccounts();
				if (enabled) current[accountNumber] = true;
				else delete current[accountNumber];
				pauseRequested = Object.values(current).every((flag) => !flag);
				await localSet(AUTO_INVEST_ACCOUNTS_STORAGE_KEY, current);
				return { ok: true };
			}
			if (type === MSG_STOP_ALL_AUTO_INVEST) {
				pauseRequested = true;
				await localRemove(AUTO_INVEST_ACCOUNTS_STORAGE_KEY);
				const inFlight = await getInFlightOrders();
				const dispatched = Object.values(inFlight).some((entry) => entry.dispatched);
				return {
					ok: true,
					dispatchedOrdersRemain: dispatched,
					message: dispatched
						? 'Auto-Invest stopped. Orders already sent to the broker are not cancelled.'
						: 'Auto-Invest stopped. No new orders will be submitted.'
				};
			}
			if (type === MSG_RESOLVE_UNCERTAIN_ORDER) {
				const accountNumber = typeof message.accountNumber === 'string' ? message.accountNumber : '';
				const current = await getUncertainOrderMap();
				delete current[accountNumber];
				await localSet(UNCERTAIN_ORDERS_STORAGE_KEY, current);
				return { ok: true };
			}
			if (type === MSG_CLEAR_LOCAL_DATA) {
				pauseRequested = true;
				await chrome.storage.local.clear();
				await clearSecureStorage();
				await chrome.alarms.clear(AUTO_ORDER_WATCH_ALARM_NAME);
				return { ok: true };
			}
			const [autoInvest, uncertain, inFlight] = await Promise.all([
				getAutoInvestAccounts(),
				getUncertainOrderMap(),
				getInFlightOrders()
			]);
			return { ok: true, autoInvest, uncertain, inFlight };
		})
			.then((result) => sendResponse(result))
			.catch((error: unknown) => {
				sendResponse({ ok: false, error: error instanceof Error ? error.message : 'Coordinator error' });
			});

		return true;
	});
}

void ensureCheckAlarm();
void ensureWatchAlarm();
