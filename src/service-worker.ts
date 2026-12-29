import {
	ACCOUNT_CHECK_ALARM_NAME,
	ACCOUNT_TICKER_STORAGE_KEY,
	AUTO_INVEST_ACCOUNTS_STORAGE_KEY,
	AUTO_INVEST_SETTINGS_STORAGE_KEY,
	AUTO_ORDER_FAST_WATCH_PERIOD_MINUTES,
	AUTO_ORDER_ONE_CENT_REPRICE_AFTER_MS,
	AUTO_ORDER_REPLACE_DELAY_MS,
	AUTO_ORDER_REPRICE_AFTER_MS,
	AUTO_ORDER_TAG,
	AUTO_ORDER_WATCH_ALARM_NAME,
	AUTO_ORDER_WATCH_PERIOD_MINUTES,
	AUTO_ORDER_WATCHES_STORAGE_KEY,
	AUTO_TRADE_COOLDOWN_MS,
	AUTO_TRADE_LOCKS_STORAGE_KEY,
	CHROME_ALARM_MIN_INTERVAL_MS,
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
import { diag, diagAccount, diagError, setDiagTab } from './helpers/diag.js';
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
	fetchAccountNumbers,
	fetchAccountOrderSnapshot,
	fetchAllAccountExcessCash,
	fetchAllLiveOrders,
	fetchSingleAccountExcessCash,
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

type WatchPassStops = { all: boolean; accounts: Set<string>; checked: Set<string> };
let watchPassStops: WatchPassStops | null = null;

function stoppedDuringWatchPass(accountNumber: string): boolean {
	return Boolean(watchPassStops && (watchPassStops.all || watchPassStops.accounts.has(accountNumber)));
}

function markWatchStopped(watch: AutoOrderWatch, cancelRequested = watch.cancelRequested): AutoOrderWatch {
	return { ...watch, stopped: true, cancelRequested, replacementLimitPrice: undefined };
}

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

function diagOrder(order: LiveOrderItem): Record<string, unknown> {
	return { id: order.id, symbol: order.symbol, action: order.action, quantity: order.quantity, price: order.price, status: order.status, source: order.source };
}

function diagWatch(watch: AutoOrderWatch): Record<string, unknown> {
	const { accountNumber, ...rest } = watch;
	return { acct: diagAccount(accountNumber), ...rest, ageSec: Math.round((Date.now() - watch.submittedAt) / 1000) };
}

function diagQuote(quote: TickerQuote | null | undefined): Record<string, unknown> | null {
	if (!quote) return null;
	return {
		bid: quote.bid,
		ask: quote.ask,
		mid: quote.mid,
		halted: quote.tradingHalted,
		ageSec: quote.updatedAt === null ? null : Math.round((Date.now() - quote.updatedAt) / 1000)
	};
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

	const acct = diagAccount(account.accountNumber);
	const skip = (reason: string, details: Record<string, unknown> = {}) => diag('order', `skip: ${reason}`, { acct, ...details });

	try {
		if (!(await autoInvestStillEnabled(account.accountNumber))) return skip('disabled');
		if ((await getUncertainOrderMap())[account.accountNumber]) return skip('uncertain order');
		if (account.excessCashBalance === null) return skip('unknown balance');
		diag('order', 'dry-run', { acct, action: proposal.action, symbol: proposal.symbol, quantity: proposal.quantity, limitPrice });

		const preview = (quantity: number) =>
			dryRunEquityOrder(
				twPost,
				account.accountNumber,
				proposal.symbol,
				quantity,
				proposal.action,
				'Limit',
				'Day',
				limitPrice,
				AUTO_ORDER_TAG
			);
		let dryRun = await preview(proposal.quantity);

		if (hasBlockingWarnings(dryRun)) {
			skip('dry-run warnings', { warnings: dryRun.data?.warnings });
			notifyAutoTradeResult('Auto-trade not submitted', 'Dry-run returned warnings. Review the account manually.');
			return;
		}

		const settings = await getAutoInvestSettings();
		if (proposal.action === 'Buy to Open') {
			const excessCash = account.excessCashBalance;
			const projectedWith = (fees: number) =>
				projectedCashAfterOrder(excessCash, proposal.action, proposal.quantity, limitPrice, fees);
			const fees = dryRunFees(dryRun);
			if (projectedWith(fees) < settings.cashCushion) {
				const sizePrice = autoInvestRepricePrice(proposal.action, limitPrice) ?? limitPrice;
				const fitted = Math.min(
					proposal.quantity - 1,
					Math.floor((excessCash - settings.cashCushion - fees) / sizePrice)
				);
				if (fitted <= 0) return skip('no share fits after fees', { fees, excessCash, cushion: settings.cashCushion });
				diag('order', 'resized for fees', { acct, from: proposal.quantity, to: fitted, fees });
				proposal = { ...proposal, quantity: fitted };
				dryRun = await preview(proposal.quantity);
				if (hasBlockingWarnings(dryRun)) {
					skip('dry-run warnings', { warnings: dryRun.data?.warnings });
					notifyAutoTradeResult('Auto-trade not submitted', 'Dry-run returned warnings. Review the account manually.');
					return;
				}
				if (projectedWith(dryRunFees(dryRun)) < settings.cashCushion) {
					skip('below cushion after fees');
					notifyAutoTradeResult('Auto-trade not submitted', 'Projected cash would fall below the cash cushion after fees.');
					return;
				}
			}
		}

		await enqueueCoordinator(async () => {
			if (!(await autoInvestStillEnabled(account.accountNumber))) return skip('disabled');
			if (await isAutoTradeLocked(account.accountNumber)) return skip('cooldown');
			if ((await getUncertainOrderMap())[account.accountNumber]) return skip('uncertain order');

			await setAutoTradeLock(account.accountNumber);
			await setInFlight(account.accountNumber, false);

			if (!(await autoInvestStillEnabled(account.accountNumber))) {
				await clearInFlight(account.accountNumber);
				return skip('disabled');
			}

			const latestOrders = await fetchAllLiveOrders(twGet, [account], { strict: true, cashTickers });
			if (hasConflictingPendingOrder(latestOrders, account.accountNumber, proposal, cashTickers)) {
				await clearInFlight(account.accountNumber);
				return skip('conflicting pending order', { orders: latestOrders.map(diagOrder) });
			}

			if (!(await autoInvestStillEnabled(account.accountNumber))) {
				await clearInFlight(account.accountNumber);
				return skip('disabled');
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
			diag('order', confirmed ? 'submitted' : 'submit unconfirmed', {
				acct,
				quantity: proposal.quantity,
				limitPrice,
				orderId: res?.data?.order?.id,
				status: res?.data?.order?.status
			});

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
		diag('order', 'failed', { acct, error: diagError(error) });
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
	const acct = diagAccount(account.accountNumber);
	const log = (message: string, details: Record<string, unknown> = {}) => diag('replace', message, { acct, ...details });
	if (!(await autoInvestStillEnabled(account.accountNumber))) {
		log('drop: disabled');
		return null;
	}
	if ((await getUncertainOrderMap())[account.accountNumber]) return watch;
	if (account.excessCashBalance === null) return watch;

	const settings = await getAutoInvestSettings();
	const excessCash = account.excessCashBalance;
	const isBuy = watch.action === 'Buy to Open';
	const affordable = (fees: number) => Math.floor((excessCash - settings.cashCushion - fees) / limitPrice);
	if (isBuy) {
		const requested = quantity;
		quantity = Math.min(
			quantity,
			affordable(0),
			settings.maxOrderQuantity,
			Math.floor(settings.maxOrderNotional / limitPrice)
		);
		if (quantity !== requested) log('resized to fit cushion', { requested, quantity, excessCash, cushion: settings.cashCushion, limitPrice });
		if (quantity <= 0) {
			log('drop: no share fits');
			notifyAutoTradeResult('Auto-trade not submitted', 'Projected cash would fall below the cash cushion after fees.');
			return null;
		}
	}

	const preview = () =>
		dryRunEquityOrder(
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
	log('dry-run', { action: watch.action, symbol: watch.symbol, quantity, limitPrice, excessCash });
	let dryRun = await preview();
	if (hasBlockingWarnings(dryRun)) {
		log('drop: dry-run warnings', { warnings: dryRun.data?.warnings });
		notifyAutoTradeResult('Auto-trade not submitted', 'Dry-run returned warnings. Review the account manually.');
		return null;
	}

	if (isBuy) {
		const projectedWith = (fees: number) =>
			projectedCashAfterOrder(excessCash, watch.action, quantity, limitPrice, fees);
		const fees = dryRunFees(dryRun);
		if (projectedWith(fees) < settings.cashCushion) {
			quantity = Math.min(quantity - 1, affordable(fees));
			log('resized for fees', { quantity, fees });
			if (quantity <= 0) {
				log('drop: no share fits after fees');
				notifyAutoTradeResult('Auto-trade not submitted', 'Projected cash would fall below the cash cushion after fees.');
				return null;
			}
			dryRun = await preview();
			if (hasBlockingWarnings(dryRun)) {
				log('drop: dry-run warnings', { warnings: dryRun.data?.warnings });
				notifyAutoTradeResult('Auto-trade not submitted', 'Dry-run returned warnings. Review the account manually.');
				return null;
			}
			if (projectedWith(dryRunFees(dryRun)) < settings.cashCushion) {
				log('drop: below cushion after fees');
				notifyAutoTradeResult('Auto-trade not submitted', 'Projected cash would fall below the cash cushion after fees.');
				return null;
			}
		}
	}

	let nextWatch: AutoOrderWatch | null = null;
	await enqueueCoordinator(async () => {
		if (stoppedDuringWatchPass(account.accountNumber) || !(await autoInvestStillEnabled(account.accountNumber))) {
			log('drop: stopped');
			return;
		}
		if ((await getUncertainOrderMap())[account.accountNumber]) {
			nextWatch = watch;
			return;
		}

		await setInFlight(account.accountNumber, false);
		const latestOrders = await fetchAllLiveOrders(twGet, [account], { strict: true, cashTickers }).catch(
			async (error: unknown) => {
				await clearInFlight(account.accountNumber);
				throw error;
			}
		);
		if (
			hasConflictingPendingOrder(
				latestOrders,
				account.accountNumber,
				{ action: watch.action, symbol: watch.symbol, quantity, reason: '' },
				cashTickers
			)
		) {
			await clearInFlight(account.accountNumber);
			log('waiting: conflicting pending order', { orders: latestOrders.map(diagOrder) });
			nextWatch = { ...watch, cancelRequested: true };
			return;
		}

		if (!(await autoInvestStillEnabled(account.accountNumber))) {
			await clearInFlight(account.accountNumber);
			log('drop: disabled');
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
		).catch((error: unknown) => {
			log('submit error', { error: diagError(error) });
			return null;
		});
		const confirmed = parseConfirmedSubmit(res);
		await clearInFlight(account.accountNumber);
		log(confirmed ? 'submitted' : 'submit unconfirmed', {
			quantity,
			limitPrice,
			orderId: res?.data?.order?.id,
			status: res?.data?.order?.status
		});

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
			await setAutoOrderWatch(nextWatch).catch(() => undefined);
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

async function processStoppedWatch(
	tabId: number,
	watch: AutoOrderWatch,
	live: LiveOrderItem | undefined
): Promise<AutoOrderWatch | null> {
	let status = live?.status;
	if (!live) {
		const snapshot = await fetchAccountOrderSnapshot(
			createTabTwGet(tabId),
			watch.accountNumber,
			watch.orderId,
			watchStartDate(watch)
		);
		if (!snapshot) return watch;
		if (TERMINAL_ORDER_STATUSES.has(snapshot.status)) return null;
		if (!PENDING_ORDER_STATUSES.has(snapshot.status)) return watch;
		status = snapshot.status;
	}
	if (status === 'Cancel Requested') return watch.cancelRequested ? watch : markWatchStopped(watch, true);
	if (watch.cancelRequested) return watch;
	await cancelOrder(createTabTwDelete(tabId), watch.accountNumber, watch.orderId);
	return markWatchStopped(watch, true);
}

function waitForReplacementCheck(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, AUTO_ORDER_REPLACE_DELAY_MS));
}

async function replaceCancelledWatch(
	tabId: number,
	account: AccountExcessCash,
	watch: AutoOrderWatch,
	quotes: TickerQuotes,
	cashTickers: readonly string[],
	waitFirst: boolean
): Promise<AutoOrderWatch | null> {
	const accountNumber = watch.accountNumber;
	const acct = diagAccount(accountNumber);
	const log = (message: string, details: Record<string, unknown> = {}) =>
		diag('replace', message, { acct, orderId: watch.orderId, ...details });
	let currentTabId = tabId;
	let attempt = 0;
	log('start', diagWatch(watch));
	if (waitFirst) await waitForReplacementCheck();

	while (true) {
		attempt += 1;
		if (stoppedDuringWatchPass(accountNumber)) {
			log('stop: stopped during pass');
			return watch;
		}
		if (!(await hasPrivacyConsent())) return null;
		if (!(await autoInvestStillEnabled(accountNumber)) || !isUsMarketHours()) {
			log('drop: disabled or market closed', { marketOpen: isUsMarketHours() });
			return null;
		}
		if ((await getUncertainOrderMap())[accountNumber]) {
			log('stop: uncertain order');
			return watch;
		}

		const twGet = createTabTwGet(currentTabId);
		try {
			const snapshot = await fetchAccountOrderSnapshot(twGet, accountNumber, watch.orderId, watchStartDate(watch));
			if (snapshot && TERMINAL_ORDER_STATUSES.has(snapshot.status)) {
				if (snapshot.status === 'Filled' || snapshot.status === 'Expired' || snapshot.status === 'Rejected') {
					log('drop: order ended', { status: snapshot.status });
					return null;
				}
				const remaining = remainingAfterFills(watch, snapshot.status, snapshot.filledQuantity, snapshot.remainingQuantity);
				if (remaining !== null) {
					if (remaining <= 0) {
						log('drop: nothing remaining');
						return null;
					}
					const nextPrice = replacementPriceFor(watch, quotes[watch.symbol], Date.now());
					if (nextPrice === null) {
						log('drop: no replacement price');
						return null;
					}
					const refreshed = await fetchSingleAccountExcessCash(twGet, accountNumber, account.accountName);
					if (refreshed.balancesKnown && refreshed.excessCashBalance !== null) {
						const nextWatch = await submitWatchedReplacement(
							currentTabId,
							refreshed,
							watch,
							remaining,
							nextPrice,
							cashTickers
						);
						if (!nextWatch || nextWatch.orderId !== watch.orderId) {
							log('done', { nextOrderId: nextWatch?.orderId ?? null });
							return nextWatch;
						}
					} else {
						log('waiting: unknown balance', { attempt });
					}
				} else {
					log('waiting: unknown remaining quantity', { attempt, snapshot });
				}
			} else {
				log('waiting: cancellation not confirmed', { attempt, status: snapshot?.status ?? 'not found' });
			}
		} catch (error) {
			log('error', { attempt, error: diagError(error) });
			const nextTabId = await findTastytradeTabId().catch(() => null);
			if (nextTabId === null) {
				log('stop: no tastytrade tab');
				return watch;
			}
			currentTabId = nextTabId;
			setDiagTab(nextTabId);
		}
		await waitForReplacementCheck();
	}
}

async function processAutoOrderWatches(
	tabId: number,
	accounts: AccountExcessCash[],
	quotes: TickerQuotes,
	liveOrders: LiveOrderItem[],
	cashTickers: readonly string[]
): Promise<void> {
	watchPassStops = { all: false, accounts: new Set(), checked: new Set() };
	try {
		await runAutoOrderWatchPass(tabId, accounts, quotes, liveOrders, cashTickers);
	} finally {
		watchPassStops = null;
	}
}

async function runAutoOrderWatchPass(
	tabId: number,
	accounts: AccountExcessCash[],
	quotes: TickerQuotes,
	liveOrders: LiveOrderItem[],
	cashTickers: readonly string[]
): Promise<void> {
	const watches = await enqueueCoordinator(() => getAutoOrderWatchMap());
	diag('watch', 'pass', { count: Object.keys(watches).length });
	const accountsByNumber = new Map(accounts.map((account) => [account.accountNumber, account]));
	const twGet = createTabTwGet(tabId);
	const twDelete = createTabTwDelete(tabId);
	const now = Date.now();
	let changed = false;

	for (const live of liveOrders) {
		if (live.source !== AUTO_ORDER_TAG.source || watches[live.accountNumber] || !isAutoOrderAction(live.action)) continue;
		if (live.status === 'Cancel Requested') continue;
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
		diag('watch', 'adopted live order', diagWatch(watches[live.accountNumber]));
		changed = true;
	}

	for (const accountNumber of Object.keys(watches)) {
		let watch = watches[accountNumber];
		const account = accountsByNumber.get(accountNumber);
		const log = (message: string, details: Record<string, unknown> = {}) =>
			diag('watch', message, { acct: diagAccount(accountNumber), orderId: watch.orderId, ...details });
		if (!account) {
			log('skip: account not found');
			continue;
		}

		const live = liveOrders.find((order) => order.accountNumber === accountNumber && order.id === watch.orderId);
		log('inspect', { watch: diagWatch(watch), live: live ? diagOrder(live) : null });
		if (stoppedDuringWatchPass(accountNumber)) continue;
		if (watch.stopped) {
			try {
				const next = await processStoppedWatch(tabId, watch, live);
				log('stopped watch', { cleared: !next });
				if (!next) delete watches[accountNumber];
				else watches[accountNumber] = next;
				if (next !== watch) changed = true;
			} catch (error) {
				log('stopped watch error', { error: diagError(error) });
				// Retry on the next watch alarm
			}
			continue;
		}
		let justCancelled = false;
		if (live && !watch.cancelRequested) {
			if (watch.repriced) {
				log('wait: already repriced');
				continue;
			}
			const age = now - watch.submittedAt;
			const naturalDue = age >= AUTO_ORDER_ONE_CENT_REPRICE_AFTER_MS;
			const stepDue = age >= AUTO_ORDER_REPRICE_AFTER_MS;
			if (!naturalDue && !stepDue) {
				log('wait: too soon', { ageSec: Math.round(age / 1000) });
				continue;
			}
			if (!(await autoInvestStillEnabled(accountNumber))) {
				log('skip: disabled');
				continue;
			}
			if (!isUsMarketHours()) {
				log('skip: market closed');
				continue;
			}
			if ((await getUncertainOrderMap())[accountNumber]) {
				log('skip: uncertain order');
				continue;
			}

			const quote = quotes[watch.symbol];
			if (!quote || quote.tradingHalted) {
				log('skip: quote missing or halted', { quote: diagQuote(quote) });
				continue;
			}
			if (!quoteIsFresh(quote.updatedAt, now)) {
				log('skip: stale quote', { quote: diagQuote(quote) });
				continue;
			}
			if (!quoteSpreadAcceptable(quote.bid, quote.ask)) {
				log('skip: spread too wide', { quote: diagQuote(quote) });
				continue;
			}

			const naturalPrice = naturalDue
				? autoInvestNaturalRepricePrice(watch.action, watch.currentLimitPrice, quote)
				: null;
			if (naturalPrice === null && !stepDue) {
				log('wait: no one-cent reprice available', { quote: diagQuote(quote), current: watch.currentLimitPrice });
				continue;
			}

			const nextPrice = naturalPrice ?? autoInvestRepricePrice(watch.action, watch.currentLimitPrice);
			if (nextPrice === null) {
				log('drop: no reprice');
				delete watches[accountNumber];
				changed = true;
				continue;
			}

			try {
				log('cancelling', { nextPrice, quote: diagQuote(quote) });
				await cancelOrder(twDelete, accountNumber, watch.orderId);
				watch = {
					...watch,
					cancelRequested: true,
					...(naturalPrice !== null ? { replacementLimitPrice: naturalPrice } : {})
				};
				watches[accountNumber] = watch;
				changed = true;
			} catch (error) {
				log('cancel failed', { error: diagError(error) });
				continue;
			}

			const cancelledWatch = watch;
			await enqueueCoordinator(async () => {
				if (!stoppedDuringWatchPass(accountNumber)) await setAutoOrderWatch(cancelledWatch);
			});
			justCancelled = true;
		}

		if (watch.cancelRequested) {
			const nextWatch = await replaceCancelledWatch(tabId, account, watch, quotes, cashTickers, justCancelled);
			if (nextWatch) watches[accountNumber] = nextWatch;
			else delete watches[accountNumber];
			changed = true;
			continue;
		}

		let snapshot;
		try {
			snapshot = await fetchAccountOrderSnapshot(twGet, accountNumber, watch.orderId, watchStartDate(watch));
		} catch (error) {
			log('lookup failed', { error: diagError(error) });
			continue;
		}

		log('status', { status: snapshot?.status ?? 'not found' });
		if (snapshot && PENDING_ORDER_STATUSES.has(snapshot.status)) continue;
		if (!snapshot) continue;

		if (snapshot.status === 'Filled') {
			delete watches[accountNumber];
			changed = true;
			continue;
		}

		if (TERMINAL_ORDER_STATUSES.has(snapshot.status)) {
			delete watches[accountNumber];
			changed = true;
		}
	}

	await enqueueCoordinator(async () => {
		const stops = watchPassStops;
		if (stops && (stops.all || stops.accounts.size > 0)) {
			const latest = await getAutoOrderWatchMap();
			for (const accountNumber of new Set([...Object.keys(watches), ...Object.keys(latest)])) {
				if (!stoppedDuringWatchPass(accountNumber)) continue;
				if (latest[accountNumber]) watches[accountNumber] = latest[accountNumber];
				else if (watches[accountNumber] && !stops.checked.has(accountNumber)) {
					watches[accountNumber] = markWatchStopped(watches[accountNumber]);
				} else delete watches[accountNumber];
			}
			changed = true;
		}
		if (!(await hasPrivacyConsent())) return;
		if (changed) await saveAutoOrderWatches(watches);
		else await ensureWatchAlarm();
	});
}

type StopCancelResult = { cancelled: number; failed: boolean; cancelledAccounts: string[] };

function orderLookupAccount(accountNumber: string): AccountExcessCash {
	return {
		accountNumber,
		accountName: accountNumber,
		cashBalance: null,
		futuresOvernightMargin: null,
		cryptoMargin: null,
		excessCashBalance: null,
		balancesKnown: false
	};
}

function stoppedWatchFromLive(live: LiveOrderItem, cancelRequested: boolean): AutoOrderWatch | null {
	if (!isAutoOrderAction(live.action)) return null;
	const parsed = live.price ? Number.parseFloat(live.price) : NaN;
	const price = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
	return {
		accountNumber: live.accountNumber,
		orderId: live.id,
		symbol: live.symbol,
		action: live.action,
		quantity: live.quantity,
		startLimitPrice: price,
		currentLimitPrice: price,
		submittedAt: live.receivedAt ?? Date.now(),
		repriced: true,
		cancelRequested,
		stopped: true
	};
}

async function cancelPendingAutoOrders(scope: { accountNumber?: string; known?: string[] }): Promise<StopCancelResult> {
	const result: StopCancelResult = { cancelled: 0, failed: false, cancelledAccounts: [] };
	const inScope = (accountNumber: string): boolean => !scope.accountNumber || scope.accountNumber === accountNumber;
	const stops = watchPassStops;
	if (stops) {
		if (scope.accountNumber) stops.accounts.add(scope.accountNumber);
		else stops.all = true;
		for (const accountNumber of [...stops.checked]) {
			if (inScope(accountNumber)) stops.checked.delete(accountNumber);
		}
	}

	const watches = await getAutoOrderWatchMap();
	let watchesChanged = false;
	for (const [accountNumber, watch] of Object.entries(watches)) {
		if (!inScope(accountNumber)) continue;
		watches[accountNumber] = markWatchStopped(watch);
		watchesChanged = true;
	}
	if (watchesChanged) await saveAutoOrderWatches(watches);

	try {
		if (!(await hasPrivacyConsent())) throw new Error('Privacy consent is required');
		const tabId = await findTastytradeTabId();
		if (tabId === null) throw new Error('No tastytrade tab');
		const twGet = createTabTwGet(tabId);
		const twDelete = createTabTwDelete(tabId);
		const [uncertain, inFlight] = await Promise.all([getUncertainOrderMap(), getInFlightOrders()]);

		const accountNumbers = new Set<string>();
		if (scope.accountNumber) {
			accountNumbers.add(scope.accountNumber);
		} else {
			for (const accountNumber of [
				...(scope.known ?? []),
				...Object.keys(watches),
				...Object.keys(uncertain),
				...Object.keys(inFlight)
			]) {
				accountNumbers.add(accountNumber);
			}
			try {
				for (const accountNumber of await fetchAccountNumbers(twGet)) accountNumbers.add(accountNumber);
			} catch {
				result.failed = true;
			}
		}

		for (const accountNumber of accountNumbers) {
			let liveOrders: LiveOrderItem[];
			try {
				liveOrders = await fetchAllLiveOrders(twGet, [orderLookupAccount(accountNumber)], { strict: true });
			} catch {
				result.failed = true;
				continue;
			}
			stops?.checked.add(accountNumber);

			const watch = watches[accountNumber];
			const pending = liveOrders.filter(
				(order) =>
					order.source === AUTO_ORDER_TAG.source || (order.id === watch?.orderId && !order.source)
			);

			let nextWatch: AutoOrderWatch | null = null;
			let accountCancelled = false;
			for (const order of pending) {
				const sameWatch = watch?.orderId === order.id ? watch : undefined;
				let requested = order.status === 'Cancel Requested' || Boolean(sameWatch?.cancelRequested);
				if (!requested) {
					try {
						await cancelOrder(twDelete, accountNumber, order.id);
						requested = true;
					} catch {
						result.failed = true;
					}
				}
				if (requested) {
					result.cancelled += 1;
					accountCancelled = true;
				}
				const candidate = sameWatch ? markWatchStopped(sameWatch, requested) : stoppedWatchFromLive(order, requested);
				if (candidate && (!nextWatch || (nextWatch.cancelRequested && !candidate.cancelRequested))) {
					nextWatch = candidate;
				}
			}

			if (watch && !pending.some((order) => order.id === watch.orderId)) {
				try {
					const snapshot = await fetchAccountOrderSnapshot(twGet, accountNumber, watch.orderId, watchStartDate(watch));
					if (!snapshot || (!PENDING_ORDER_STATUSES.has(snapshot.status) && !TERMINAL_ORDER_STATUSES.has(snapshot.status))) {
						result.failed = true;
						nextWatch ??= watch;
					} else if (PENDING_ORDER_STATUSES.has(snapshot.status)) {
						if (snapshot.source && snapshot.source !== AUTO_ORDER_TAG.source) {
							result.failed = true;
						} else {
							let requested = snapshot.status === 'Cancel Requested' || watch.cancelRequested;
							if (!requested) {
								try {
									await cancelOrder(twDelete, accountNumber, watch.orderId);
									requested = true;
								} catch {
									result.failed = true;
								}
							}
							if (requested) {
								result.cancelled += 1;
								accountCancelled = true;
							}
							if (!nextWatch || !requested) nextWatch = markWatchStopped(watch, requested);
						}
					}
				} catch {
					result.failed = true;
					nextWatch ??= watch;
				}
			}

			if ((uncertain[accountNumber] || inFlight[accountNumber]?.dispatched) && pending.length === 0) {
				result.failed = true;
			}

			if (accountCancelled) result.cancelledAccounts.push(accountNumber);
			if (nextWatch) {
				watches[accountNumber] = nextWatch;
				watchesChanged = true;
			} else if (watch) {
				delete watches[accountNumber];
				watchesChanged = true;
			}
		}
	} catch {
		result.failed = true;
	}

	if (watchesChanged) await saveAutoOrderWatches(watches).catch(() => undefined);
	return result;
}

function stopResultMessage(result: StopCancelResult): string {
	if (result.failed) {
		return 'Auto-Invest stopped. Some unfilled Auto-Invest orders may still be open. Check working orders in tastytrade.';
	}
	if (result.cancelled > 0) {
		const orders = result.cancelled === 1 ? 'order' : 'orders';
		return `Auto-Invest stopped. Cancellation requested for ${result.cancelled} unfilled Auto-Invest ${orders}.`;
	}
	return 'Auto-Invest stopped. No new orders will be submitted.';
}

async function stopAndCancelAutoOrders(scope: { accountNumber?: string; known?: string[] }) {
	let result: StopCancelResult;
	try {
		result = await cancelPendingAutoOrders(scope);
	} catch {
		result = { cancelled: 0, failed: true, cancelledAccounts: [] };
	}
	return {
		ok: true,
		cancelledOrders: result.cancelled,
		cancelFailed: result.failed,
		cancelledAccounts: result.cancelledAccounts,
		message: stopResultMessage(result)
	};
}

async function checkAutoOrderWatches(): Promise<void> {
	if (isChecking) return diag('watch', 'skip: another check is running');
	isChecking = true;
	try {
		if (!(await hasPrivacyConsent())) return diag('watch', 'skip: no privacy consent');
		const watches = await getAutoOrderWatchMap();
		if (Object.keys(watches).length === 0) {
			diag('watch', 'no watches');
			await ensureWatchAlarm();
			return;
		}

		const tabId = await findTastytradeTabId();
		if (tabId === null) return diag('watch', 'skip: no tastytrade tab');
		setDiagTab(tabId);
		const twGet = createTabTwGet(tabId);
		const settings = await getAutoInvestSettings();
		const accounts = await fetchAllAccountExcessCash(twGet);
		const [quotes, liveOrders] = await Promise.all([
			fetchTickerQuotes(twGet, settings.cashTickers, { strict: true }),
			fetchAllLiveOrders(twGet, accounts, { strict: true, cashTickers: settings.cashTickers })
		]);
		await processAutoOrderWatches(tabId, accounts, quotes, liveOrders, settings.cashTickers);
	} catch (error) {
		diag('watch', 'check failed', { error: diagError(error) });
		// Retry on the next watch alarm
	} finally {
		isChecking = false;
	}
}

async function checkExcessCash(): Promise<void> {
	if (isChecking) return diag('check', 'skip: another check is running');
	isChecking = true;

	try {
		if (!(await hasPrivacyConsent())) return diag('check', 'skip: no privacy consent');

		const tabId = await findTastytradeTabId();
		if (tabId === null) return diag('check', 'skip: no tastytrade tab');
		setDiagTab(tabId);
		diag('check', 'start');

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
		} catch (error) {
			diag('check', 'failed', { error: diagError(error) });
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
				const skip = (reason: string, details: Record<string, unknown> = {}) =>
					diag('check', `skip: ${reason}`, { acct: diagAccount(key), ...details });
				diag('check', 'account', {
					acct: diagAccount(key),
					ticker,
					excessCash: account.excessCashBalance,
					cushion: settings.cashCushion,
					quote: diagQuote(quotes[ticker])
				});
				if (!account.balancesKnown || account.excessCashBalance === null) {
					skip('unknown balance');
					continue;
				}
				if (!marketOpen) {
					skip('market closed');
					continue;
				}
				if (uncertain[key]) {
					skip('uncertain order', { reason: uncertain[key].reason });
					continue;
				}
				if (watches[key]) {
					skip('active watch', { watch: diagWatch(watches[key]) });
					continue;
				}
				const holdings = holdingsByAccount.get(key);
				if (!holdings) {
					skip('holdings missing');
					continue;
				}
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
					skip('proposal blocked', { reason: proposal.reason });
					const lastWarnedAt = notified[blockedKey];
					if (typeof lastWarnedAt !== 'number' || now - lastWarnedAt >= NOTIFY_REPEAT_INTERVAL_MS) {
						notifyAutoTradeResult('Auto-trade needs review', 'An account needs a manual cash review.');
						notified[blockedKey] = now;
					}
					continue;
				}
				delete notified[blockedKey];

				if (!proposal) {
					skip('no proposal');
					continue;
				}
				if (hasConflictingPendingOrder(liveOrders, key, proposal, settings.cashTickers)) {
					skip('conflicting pending order', { orders: liveOrders.filter((o) => o.accountNumber === key).map(diagOrder) });
					continue;
				}
				const proposalQuote = quotes[proposal.symbol];
				if (!proposalQuote || proposalQuote.tradingHalted) {
					skip('quote missing or halted', { quote: diagQuote(proposalQuote) });
					continue;
				}
				if (!quoteIsFresh(proposalQuote.updatedAt, now)) {
					skip('stale quote', { quote: diagQuote(proposalQuote) });
					continue;
				}
				if (!quoteSpreadAcceptable(proposalQuote.bid, proposalQuote.ask)) {
					skip('spread too wide', { quote: diagQuote(proposalQuote) });
					continue;
				}
				const limitPrice = limitPriceFor(proposal, proposalQuote);
				if (limitPrice === null) {
					skip('no limit price');
					continue;
				}
				if (await isAutoTradeLocked(key)) {
					const lockedAt = (await getAutoTradeLocks())[key];
					skip('cooldown', { remainingSec: Math.round((lockedAt + AUTO_TRADE_COOLDOWN_MS - Date.now()) / 1000) });
					continue;
				}
				await executeAutoTrade(tabId, account, proposal, limitPrice, settings.cashTickers);
				continue;
			}

			if (account.excessCashBalance !== null && account.excessCashBalance > settings.cashCushion) {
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
		diag('check', 'done', { accounts: accounts.length, autoInvest: Object.keys(autoInvest).length });
	} catch (error) {
		diag('check', 'failed', { error: diagError(error) });
		throw error;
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
			(watch.stopped && !watch.cancelRequested) ||
			(!watch.repriced &&
			(watch.cancelRequested || now - watch.submittedAt < AUTO_ORDER_REPRICE_AFTER_MS))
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
				if (!enabled) return stopAndCancelAutoOrders({ accountNumber });
				return { ok: true };
			}
			if (type === MSG_STOP_ALL_AUTO_INVEST) {
				pauseRequested = true;
				const previous = await getAutoInvestAccounts().catch((): AutoInvestAccounts => ({}));
				await localRemove(AUTO_INVEST_ACCOUNTS_STORAGE_KEY);
				return stopAndCancelAutoOrders({ known: Object.keys(previous) });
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
