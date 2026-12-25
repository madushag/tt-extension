import {
	ACCOUNT_CHECK_ALARM_NAME,
	ACCOUNT_TICKER_STORAGE_KEY,
	AUTO_INVEST_ACCOUNTS_STORAGE_KEY,
	AUTO_INVEST_SETTINGS_STORAGE_KEY,
	AUTO_INVEST_TICKER,
	AUTO_ORDER_TAG,
	AUTO_TRADE_COOLDOWN_MS,
	AUTO_TRADE_LOCKS_STORAGE_KEY,
	CHROME_ALARM_MIN_INTERVAL_MS,
	EXCESS_CASH_NOTIFY_THRESHOLD,
	HOLDING_TICKERS,
	IN_FLIGHT_ORDERS_STORAGE_KEY,
	MSG_AUTO_TRADE_EXECUTED,
	MSG_CLEAR_LOCAL_DATA,
	MSG_GET_ORDER_COORDINATOR_STATE,
	MSG_RESOLVE_UNCERTAIN_ORDER,
	MSG_SET_AUTO_INVEST,
	MSG_STOP_ALL_AUTO_INVEST,
	NOTIFIED_ACCOUNTS_STORAGE_KEY,
	NOTIFY_REPEAT_INTERVAL_MS,
	UNCERTAIN_ORDERS_STORAGE_KEY
} from './helpers/constants.js';
import { getAutoInvestSettings, getCheckIntervalMs } from './helpers/settings.js';
import {
	computeAutoTradeProposal,
	createTabTwGet,
	createTabTwPost,
	dryRunEquityOrder,
	dryRunFees,
	fetchAllAccountExcessCash,
	fetchAllLiveOrders,
	fetchSymbolPositions,
	fetchTickerQuotes,
	findTastytradeTabId,
	hasBlockingWarnings,
	isUsMarketHours,
	projectedCashAfterOrder,
	quoteIsFresh,
	quoteSpreadAcceptable,
	submitEquityOrder
} from './helpers/tw-api.js';
import { parseConfirmedSubmit } from './helpers/tw-validate.js';
import type {
	AccountExcessCash,
	AutoTradeProposal,
	LiveOrderItem,
	SymbolPosition,
	TickerQuote,
	UncertainOrderRecord
} from './types/tw.js';

type NotifiedAccounts = Record<string, number>;
type AutoInvestAccounts = Record<string, boolean>;
type AutoTradeLocks = Record<string, number>;
type UncertainOrders = Record<string, UncertainOrderRecord>;
type InFlightOrders = Record<string, { startedAt: number; dispatched: boolean }>;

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

async function getNotifiedAccounts(): Promise<NotifiedAccounts> {
	const result = await chrome.storage.local.get(NOTIFIED_ACCOUNTS_STORAGE_KEY);
	return (result[NOTIFIED_ACCOUNTS_STORAGE_KEY] as NotifiedAccounts | undefined) ?? {};
}

async function getAutoInvestAccounts(): Promise<AutoInvestAccounts> {
	const result = await chrome.storage.local.get(AUTO_INVEST_ACCOUNTS_STORAGE_KEY);
	return (result[AUTO_INVEST_ACCOUNTS_STORAGE_KEY] as AutoInvestAccounts | undefined) ?? {};
}

async function getAccountTickers(): Promise<Record<string, string>> {
	const result = await chrome.storage.local.get(ACCOUNT_TICKER_STORAGE_KEY);
	return (result[ACCOUNT_TICKER_STORAGE_KEY] as Record<string, string> | undefined) ?? {};
}

async function getAutoTradeLocks(): Promise<AutoTradeLocks> {
	const result = await chrome.storage.local.get(AUTO_TRADE_LOCKS_STORAGE_KEY);
	return (result[AUTO_TRADE_LOCKS_STORAGE_KEY] as AutoTradeLocks | undefined) ?? {};
}

async function getUncertainOrders(): Promise<UncertainOrders> {
	const result = await chrome.storage.local.get(UNCERTAIN_ORDERS_STORAGE_KEY);
	return (result[UNCERTAIN_ORDERS_STORAGE_KEY] as UncertainOrders | undefined) ?? {};
}

async function getInFlightOrders(): Promise<InFlightOrders> {
	const result = await chrome.storage.local.get(IN_FLIGHT_ORDERS_STORAGE_KEY);
	return (result[IN_FLIGHT_ORDERS_STORAGE_KEY] as InFlightOrders | undefined) ?? {};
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
	await chrome.storage.local.set({ [AUTO_TRADE_LOCKS_STORAGE_KEY]: locks });
}

