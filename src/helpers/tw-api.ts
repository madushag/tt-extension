import {
	AUTO_INVEST_CUSHION,
	AUTO_INVEST_TICKER,
	AUTO_ORDER_REPRICE_STEP,
	AUTO_ORDER_TAG,
	DEFAULT_MAX_ORDER_NOTIONAL,
	DEFAULT_MAX_ORDER_QUANTITY,
	DEFAULT_CASH_TICKERS,
	MANUAL_ORDER_TAG,
	MAX_AUTO_SPREAD_RATIO,
	MSG_TW_API_DELETE,
	MSG_TW_API_GET,
	MSG_TW_API_POST,
	NON_BLOCKING_ORDER_WARNING_CODES,
	QUOTE_MAX_AGE_MS,
	TW_SITE_URL_PATTERNS
} from './constants.js';
import {
	KNOWN_ORDER_STATUSES,
	PENDING_ORDER_STATUSES,
	POSITION_DIRECTIONS,
	TwSchemaError,
	parseBrokerAmount,
	parseIsoTimestamp,
	parsePositivePrice,
	requireAccountNumber,
	requireDataObject,
	requireFiniteAmount,
	requireItemsArray,
	requireOrderId,
	requireRecord,
	validateDryRunResponse
} from './tw-validate.js';
import type {
	AccountDividends,
	AccountExcessCash,
	AutoTradeProposal,
	BrokerOrderSnapshot,
	DailyTradeRecord,
	LiveOrderItem,
	LiveOrderLeg,
	OrderTag,
	SymbolPosition,
	TickerQuotes,
	TwAccountSummary,
	TwApiGetResponse,
	TwOrderAction,
	TwOrderDryRunResponse,
	TwOrderRequest,
	TwOrderSubmitResponse,
	TwOrderType,
	TwTimeInForce,
	TwTransactionsResponse
} from '../types/tw.js';

interface TwMarketDataItem {
	symbol?: string;
	mark?: string | number;
	last?: string | number;
	bid?: string | number;
	mid?: string | number;
	ask?: string | number;
	close?: string | number;
	'updated-at'?: string;
	'is-trading-halted'?: boolean;
}

interface TwMarketMetricItem {
	symbol?: string;
	'dividend-yield'?: string | number;
	'annual-dividend-per-share'?: string | number;
}

export class TwAuthError extends Error {
	constructor(message = 'Unauthorized') {
		super(message);
		this.name = 'TwAuthError';
	}
}

/** tastytrade answered and refused the request. */
export class TwRejectedError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'TwRejectedError';
	}
}

/**
 * True when a failed submit certainly placed no order. Any other failure (no response,
 * network error, timeout, server error) leaves the outcome unknown.
 */
export function isBrokerRejection(error: unknown): boolean {
	return error instanceof TwRejectedError || error instanceof TwAuthError;
}

export { TwSchemaError };

export type TwGet = <T>(path: string) => Promise<T>;
export type TwPost = <T>(path: string, body: unknown) => Promise<T>;
export type TwDelete = <T>(path: string) => Promise<T>;

export async function findTastytradeTabId(): Promise<number | null> {
	if (typeof chrome.tabs.getCurrent === 'function') {
		try {
			const currentTab = await chrome.tabs.getCurrent();
			if (currentTab?.id !== undefined) return currentTab.id;
		} catch {
			// Not running in a tab context
		}
	}

	const tabs = await chrome.tabs.query({ url: TW_SITE_URL_PATTERNS });
	if (tabs.length === 0) return null;
	const activeTab = tabs.find((tab) => tab.active && tab.id !== undefined);
	return (activeTab ?? tabs[0]).id ?? null;
}

export function createTabTwGet(tabId: number): TwGet {
	return async <T>(path: string): Promise<T> => {
		const response = (await chrome.tabs.sendMessage(tabId, {
			type: MSG_TW_API_GET,
			path
		})) as TwApiGetResponse | undefined;

		if (!response) {
			throw new Error('No response from tastytrade tab');
		}

		if (response.status === 401 || response.status === 403) {
			throw new TwAuthError(`HTTP ${response.status}`);
		}

		if (!response.ok) {
			throw new Error(response.error || `TW API error: HTTP ${response.status}`);
		}

		return response.body as T;
	};
}

function extractApiErrorMessage(response: TwApiGetResponse): string {
	const body = response.body as {
		error?: { message?: string; errors?: Array<{ message?: string }> };
	} | null;
	const nested = body?.error?.errors?.map((e) => e.message).filter(Boolean).join('; ');
	return nested || body?.error?.message || response.error || `TW API error: HTTP ${response.status}`;
}

export function createTabTwPost(tabId: number): TwPost {
	return async <T>(path: string, body: unknown): Promise<T> => {
		const response = (await chrome.tabs.sendMessage(tabId, {
			type: MSG_TW_API_POST,
			path,
			body
		})) as TwApiGetResponse | undefined;

		if (!response) {
			throw new Error('No response from tastytrade tab');
		}

		if (response.status === 401 || response.status === 403) {
			throw new TwAuthError(`HTTP ${response.status}`);
		}

		if (!response.ok) {
			const rejected = response.status >= 400 && response.status < 500 && response.status !== 408;
			const message = extractApiErrorMessage(response);
			throw rejected ? new TwRejectedError(message) : new Error(message);
		}

		return response.body as T;
	};
}

export function roundPriceToCent(price: number): number {
	return Math.round(price * 100) / 100;
}

export function quoteMidPrice(
	quote: { bid: number | null; ask: number | null; mid: number | null } | null | undefined,
	action: TwOrderAction
): number | null {
	if (!quote) return null;
	const raw =
		quote.mid ?? (quote.bid !== null && quote.ask !== null ? (quote.bid + quote.ask) / 2 : null);
	if (raw === null || !Number.isFinite(raw) || raw <= 0) return null;
	// Strip float noise so an exact-cent mid is not pushed to the next cent.
	const cents = Number((raw * 100).toFixed(6));
	const rounded = (action === 'Buy to Open' ? Math.floor(cents) : Math.ceil(cents)) / 100;
	return rounded > 0 ? rounded : null;
}

export function autoInvestRepricePrice(action: TwOrderAction, startPrice: number): number | null {
	if (!Number.isFinite(startPrice) || startPrice <= 0) return null;
	const next =
		action === 'Buy to Open' ? startPrice + AUTO_ORDER_REPRICE_STEP : startPrice - AUTO_ORDER_REPRICE_STEP;
	const rounded = roundPriceToCent(next);
	return rounded > 0 ? rounded : null;
}

export function quoteHasOneCentSpread(bid: number | null, ask: number | null): boolean {
	if (bid === null || ask === null || !Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0) return false;
	return Number(((ask - bid) * 100).toFixed(6)) === 1;
}

export function autoInvestNaturalRepricePrice(
	action: TwOrderAction,
	currentPrice: number,
	quote: { bid: number | null; ask: number | null } | null | undefined
): number | null {
	if (!quote || !quoteHasOneCentSpread(quote.bid, quote.ask)) return null;
	if (!Number.isFinite(currentPrice) || currentPrice <= 0) return null;
	const isBuy = action === 'Buy to Open';
	const cents = Number(((isBuy ? quote.ask : quote.bid) * 100).toFixed(6));
	const next = (isBuy ? Math.ceil(cents) : Math.floor(cents)) / 100;
	const current = roundPriceToCent(currentPrice);
	if (next <= 0 || (isBuy ? next <= current : next >= current)) return null;
	return next;
}

function executionPriceFor(
	action: TwOrderAction,
	quote: { bid: number | null; ask: number | null; mid: number | null } | null | undefined
): number | null {
	if (!quote || quote.bid === null || quote.ask === null) return null;
	return quoteMidPrice(quote, action);
}

function sizePriceFor(action: TwOrderAction, startPrice: number): number | null {
	return autoInvestRepricePrice(action, startPrice);
}