async function setUncertainOrder(record: UncertainOrderRecord): Promise<void> {
	const current = await getUncertainOrders();
	current[record.accountNumber] = record;
	await chrome.storage.local.set({ [UNCERTAIN_ORDERS_STORAGE_KEY]: current });
}

async function setInFlight(accountNumber: string, dispatched: boolean): Promise<void> {
	const current = await getInFlightOrders();
	current[accountNumber] = { startedAt: Date.now(), dispatched };
	await chrome.storage.local.set({ [IN_FLIGHT_ORDERS_STORAGE_KEY]: current });
}

async function clearInFlight(accountNumber: string): Promise<void> {
	const current = await getInFlightOrders();
	delete current[accountNumber];
	await chrome.storage.local.set({ [IN_FLIGHT_ORDERS_STORAGE_KEY]: current });
}

async function migrateLegacySyncStorage(): Promise<void> {
	const legacy = await chrome.storage.sync.get([AUTO_INVEST_ACCOUNTS_STORAGE_KEY, ACCOUNT_TICKER_STORAGE_KEY]);
	const legacyTickers = legacy[ACCOUNT_TICKER_STORAGE_KEY];
	if (legacyTickers && typeof legacyTickers === 'object') {
		const local = await chrome.storage.local.get(ACCOUNT_TICKER_STORAGE_KEY);
		if (!local[ACCOUNT_TICKER_STORAGE_KEY]) {
			await chrome.storage.local.set({ [ACCOUNT_TICKER_STORAGE_KEY]: legacyTickers });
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
	const price = proposal.action === 'Buy to Open' ? quote.ask : quote.bid;
	return price !== null && Number.isFinite(price) && price > 0 ? price : null;
}

function liveOrderConflicts(order: LiveOrderItem, proposal: AutoTradeProposal): boolean {
	if (!order.statusKnown) return true;
	if (order.source === AUTO_ORDER_TAG.source) return true;
	const symbols = order.legs.map((leg) => leg.symbol);
	if (symbols.includes(proposal.symbol)) return true;
	return symbols.some((symbol) => (HOLDING_TICKERS as readonly string[]).includes(symbol));
}

function hasConflictingPendingOrder(
	liveOrders: LiveOrderItem[],
	accountNumber: string,
	proposal: AutoTradeProposal
): boolean {
	return liveOrders.some((order) => order.accountNumber === accountNumber && liveOrderConflicts(order, proposal));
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
	limitPrice: number
): Promise<void> {
	const twPost = createTabTwPost(tabId);
	const twGet = createTabTwGet(tabId);

	try {
		if (!(await autoInvestStillEnabled(account.accountNumber))) return;
		if ((await getUncertainOrders())[account.accountNumber]) return;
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
			if ((await getUncertainOrders())[account.accountNumber]) return;

			await setAutoTradeLock(account.accountNumber);
			await setInFlight(account.accountNumber, false);

			if (!(await autoInvestStillEnabled(account.accountNumber))) {
				await clearInFlight(account.accountNumber);
				return;
			}

			const latestOrders = await fetchAllLiveOrders(twGet, [account], { strict: true });
			if (hasConflictingPendingOrder(latestOrders, account.accountNumber, proposal)) {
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
	const uncertain = await getUncertainOrders();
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
	await chrome.storage.local.set({ [UNCERTAIN_ORDERS_STORAGE_KEY]: remaining });
}

async function checkExcessCash(): Promise<void> {
	if (isChecking) return;
	isChecking = true;

	try {
		const tabId = await findTastytradeTabId();
		if (tabId === null) return;

		const twGet = createTabTwGet(tabId);
		let accounts: AccountExcessCash[];
		let quotes: Record<string, TickerQuote | null>;
		let liveOrders: LiveOrderItem[];
		let holdingsByAccount: Map<string, SymbolPosition[]>;
		try {
			const [fetchedAccounts, fetchedQuotes] = await Promise.all([
				fetchAllAccountExcessCash(twGet),
				fetchTickerQuotes(twGet, HOLDING_TICKERS, { strict: true })
			]);
			accounts = fetchedAccounts;
			quotes = fetchedQuotes;
			[liveOrders, holdingsByAccount] = await Promise.all([
				fetchAllLiveOrders(twGet, accounts, { strict: true }),
				fetchSymbolPositions(twGet, accounts, HOLDING_TICKERS, { strict: true })
			]);
			await reconcileUncertainOrders(twGet, accounts);
		} catch {
			return;
		}

		const [notified, autoInvest, accountTickers, settings, uncertain] = await Promise.all([
			getNotifiedAccounts(),
			getAutoInvestAccounts(),
			getAccountTickers(),
			getAutoInvestSettings(),
			getUncertainOrders()
		]);
		const now = Date.now();
		const marketOpen = isUsMarketHours();

		for (const account of accounts) {
			const key = account.accountNumber;
			const blockedKey = `blocked-${key}`;
			const isAutoInvest = Boolean(autoInvest[key]);
			const ticker = accountTickers[key] || AUTO_INVEST_TICKER;

			if (isAutoInvest) {
				if (!account.balancesKnown || account.excessCashBalance === null) continue;
				if (!marketOpen) continue;
				if (uncertain[key]) continue;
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

				if (!proposal || hasConflictingPendingOrder(liveOrders, key, proposal)) continue;
				const proposalQuote = quotes[proposal.symbol];
				if (!proposalQuote || proposalQuote.tradingHalted) continue;
				if (!quoteIsFresh(proposalQuote.updatedAt, now)) continue;
				if (!quoteSpreadAcceptable(proposalQuote.bid, proposalQuote.ask)) continue;
				const limitPrice = limitPriceFor(proposal, proposalQuote);
				if (limitPrice === null || (await isAutoTradeLocked(key))) continue;
				await executeAutoTrade(tabId, account, proposal, limitPrice);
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

		await chrome.storage.local.set({
			[NOTIFIED_ACCOUNTS_STORAGE_KEY]: notified
		});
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
	if (alarm.name !== ACCOUNT_CHECK_ALARM_NAME) return;
	void checkExcessCash();
});

chrome.storage.onChanged.addListener((changes, area) => {
	if (area === 'sync' && changes[AUTO_INVEST_SETTINGS_STORAGE_KEY]) {
		void ensureCheckAlarm(true);
	}
	if (area === 'local' && changes[AUTO_INVEST_ACCOUNTS_STORAGE_KEY]) {
		const next = (changes[AUTO_INVEST_ACCOUNTS_STORAGE_KEY].newValue as AutoInvestAccounts | undefined) ?? {};
		pauseRequested = Object.values(next).every((enabled) => !enabled);
	}
});

chrome.runtime.onInstalled.addListener(() => {
	void migrateLegacySyncStorage().catch(() => {
		// Ignore storage errors
	});
	void ensureCheckAlarm(true);
});

chrome.runtime.onStartup.addListener(() => {
	void ensureCheckAlarm();
});

if (chrome.runtime.onMessage) {
	chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
		const type = message?.type;
		if (
			type !== MSG_SET_AUTO_INVEST &&
			type !== MSG_STOP_ALL_AUTO_INVEST &&
			type !== MSG_RESOLVE_UNCERTAIN_ORDER &&
			type !== MSG_CLEAR_LOCAL_DATA &&
			type !== MSG_GET_ORDER_COORDINATOR_STATE
		) {
			return false;
		}

		void enqueueCoordinator(async () => {
			if (type === MSG_SET_AUTO_INVEST) {
				const accountNumber = typeof message.accountNumber === 'string' ? message.accountNumber : '';
				const enabled = Boolean(message.enabled);
				if (!accountNumber) throw new Error('Account is required');
				const current = await getAutoInvestAccounts();
				if (enabled) current[accountNumber] = true;
				else delete current[accountNumber];
				pauseRequested = Object.values(current).every((flag) => !flag);
				await chrome.storage.local.set({ [AUTO_INVEST_ACCOUNTS_STORAGE_KEY]: current });
				return { ok: true };
			}
			if (type === MSG_STOP_ALL_AUTO_INVEST) {
				pauseRequested = true;
				await chrome.storage.local.remove(AUTO_INVEST_ACCOUNTS_STORAGE_KEY);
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
				const current = await getUncertainOrders();
				delete current[accountNumber];
				await chrome.storage.local.set({ [UNCERTAIN_ORDERS_STORAGE_KEY]: current });
				return { ok: true };
			}
			if (type === MSG_CLEAR_LOCAL_DATA) {
				pauseRequested = true;
				await chrome.storage.local.clear();
				return { ok: true };
			}
			const [autoInvest, uncertain, inFlight] = await Promise.all([
				getAutoInvestAccounts(),
				getUncertainOrders(),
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