export function computeAutoTradeProposal(
	account: AccountExcessCash,
	quotes: TickerQuotes,
	selectedTicker: string = AUTO_INVEST_TICKER,
	holdings: SymbolPosition[] = [],
	cashCushion: number = AUTO_INVEST_CUSHION,
	maxOrderQuantity: number = DEFAULT_MAX_ORDER_QUANTITY,
	maxOrderNotional: number = DEFAULT_MAX_ORDER_NOTIONAL
): AutoTradeProposal | null {
	if (!account.balancesKnown || account.excessCashBalance === null) return null;

	if (account.excessCashBalance > cashCushion) {
		const quote = quotes[selectedTicker];
		const limitPrice = executionPriceFor('Buy to Open', quote);
		const sizePrice = limitPrice === null ? null : sizePriceFor('Buy to Open', limitPrice);
		if (limitPrice === null || sizePrice === null) return null;
		const investable = account.excessCashBalance - cashCushion;
		const byCash = Math.floor(investable / sizePrice);
		const byNotional = Math.floor(maxOrderNotional / sizePrice);
		const quantity = Math.min(byCash, byNotional, maxOrderQuantity);
		if (quantity <= 0) return null;
		return {
			action: 'Buy to Open',
			symbol: selectedTicker,
			quantity,
			limitPrice,
			reason: `Excess above $${cashCushion.toLocaleString()} cushion (sized at mid)`
		};
	}

	if (account.excessCashBalance < 0) {
		const needed = cashCushion - account.excessCashBalance;
		const candidates = holdings
			.map((pos) => {
				const quote = quotes[pos.symbol];
				const price = executionPriceFor('Sell to Close', quote) ?? pos.closePrice ?? 0;
				const sizePrice = price > 0 ? sizePriceFor('Sell to Close', price) ?? 0 : 0;
				return { pos, price, sizePrice };
			})
			.filter(({ pos, price, sizePrice }) => price > 0 && sizePrice > 0 && pos.quantity > 0);

		const pick = candidates
			.filter(({ pos, sizePrice }) => pos.quantity * sizePrice >= needed)
			.sort((a, b) => {
				if (a.pos.symbol === selectedTicker) return -1;
				if (b.pos.symbol === selectedTicker) return 1;
				return b.pos.quantity * b.sizePrice - a.pos.quantity * a.sizePrice;
			})[0];

		if (!pick) {
			return {
				action: 'Sell to Close',
				symbol: '',
				quantity: 0,
				blocked: true,
				reason:
					candidates.length === 0
						? `Excess negative ($${needed.toFixed(2)} needed) — no cash ETF holdings to sell`
						: `Excess negative ($${needed.toFixed(2)} needed) — requires selling multiple tickers, review manually`
			};
		}

		const quantity = Math.min(
			pick.pos.quantity,
			Math.ceil(needed / pick.sizePrice),
			maxOrderQuantity,
			Math.max(1, Math.floor(maxOrderNotional / pick.sizePrice))
		);
		return {
			action: 'Sell to Close',
			symbol: pick.pos.symbol,
			quantity,
			limitPrice: pick.price,
			reason: `Excess negative — sell ${pick.pos.symbol} at mid to restore $${cashCushion.toLocaleString()} cushion`
		};
	}

	return null;
}

export function projectedCashAfterOrder(
	excessCash: number,
	action: TwOrderAction,
	quantity: number,
	limitPrice: number,
	fees: number
): number {
	const notional = quantity * limitPrice;
	return action === 'Buy to Open' ? excessCash - notional - fees : excessCash + notional - fees;
}

export function createTabTwDelete(tabId: number): TwDelete {
	return async <T>(path: string): Promise<T> => {
		const response = (await chrome.tabs.sendMessage(tabId, {
			type: MSG_TW_API_DELETE,
			path
		})) as TwApiGetResponse | undefined;

		if (!response) {
			throw new Error('No response from tastytrade tab');
		}

		if (response.status === 401 || response.status === 403) {
			throw new TwAuthError(`HTTP ${response.status}`);
		}

		if (!response.ok) {
			throw new Error(extractApiErrorMessage(response));
		}

		return response.body as T;
	};
}

export function isUsMarketHours(now = new Date()): boolean {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone: 'America/New_York',
		weekday: 'short',
		hour: '2-digit',
		minute: '2-digit',
		hour12: false
	}).formatToParts(now);

	const weekday = parts.find((p) => p.type === 'weekday')?.value;
	if (!weekday || weekday === 'Sat' || weekday === 'Sun') return false;

	const hourRaw = Number.parseInt(parts.find((p) => p.type === 'hour')?.value ?? '0', 10);
	const hour = hourRaw === 24 ? 0 : hourRaw;
	const minute = Number.parseInt(parts.find((p) => p.type === 'minute')?.value ?? '0', 10);
	const minutesSinceMidnight = hour * 60 + minute;
	return minutesSinceMidnight >= 9 * 60 + 30 && minutesSinceMidnight < 16 * 60;
}

export function getTodayDateKey(now = new Date()): string {
	return now.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

export function quoteIsFresh(updatedAt: number | null, now = Date.now()): boolean {
	if (updatedAt === null) return false;
	return now - updatedAt <= QUOTE_MAX_AGE_MS && updatedAt - now <= 60_000;
}

export function quoteSpreadAcceptable(bid: number | null, ask: number | null): boolean {
	if (bid === null || ask === null || !(ask >= bid) || bid <= 0) return false;
	const mid = (bid + ask) / 2;
	return (ask - bid) / mid <= MAX_AUTO_SPREAD_RATIO;
}

interface TwRawOrder {
	id?: string | number;
	'account-number'?: string;
	'order-type'?: string;
	'time-in-force'?: string;
	price?: string;
	status?: string;
	source?: string;
	'received-at'?: string;
	'updated-at'?: string;
	legs?: Array<{
		symbol?: string;
		action?: string;
		quantity?: number | string;
		'remaining-quantity'?: number | string;
		fills?: Array<{
			quantity?: number | string;
			'fill-price'?: string;
			'filled-at'?: string;
		}>;
	}>;
}

function parseFilledQuantity(raw: TwRawOrder): number | null {
	const fills = raw.legs?.[0]?.fills;
	if (!Array.isArray(fills) || fills.length === 0) return 0;
	let total = 0;
	for (const fill of fills) {
		const parsed = parseBrokerAmount(fill.quantity);
		if (parsed.kind !== 'value' || parsed.value < 0) return null;
		total += parsed.value;
	}
	return total;
}

function parseRemainingQuantity(raw: TwRawOrder, quantity: number): number | null {
	const parsed = parseBrokerAmount(raw.legs?.[0]?.['remaining-quantity']);
	if (parsed.kind === 'value' && parsed.value >= 0) return parsed.value;
	const filled = parseFilledQuantity(raw);
	if (filled === null) return null;
	return Math.max(0, quantity - filled);
}

function parseOrderLegs(raw: TwRawOrder, { strict }: { strict: boolean }): LiveOrderLeg[] {
	if (!Array.isArray(raw.legs) || raw.legs.length === 0) {
		if (strict) throw new TwSchemaError('Live order legs are missing');
		return [];
	}
	const legs: LiveOrderLeg[] = [];
	for (const leg of raw.legs) {
		if (!leg?.symbol || typeof leg.symbol !== 'string') {
			if (strict) throw new TwSchemaError('Live order leg symbol is missing');
			continue;
		}
		const parsedQty = parseBrokerAmount(leg.quantity);
		if (parsedQty.kind !== 'value') {
			if (strict) throw new TwSchemaError('Live order leg quantity is invalid');
			continue;
		}
		legs.push({
			symbol: leg.symbol,
			action: typeof leg.action === 'string' && leg.action ? leg.action : 'Order',
			quantity: parsedQty.value
		});
	}
	if (strict && legs.length !== raw.legs.length) {
		throw new TwSchemaError('Live order contains a malformed leg');
	}
	return legs;
}

function orderTouchesCashEtf(legs: LiveOrderLeg[], cashTickers: readonly string[]): boolean {
	return legs.some((leg) => cashTickers.includes(leg.symbol));
}

export async function fetchTodayFilledOrders(
	twGet: TwGet,
	accounts: AccountExcessCash[]
): Promise<DailyTradeRecord[]> {
	const today = getTodayDateKey();

	const perAccount = await Promise.all(
		accounts.map(async (account) => {
			try {
				const payload = await twGet<unknown>(
					`/accounts/${encodeURIComponent(account.accountNumber)}/orders?start-date=${encodeURIComponent(today)}&status[]=Filled`
				);
				const rawItems = requireItemsArray(payload, 'Filled orders');
				const items: DailyTradeRecord[] = [];
				for (const rawUnknown of rawItems) {
					const raw = rawUnknown as TwRawOrder;
					if (raw.status !== 'Filled') continue;
					const source = raw.source;
					if (source !== AUTO_ORDER_TAG.source && source !== MANUAL_ORDER_TAG.source) continue;
					const id = requireOrderId(raw.id);
					const legs = parseOrderLegs(raw, { strict: false });
					const leg = legs[0];
					if (!leg) continue;
					const fill = raw.legs?.[0]?.fills?.[0];
					const priceParsed = parseBrokerAmount(fill?.['fill-price'] ?? raw.price);
					const price = priceParsed.kind === 'value' ? priceParsed.value : 0;
					const timeStr = fill?.['filled-at'] ?? raw['updated-at'] ?? raw['received-at'];
					const placedAt = timeStr ? Date.parse(timeStr) : Date.now();
					items.push({
						orderId: id,
						accountNumber: account.accountNumber,
						accountName: account.accountName,
						symbol: leg.symbol,
						action: (leg.action as TwOrderAction) || 'Buy to Open',
						quantity: Number.isFinite(leg.quantity) ? leg.quantity : 0,
						price: Number.isFinite(price) ? price : 0,
						orderType: (raw['order-type'] as TwOrderType) || 'Limit',
						timeInForce: (raw['time-in-force'] as TwTimeInForce) || 'Day',
						source: source === AUTO_ORDER_TAG.source ? 'auto' : 'manual',
						placedAt: Number.isFinite(placedAt) ? placedAt : Date.now(),
						date: today
					});
				}
				return items;
			} catch {
				return [];
			}
		})
	);
	return perAccount.flat().sort((a, b) => b.placedAt - a.placedAt);
}

export async function fetchAllLiveOrders(
	twGet: TwGet,
	accounts: AccountExcessCash[],
	{ strict = false, cashTickers = DEFAULT_CASH_TICKERS }: { strict?: boolean; cashTickers?: readonly string[] } = {}
): Promise<LiveOrderItem[]> {
	const perAccount = await Promise.all(
		accounts.map(async (account) => {
			try {
				const payload = await twGet<unknown>(
					`/accounts/${encodeURIComponent(account.accountNumber)}/orders/live`
				);
				const rawItems = requireItemsArray(payload, 'Live orders');
				const items: LiveOrderItem[] = [];
				for (const rawUnknown of rawItems) {
					const raw = requireRecord(rawUnknown, 'Live order') as TwRawOrder;
					const status = typeof raw.status === 'string' ? raw.status : '';
					const statusKnown = Boolean(status) && KNOWN_ORDER_STATUSES.has(status);
					if (statusKnown && !PENDING_ORDER_STATUSES.has(status)) continue;
					if (!statusKnown && !strict) {
						// Keep unknown-status orders visible in the UI so they are not treated as absent.
					} else if (!statusKnown && strict) {
						throw new TwSchemaError(`Live order status is unknown: ${status || 'missing'}`);
					}

					const id = requireOrderId(raw.id);
					const legs = parseOrderLegs(raw, { strict });
					if (legs.length === 0) {
						if (strict) throw new TwSchemaError('Live order has no usable legs');
						continue;
					}
					const displayLeg = legs.find((leg) => cashTickers.includes(leg.symbol)) ?? legs[0];
					items.push({
						id,
						accountNumber: account.accountNumber,
						accountName: account.accountName,
						symbol: displayLeg.symbol,
						action: displayLeg.action,
						quantity: displayLeg.quantity,
						price: raw.price,
						orderType: raw['order-type'] || 'Limit',
						timeInForce: raw['time-in-force'] || 'Day',
						status: status || 'Unknown',
						source: raw.source,
						legs,
						statusKnown,
						supportedCancel: legs.length === 1 && orderTouchesCashEtf(legs, cashTickers) && statusKnown,
						receivedAt: parseIsoTimestamp(raw['received-at']),
						remainingQuantity: parseRemainingQuantity(raw, displayLeg.quantity)
					});
				}
				return items;
			} catch (error) {
				if (strict || error instanceof TwSchemaError) throw error;
				return [];
			}
		})
	);
	return perAccount.flat();
}

function snapshotFromRawOrder(raw: TwRawOrder, fallbackId?: string): BrokerOrderSnapshot | null {
	try {
		const id = raw.id !== undefined ? requireOrderId(raw.id) : fallbackId;
		if (!id) return null;
		const status = typeof raw.status === 'string' ? raw.status : '';
		const legs = parseOrderLegs(raw, { strict: false });
		const leg = legs[0];
		if (!leg) return null;
		const priceParsed = parseBrokerAmount(raw.price);
		return {
			id,
			status,
			price: priceParsed.kind === 'value' ? priceParsed.value : null,
			filledQuantity: parseFilledQuantity(raw),
			remainingQuantity: parseRemainingQuantity(raw, leg.quantity),
			receivedAt: parseIsoTimestamp(raw['received-at']),
			source: raw.source,
			symbol: leg.symbol,
			action: leg.action,
			quantity: leg.quantity
		};
	} catch {
		return null;
	}
}

export async function fetchAccountOrderSnapshot(
	twGet: TwGet,
	accountNumber: string,
	orderId: string,
	startDate: string
): Promise<BrokerOrderSnapshot | null> {
	const livePayload = await twGet<unknown>(`/accounts/${encodeURIComponent(accountNumber)}/orders/live`);
	for (const rawUnknown of requireItemsArray(livePayload, 'Live orders')) {
		const snapshot = snapshotFromRawOrder(requireRecord(rawUnknown, 'Live order') as TwRawOrder);
		if (snapshot?.id === orderId) return snapshot;
	}

	const historyPayload = await twGet<unknown>(
		`/accounts/${encodeURIComponent(accountNumber)}/orders?start-date=${encodeURIComponent(startDate)}&per-page=250`
	);
	for (const rawUnknown of requireItemsArray(historyPayload, 'Orders')) {
		const snapshot = snapshotFromRawOrder(requireRecord(rawUnknown, 'Order') as TwRawOrder);
		if (snapshot?.id === orderId) return snapshot;
	}
	return null;
}

export async function cancelOrder(
	twDelete: TwDelete,
	accountNumber: string,
	orderId: string
): Promise<void> {
	await twDelete(`/accounts/${encodeURIComponent(accountNumber)}/orders/${encodeURIComponent(orderId)}`);
}

export function hasBlockingWarnings(result: TwOrderDryRunResponse): boolean {
	const warnings = result.data?.warnings;
	if (warnings === undefined) return false;
	if (!Array.isArray(warnings)) return true;
	return warnings.some((w) => !w.code || !NON_BLOCKING_ORDER_WARNING_CODES.has(w.code));
}

export function assertValidDryRun(
	result: unknown,
	expected?: { accountNumber?: string; symbol?: string; quantity?: number; action?: string }
): TwOrderDryRunResponse {
	validateDryRunResponse(result, expected);
	return result as TwOrderDryRunResponse;
}

export function buildEquityOrder(
	symbol: string,
	quantity: number,
	action: TwOrderAction,
	orderType: TwOrderType,
	timeInForce: TwTimeInForce,
	price?: number,
	tag?: OrderTag
): TwOrderRequest {
	const order: TwOrderRequest = {
		'order-type': orderType,
		'time-in-force': timeInForce,
		'price-effect': action === 'Buy to Open' ? 'Debit' : 'Credit',
		legs: [
			{
				'instrument-type': 'Equity',
				symbol,
				quantity,
				action
			}
		]
	};
	if (orderType === 'Limit' && price !== undefined) {
		order.price = price.toFixed(2);
	}
	if (tag) {
		order.source = tag.source;
		order['automated-source'] = tag.automated;
	}
	return order;
}

export async function dryRunEquityOrder(
	twPost: TwPost,
	accountNumber: string,
	symbol: string,
	quantity: number,
	action: TwOrderAction,
	orderType: TwOrderType,
	timeInForce: TwTimeInForce,
	price?: number,
	tag?: OrderTag
): Promise<TwOrderDryRunResponse> {
	const order = buildEquityOrder(symbol, quantity, action, orderType, timeInForce, price, tag);
	const result = await twPost<unknown>(
		`/accounts/${encodeURIComponent(accountNumber)}/orders/dry-run`,
		order
	);
	return assertValidDryRun(result, { accountNumber, symbol, quantity, action });
}

export async function submitEquityOrder(
	twPost: TwPost,
	accountNumber: string,
	symbol: string,
	quantity: number,
	action: TwOrderAction,
	orderType: TwOrderType,
	timeInForce: TwTimeInForce,
	price?: number,
	tag?: OrderTag
): Promise<TwOrderSubmitResponse> {
	const order = buildEquityOrder(symbol, quantity, action, orderType, timeInForce, price, tag);
	return twPost<TwOrderSubmitResponse>(
		`/accounts/${encodeURIComponent(accountNumber)}/orders`,
		order
	);
}

async function fetchAccounts(twGet: TwGet): Promise<TwAccountSummary[]> {
	const payload = await twGet<unknown>('/customers/me/accounts');
	const items = requireItemsArray(payload, 'Accounts');
	const accounts: TwAccountSummary[] = [];
	for (const itemUnknown of items) {
		const item = requireRecord(itemUnknown, 'Account item');
		const acct = requireRecord(item.account, 'Account');
		const accountNumber = requireAccountNumber(acct['account-number']);
		if (acct['is-closed'] === true) continue;
		accounts.push({
			'account-number': accountNumber,
			nickname: typeof acct.nickname === 'string' ? acct.nickname : undefined,
			'account-type-name': typeof acct['account-type-name'] === 'string' ? acct['account-type-name'] : undefined,
			'is-closed': false
		});
	}
	return accounts;
}

export async function fetchAccountNumbers(twGet: TwGet): Promise<string[]> {
	const accounts = await fetchAccounts(twGet);
	return accounts.map((account) => account['account-number']);
}

function parseRequiredBalanceField(data: Record<string, unknown>, field: string): number | null {
	const parsed = parseBrokerAmount(data[field]);
	if (parsed.kind === 'value') return parsed.value;
	return null;
}

async function fetchAccountBalance(account: TwAccountSummary, twGet: TwGet): Promise<AccountExcessCash> {
	const accountNumber = account['account-number'];
	const payload = await twGet<unknown>(`/accounts/${encodeURIComponent(accountNumber)}/balances`);
	const data = requireDataObject(payload, 'Balances');
	if (data['account-number'] !== undefined) {
		const reported = requireAccountNumber(data['account-number'], 'Balance account number');
		if (reported !== accountNumber) throw new TwSchemaError('Balance account number does not match the requested account');
	}

	const cashBalance = parseRequiredBalanceField(data, 'cash-balance');
	const futuresOvernightMargin = parseRequiredBalanceField(data, 'futures-overnight-margin-requirement');
	const cryptoMargin = parseRequiredBalanceField(data, 'cryptocurrency-margin-requirement');
	const balancesKnown = cashBalance !== null && futuresOvernightMargin !== null && cryptoMargin !== null;
	const excessCashBalance = balancesKnown ? cashBalance - futuresOvernightMargin - cryptoMargin : null;

	const accountName = account.nickname || account['account-type-name'] || accountNumber;

	return {
		accountNumber,
		accountName,
		accountType: account['account-type-name'],
		cashBalance,
		futuresOvernightMargin,
		cryptoMargin,
		excessCashBalance,
		balancesKnown
	};
}

export async function fetchSingleAccountExcessCash(
	twGet: TwGet,
	accountNumber: string,
	accountName: string
): Promise<AccountExcessCash> {
	return fetchAccountBalance(
		{ 'account-number': accountNumber, nickname: accountName },
		twGet
	);
}

export async function fetchAllAccountExcessCash(twGet: TwGet): Promise<AccountExcessCash[]> {
	const accounts = await fetchAccounts(twGet);
	return Promise.all(accounts.map((account) => fetchAccountBalance(account, twGet)));
}

export async function fetchSymbolPositions(
	twGet: TwGet,
	accounts: AccountExcessCash[],
	symbols: readonly string[],
	{ strict = false }: { strict?: boolean } = {}
): Promise<Map<string, SymbolPosition[]>> {
	const symbolSet = new Set(symbols);
	const entries = await Promise.all(
		accounts.map(async (account): Promise<[string, SymbolPosition[]] | null> => {
			try {
				const payload = await twGet<unknown>(
					`/accounts/${encodeURIComponent(account.accountNumber)}/positions`
				);
				const rawItems = requireItemsArray(payload, 'Positions');
				const bySymbol = new Map<string, SymbolPosition>();
				for (const itemUnknown of rawItems) {
					const item = requireRecord(itemUnknown, 'Position');
					const symbol = typeof item.symbol === 'string' ? item.symbol : '';
					if (!symbol) {
						if (strict) throw new TwSchemaError('Position symbol is missing');
						continue;
					}
					const rawQty = parseBrokerAmount(item.quantity);
					if (rawQty.kind !== 'value') {
						if (strict) throw new TwSchemaError('Position quantity is missing or invalid');
						continue;
					}
					const direction = typeof item['quantity-direction'] === 'string' ? item['quantity-direction'] : '';
					if (!POSITION_DIRECTIONS.has(direction)) {
						if (strict) throw new TwSchemaError('Position quantity-direction is missing or unknown');
						continue;
					}
					if (!symbolSet.has(symbol)) continue;
					if (rawQty.value === 0 || direction === 'Zero') continue;
					const sign = direction === 'Short' ? -1 : 1;
					const signedQty = sign * Math.abs(rawQty.value);
					const closePrice =
						parsePositivePrice(item['close-price']) ??
						parsePositivePrice(item['average-open-price']);
					const existing = bySymbol.get(symbol);
					if (existing) {
						existing.quantity += signedQty;
						existing.closePrice = closePrice ?? existing.closePrice;
					} else {
						bySymbol.set(symbol, {
							accountNumber: account.accountNumber,
							symbol,
							quantity: signedQty,
							closePrice
						});
					}
				}
				const ordered = symbols
					.map((sym) => bySymbol.get(sym))
					.filter((pos): pos is SymbolPosition => Boolean(pos && pos.quantity > 0));
				return [account.accountNumber, ordered];
			} catch (error) {
				if (strict || error instanceof TwSchemaError) throw error;
				return null;
			}
		})
	);

	const map = new Map<string, SymbolPosition[]>();
	for (const entry of entries) {
		if (entry) map.set(entry[0], entry[1]);
	}
	return map;
}

export async function fetchTickerQuotes(
	twGet: TwGet,
	tickers: readonly string[],
	{ strict = false }: { strict?: boolean } = {}
): Promise<TickerQuotes> {
	const quotes: TickerQuotes = Object.fromEntries(tickers.map((t) => [t, null]));
	if (tickers.length === 0) return quotes;

	try {
		const query = encodeURIComponent(tickers.join(','));
		const [marketPayload, metricsPayload] = await Promise.all([
			twGet<unknown>(`/market-data/by-type?equity=${query}`),
			twGet<unknown>(`/market-metrics?symbols=${query}`).catch(() => null)
		]);

		const marketItems = requireItemsArray(marketPayload, 'Market data');
		const metricsBySymbol = new Map<string, TwMarketMetricItem>();
		if (metricsPayload) {
			try {
				for (const metricUnknown of requireItemsArray(metricsPayload, 'Market metrics')) {
					const metric = metricUnknown as TwMarketMetricItem;
					if (metric.symbol) metricsBySymbol.set(metric.symbol, metric);
				}
			} catch {
				if (strict) throw new TwSchemaError('Market metrics response is malformed');
			}
		}

		for (const itemUnknown of marketItems) {
			const item = itemUnknown as TwMarketDataItem;
			if (!item.symbol) continue;
			const bid = parsePositivePrice(item.bid);
			const ask = parsePositivePrice(item.ask);
			const mid = parsePositivePrice(item.mid) ?? (bid && ask ? (bid + ask) / 2 : null);
			const price =
				parsePositivePrice(item.mark) ??
				parsePositivePrice(item.last) ??
				mid ??
				ask ??
				parsePositivePrice(item.close);
			if (price !== null) {
				const metric = metricsBySymbol.get(item.symbol);
				const rawYield = parsePositivePrice(metric?.['dividend-yield']);
				const annualDiv = parsePositivePrice(metric?.['annual-dividend-per-share']);
				const dividendYield = rawYield ?? (annualDiv ? annualDiv / price : null);
				quotes[item.symbol] = {
					price,
					bid,
					mid,
					ask,
					dividendYield,
					updatedAt: parseIsoTimestamp(item['updated-at']),
					tradingHalted: item['is-trading-halted'] === true
				};
			}
		}
	} catch (error) {
		if (strict) throw error;
	}

	return quotes;
}

export async function fetchAccountDividends(
	twGet: TwGet,
	accounts: AccountExcessCash[],
	symbols: readonly string[]
): Promise<Map<string, AccountDividends>> {
	const symbolSet = new Set(symbols.map((s) => s.toUpperCase()));
	const MAX_PAGES = 20;

	const entries = await Promise.all(
		accounts.map(async (account): Promise<[string, AccountDividends] | null> => {
			try {
				const byYear: Record<number, number> = {};
				let page = 0;
				let totalPages = 1;

				while (page < totalPages && page < MAX_PAGES) {
					const payload = await twGet<TwTransactionsResponse>(
						`/accounts/${encodeURIComponent(account.accountNumber)}/transactions?type=Money%20Movement&sub-type=Dividend&per-page=250&page-offset=${page}`
					);
					const items = Array.isArray(payload.data?.items) ? payload.data.items : [];
					for (const item of items) {
						const sym = item.symbol?.toUpperCase();
						if (!sym || !symbolSet.has(sym)) continue;

						const rawVal = item['net-value'] ?? item.value;
						const parsed = parseBrokerAmount(rawVal);
						if (parsed.kind !== 'value' || parsed.value === 0) continue;

						const effect = (item['net-value-effect'] ?? item['value-effect'] ?? 'Credit').toLowerCase();
						const signed = effect === 'debit' ? -Math.abs(parsed.value) : Math.abs(parsed.value);

						const dateStr = item['transaction-date'] ?? item['executed-at'] ?? '';
						const yr = Number.parseInt(dateStr.slice(0, 4), 10);
						if (Number.isInteger(yr)) {
							byYear[yr] = (byYear[yr] ?? 0) + signed;
						}
					}

					totalPages = payload.pagination?.['total-pages'] ?? 1;
					page += 1;
				}

				return [account.accountNumber, { byYear }];
			} catch {
				return null;
			}
		})
	);

	const result = new Map<string, AccountDividends>();
	for (const entry of entries) {
		if (entry) result.set(entry[0], entry[1]);
	}
	return result;
}

export function dryRunFees(result: TwOrderDryRunResponse): number {
	return requireFiniteAmount(result.data?.['fee-calculation']?.['total-fees'], 'Dry-run total-fees');
}
