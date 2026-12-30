import {
	BOX_CONTRACT_MULTIPLIER,
	BOX_NOTIONAL_TOLERANCE_PCT,
	BOX_PRICE_TICK,
	BOX_ROUND_STRIKE_STEPS,
	BOX_STRIKE_RANGE_PCT,
	BOX_UNDERLYING,
	BOX_WIDTH_CANDIDATES
} from './constants.js';
import { assertValidDryRun, getTodayDateKey, type TwGet, type TwPost } from './tw-api.js';
import { parseBrokerAmount, parsePositivePrice, requireItemsArray, requireRecord } from './tw-validate.js';
import type {
	AccountExcessCash,
	BoxDirection,
	BoxLegs,
	BoxPricing,
	BoxStrikeSelection,
	DetectedBox,
	LiveOrderItem,
	OptionQuote,
	OrderTag,
	ParsedOccSymbol,
	SpxExpiration,
	SpxOptionPosition,
	SpxStrike,
	TwMultiLegOrderRequest,
	TwOptionAction,
	TwOptionOrderLeg,
	TwOrderDryRunResponse,
	TwOrderSubmitResponse,
	TwTimeInForce
} from '../types/tw.js';

interface TwNestedChainResponse {
	data?: {
		items?: Array<{
			'root-symbol'?: string;
			expirations?: Array<{
				'expiration-type'?: string;
				'expiration-date'?: string;
				'days-to-expiration'?: number | string;
				'settlement-type'?: string;
				strikes?: Array<{
					'strike-price'?: number | string;
					call?: string;
					put?: string;
				}>;
			}>;
		}>;
	};
}

interface TwQuoteItem {
	symbol?: string;
	bid?: string | number;
	ask?: string | number;
	mid?: string | number;
	mark?: string | number;
	last?: string | number;
}

interface TwQuoteResponse {
	data?: {
		items?: TwQuoteItem[];
	};
}

function toNumber(value?: string | number | null): number | null {
	if (value === undefined || value === null || value === '') return null;
	const parsed = typeof value === 'number' ? value : Number.parseFloat(value);
	return Number.isFinite(parsed) ? parsed : null;
}

export async function fetchSpxExpirations(twGet: TwGet): Promise<SpxExpiration[]> {
	const payload = await twGet<TwNestedChainResponse>(`/option-chains/${BOX_UNDERLYING}/nested`);
	if (!Array.isArray(payload.data?.items)) {
		throw new Error('SPX option chain items are missing');
	}
	const expirations: SpxExpiration[] = [];

	// SPX returns multiple chains (SPX AM monthlies, SPXW PM weeklies), so every item is read
	for (const chain of payload.data.items) {
		const root = chain['root-symbol'] ?? BOX_UNDERLYING;
		for (const exp of chain.expirations ?? []) {
			const date = exp['expiration-date'];
			const dte = toNumber(exp['days-to-expiration']);
			if (!date || dte === null) continue;

			const strikes: SpxStrike[] = [];
			for (const s of exp.strikes ?? []) {
				const strike = toNumber(s['strike-price']);
				if (strike === null || !s.call || !s.put) continue;
				strikes.push({ strike, call: s.call, put: s.put });
			}
			strikes.sort((a, b) => a.strike - b.strike);

			expirations.push({
				root,
				date,
				dte,
				expirationType: exp['expiration-type'] ?? '',
				settlementType: exp['settlement-type'] ?? '',
				strikes
			});
		}
	}

	return expirations.sort((a, b) => a.date.localeCompare(b.date) || a.root.localeCompare(b.root));
}

export async function fetchSpxSpot(twGet: TwGet): Promise<number | null> {
	const payload = await twGet<TwQuoteResponse>(`/market-data/by-type?index=${BOX_UNDERLYING}`);
	if (!Array.isArray(payload.data?.items)) return null;
	const item = payload.data.items[0];
	if (!item) return null;
	const bid = toNumber(item.bid);
	const ask = toNumber(item.ask);
	return (
		toNumber(item.mark) ??
		toNumber(item.last) ??
		toNumber(item.mid) ??
		(bid !== null && ask !== null ? (bid + ask) / 2 : null)
	);
}

export async function fetchOptionQuotes(twGet: TwGet, symbols: string[]): Promise<Map<string, OptionQuote>> {
	const quotes = new Map<string, OptionQuote>();
	if (symbols.length === 0) return quotes;

	const payload = await twGet<TwQuoteResponse>(
		`/market-data/by-type?equity-option=${encodeURIComponent(symbols.join(','))}`
	);
	if (!Array.isArray(payload.data?.items)) {
		throw new Error('Option quote items are missing');
	}
	for (const item of payload.data.items) {
		if (!item.symbol) continue;
		const bid = toNumber(item.bid);
		const ask = toNumber(item.ask);
		const mid = toNumber(item.mid) ?? (bid !== null && ask !== null ? (bid + ask) / 2 : null);
		const quote = { bid, ask, mid };
		quotes.set(item.symbol, quote);
		const compact = item.symbol.replace(/\s+/g, '');
		if (compact !== item.symbol) quotes.set(compact, quote);
	}
	return quotes;
}

function quoteForSymbol(quotes: Map<string, OptionQuote>, symbol: string): OptionQuote | undefined {
	return quotes.get(symbol) ?? quotes.get(symbol.replace(/\s+/g, ''));
}

export function isRoundStrike(strike: number): boolean {
	return strike % BOX_ROUND_STRIKE_STEPS[0] === 0;
}

function roundStrikeScore(selection: BoxStrikeSelection): number {
	return (isRoundStrike(selection.lower.strike) ? 1 : 0) + (isRoundStrike(selection.upper.strike) ? 1 : 0);
}

export function isStrikeInRange(strike: number, spot: number): boolean {
	return strike >= spot * (1 - BOX_STRIKE_RANGE_PCT) && strike <= spot * (1 + BOX_STRIKE_RANGE_PCT);
}

export function selectBoxStrikes(
	expiration: SpxExpiration,
	spot: number,
	targetFaceValue: number
): BoxStrikeSelection | null {
	if (!(spot > 0) || !(targetFaceValue > 0)) return null;

	const strikeByValue = new Map(expiration.strikes.map((s) => [s.strike, s]));
	const candidates: BoxStrikeSelection[] = [];

	for (const width of BOX_WIDTH_CANDIDATES) {
		const idealLower = spot - width / 2;
		for (const step of BOX_ROUND_STRIKE_STEPS) {
			const lowerValue = Math.round(idealLower / step) * step;
			const upperValue = lowerValue + width;
			if (lowerValue >= spot || upperValue <= spot) continue;
			if (!isStrikeInRange(lowerValue, spot) || !isStrikeInRange(upperValue, spot)) continue;

			const lower = strikeByValue.get(lowerValue);
			const upper = strikeByValue.get(upperValue);
			if (!lower || !upper) continue;

			const quantity = Math.max(1, Math.round(targetFaceValue / (width * BOX_CONTRACT_MULTIPLIER)));
			candidates.push({
				lower,
				upper,
				width,
				quantity,
				faceValue: quantity * width * BOX_CONTRACT_MULTIPLIER
			});
			break;
		}
	}

	if (candidates.length === 0) return null;

	const deviation = (c: BoxStrikeSelection): number => Math.abs(c.faceValue - targetFaceValue) / targetFaceValue;
	const withinTolerance = candidates.filter((c) => deviation(c) <= BOX_NOTIONAL_TOLERANCE_PCT);
	const pool = withinTolerance.length > 0
		? withinTolerance
		: [...candidates].sort((a, b) => deviation(a) - deviation(b)).slice(0, 1);

	return [...pool].sort(
		(a, b) => a.quantity - b.quantity || roundStrikeScore(b) - roundStrikeScore(a) || a.width - b.width
	)[0];
}

export function computeBoxPricing(
	legs: BoxLegs,
	quotes: Map<string, OptionQuote>,
	direction: BoxDirection
): BoxPricing {
	const c1 = quoteForSymbol(quotes, legs.lower.call);
	const c2 = quoteForSymbol(quotes, legs.upper.call);
	const p1 = quoteForSymbol(quotes, legs.lower.put);
	const p2 = quoteForSymbol(quotes, legs.upper.put);
	if (!c1 || !c2 || !p1 || !p2) return { mid: null, natural: null };

	const mid =
		c1.mid !== null && c2.mid !== null && p1.mid !== null && p2.mid !== null
			? c1.mid - c2.mid + (p2.mid - p1.mid)
			: null;

	let natural: number | null = null;
	if (direction === 'lend') {
		if (c1.ask !== null && c2.bid !== null && p2.ask !== null && p1.bid !== null) {
			natural = c1.ask - c2.bid + (p2.ask - p1.bid);
		}
	} else if (c1.bid !== null && c2.ask !== null && p2.bid !== null && p1.ask !== null) {
		natural = c1.bid - c2.ask + (p2.bid - p1.ask);
	}

	return { mid, natural };
}

export function roundToTick(price: number): number {
	return Math.round(price / BOX_PRICE_TICK) * BOX_PRICE_TICK;
}

export function impliedAnnualRate(price: number, width: number, dte: number): number | null {
	if (!(price > 0) || !(width > 0) || !(dte > 0)) return null;
	return (width / price - 1) * (365 / dte);
}

export function priceForAnnualRate(rate: number, width: number, dte: number): number | null {
	if (!Number.isFinite(rate) || !(width > 0) || !(dte > 0)) return null;
	return roundToTick(width / (1 + (rate * dte) / 365));
}

export function effectiveAnnualRate(
	price: number,
	fees: number,
	width: number,
	quantity: number,
	dte: number,
	direction: BoxDirection
): number | null {
	const premium = price * BOX_CONTRACT_MULTIPLIER * quantity;
	const cash = direction === 'lend' ? premium + fees : premium - fees;
	const faceValue = width * BOX_CONTRACT_MULTIPLIER * quantity;
	if (!(cash > 0) || !(dte > 0)) return null;
	return (faceValue / cash - 1) * (365 / dte);
}

export function buildBoxOrder(
	direction: BoxDirection,
	legs: BoxLegs,
	quantity: number,
	price: number,
	timeInForce: TwTimeInForce,
	tag: OrderTag
): TwMultiLegOrderRequest {
	const isLend = direction === 'lend';
	const longAction: TwOptionAction = 'Buy to Open';
	const shortAction: TwOptionAction = 'Sell to Open';

	// Long box = long lower call, short upper call, long upper put, short lower put; short box is the inverse
	const legSpecs: Array<{ symbol: string; action: TwOptionAction }> = [
		{ symbol: legs.lower.call, action: isLend ? longAction : shortAction },
		{ symbol: legs.upper.call, action: isLend ? shortAction : longAction },
		{ symbol: legs.upper.put, action: isLend ? longAction : shortAction },
		{ symbol: legs.lower.put, action: isLend ? shortAction : longAction }
	];

	return {
		'order-type': 'Limit',
		'time-in-force': timeInForce,
		price: price.toFixed(2),
		'price-effect': isLend ? 'Debit' : 'Credit',
		legs: legSpecs.map(
			(leg): TwOptionOrderLeg => ({
				'instrument-type': 'Equity Option',
				symbol: leg.symbol,
				quantity,
				action: leg.action
			})
		),
		source: tag.source,
		'automated-source': tag.automated
	};
}

export async function dryRunBoxOrder(
	twPost: TwPost,
	accountNumber: string,
	order: TwMultiLegOrderRequest
): Promise<TwOrderDryRunResponse> {
	const result = await twPost<unknown>(`/accounts/${encodeURIComponent(accountNumber)}/orders/dry-run`, order);
	return assertValidDryRun(result, { accountNumber });
}

export async function submitBoxOrder(
	twPost: TwPost,
	accountNumber: string,
	order: TwMultiLegOrderRequest
): Promise<TwOrderSubmitResponse> {
	return twPost<TwOrderSubmitResponse>(`/accounts/${encodeURIComponent(accountNumber)}/orders`, order);
}

const OCC_SYMBOL_RE = /^([A-Z]{1,6})(\d{6})([CP])(\d{8})$/;

export function parseOccSymbol(symbol: string): ParsedOccSymbol | null {
	const compact = symbol.replace(/\s+/g, '').toUpperCase();
	const match = OCC_SYMBOL_RE.exec(compact);
	if (!match) return null;
	const root = match[1];
	if (root !== 'SPX' && root !== 'SPXW') return null;
	const yymmdd = match[2];
	const expiration = `20${yymmdd.slice(0, 2)}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}`;
	const strike = Number.parseInt(match[4], 10) / 1000;
	if (!Number.isFinite(strike) || strike <= 0) return null;
	return { root, expiration, right: match[3] as 'C' | 'P', strike };
}

export function remainingCalendarDte(expirationDate: string, today = getTodayDateKey()): number | null {
	const start = Date.parse(`${today}T00:00:00Z`);
	const end = Date.parse(`${expirationDate}T00:00:00Z`);
	if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
	return Math.round((end - start) / 86_400_000);
}

// Fallback DTE shifted by the offset tastytrade applies to the same root (AM-settled SPX counts one day fewer).
export function brokerAlignedDte(
	expirationDate: string,
	root: string,
	expirations: readonly SpxExpiration[],
	today = getTodayDateKey()
): number | null {
	const calendarDte = remainingCalendarDte(expirationDate, today);
	if (calendarDte === null) return null;

	const counts = new Map<number, number>();
	for (const exp of expirations) {
		if (exp.root !== root) continue;
		const sample = remainingCalendarDte(exp.date, today);
		if (sample === null) continue;
		const offset = sample - exp.dte;
		counts.set(offset, (counts.get(offset) ?? 0) + 1);
	}

	let offset = root === 'SPX' ? 1 : 0;
	let best = 0;
	for (const [candidate, count] of counts) {
		if (count > best) {
			offset = candidate;
			best = count;
		}
	}
	return calendarDte - offset;
}

export function boxDte(
	expirationDate: string,
	root: string,
	expirations: readonly SpxExpiration[],
	today = getTodayDateKey()
): number | null {
	const match = expirations.find((entry) => entry.date === expirationDate && entry.root === root);
	return match ? match.dte : brokerAlignedDte(expirationDate, root, expirations, today);
}

function isBuyAction(action: string): boolean {
	return action.startsWith('Buy');
}

function isSellAction(action: string): boolean {
	return action.startsWith('Sell');
}

function detectBoxFromParsedLegs(
	legs: Array<{ symbol: string; action: string; quantity: number; parsed: ParsedOccSymbol }>
): DetectedBox | null {
	if (legs.length !== 4) return null;
	const root = legs[0].parsed.root;
	const expiration = legs[0].parsed.expiration;
	if (legs.some((leg) => leg.parsed.root !== root || leg.parsed.expiration !== expiration)) return null;

	const strikes = [...new Set(legs.map((leg) => leg.parsed.strike))].sort((a, b) => a - b);
	if (strikes.length !== 2) return null;
	const [lowerStrike, upperStrike] = strikes;
	const qty = Math.min(...legs.map((leg) => Math.abs(leg.quantity)));
	if (!(qty > 0) || legs.some((leg) => Math.abs(leg.quantity) !== qty)) return null;

	const find = (right: 'C' | 'P', strike: number) =>
		legs.find((leg) => leg.parsed.right === right && leg.parsed.strike === strike);
	const lowerCall = find('C', lowerStrike);
	const upperCall = find('C', upperStrike);
	const lowerPut = find('P', lowerStrike);
	const upperPut = find('P', upperStrike);
	if (!lowerCall || !upperCall || !lowerPut || !upperPut) return null;

	const opening = legs.every((leg) => leg.action.endsWith('Open'));
	const closing = legs.every((leg) => leg.action.endsWith('Close'));
	let direction: DetectedBox['direction'] | null = null;
	if (
		isBuyAction(lowerCall.action) &&
		isSellAction(upperCall.action) &&
		isBuyAction(upperPut.action) &&
		isSellAction(lowerPut.action)
	) {
		direction = opening ? 'lend' : closing ? 'close' : 'lend';
	} else if (
		isSellAction(lowerCall.action) &&
		isBuyAction(upperCall.action) &&
		isSellAction(upperPut.action) &&
		isBuyAction(lowerPut.action)
	) {
		direction = opening ? 'borrow' : closing ? 'close' : 'borrow';
	}
	if (!direction) return null;

	return {
		direction,
		root,
		expiration,
		lowerStrike,
		upperStrike,
		quantity: qty,
		symbols: {
			lowerCall: lowerCall.symbol,
			upperCall: upperCall.symbol,
			lowerPut: lowerPut.symbol,
			upperPut: upperPut.symbol
		}
	};
}

export function detectBoxOrder(order: LiveOrderItem): DetectedBox | null {
	const parsedLegs = [];
	for (const leg of order.legs) {
		const parsed = parseOccSymbol(leg.symbol);
		if (!parsed) return null;
		parsedLegs.push({ ...leg, parsed });
	}
	return detectBoxFromParsedLegs(parsedLegs);
}

export async function fetchSpxOptionPositions(
	twGet: TwGet,
	accounts: AccountExcessCash[]
): Promise<SpxOptionPosition[]> {
	const perAccount = await Promise.all(
		accounts.map(async (account) => {
			const payload = await twGet<unknown>(`/accounts/${encodeURIComponent(account.accountNumber)}/positions`);
			const items = requireItemsArray(payload, 'Positions');
			const positions: SpxOptionPosition[] = [];
			for (const itemUnknown of items) {
				const item = requireRecord(itemUnknown, 'Position');
				const symbol = typeof item.symbol === 'string' ? item.symbol : '';
				const parsed = parseOccSymbol(symbol);
				if (!parsed) continue;
				const qtyParsed = parseBrokerAmount(item.quantity);
				if (qtyParsed.kind !== 'value' || qtyParsed.value === 0) continue;
				const direction = typeof item['quantity-direction'] === 'string' ? item['quantity-direction'] : '';
				if (direction === 'Zero') continue;
				const sign = direction === 'Short' || qtyParsed.value < 0 ? -1 : 1;
				positions.push({
					accountNumber: account.accountNumber,
					accountName: account.accountName,
					symbol,
					quantity: sign * Math.abs(qtyParsed.value),
					averageOpenPrice: parsePositivePrice(item['average-open-price']),
					expiration: parsed.expiration,
					right: parsed.right,
					strike: parsed.strike,
					root: parsed.root
				});
			}
			return positions;
		})
	);
	return perAccount.flat();
}

export function matchOpenBoxes(positions: SpxOptionPosition[]): Array<DetectedBox & {
	accountNumber: string;
	accountName: string;
	openPrice: number | null;
}> {
	const groups = new Map<string, SpxOptionPosition[]>();
	for (const position of positions) {
		const key = `${position.accountNumber}|${position.root}|${position.expiration}`;
		const group = groups.get(key) ?? [];
		group.push(position);
		groups.set(key, group);
	}

	const boxes: Array<DetectedBox & { accountNumber: string; accountName: string; openPrice: number | null }> = [];
	for (const group of groups.values()) {
		const remaining = group.map((position) => ({ ...position }));
		const strikes = [...new Set(remaining.map((position) => position.strike))].sort((a, b) => a - b);
		for (let i = 0; i < strikes.length; i++) {
			for (let j = i + 1; j < strikes.length; j++) {
				const lowerStrike = strikes[i];
				const upperStrike = strikes[j];
				const find = (right: 'C' | 'P', strike: number) =>
					remaining.find((position) => position.right === right && position.strike === strike && position.quantity !== 0);
				const lowerCall = find('C', lowerStrike);
				const upperCall = find('C', upperStrike);
				const lowerPut = find('P', lowerStrike);
				const upperPut = find('P', upperStrike);
				if (!lowerCall || !upperCall || !lowerPut || !upperPut) continue;

				const longBox =
					lowerCall.quantity > 0 && upperCall.quantity < 0 && upperPut.quantity > 0 && lowerPut.quantity < 0;
				const shortBox =
					lowerCall.quantity < 0 && upperCall.quantity > 0 && upperPut.quantity < 0 && lowerPut.quantity > 0;
				if (!longBox && !shortBox) continue;

				const quantity = Math.min(
					Math.abs(lowerCall.quantity),
					Math.abs(upperCall.quantity),
					Math.abs(lowerPut.quantity),
					Math.abs(upperPut.quantity)
				);
				if (!(quantity > 0)) continue;

				const openPrice =
					lowerCall.averageOpenPrice !== null &&
					upperCall.averageOpenPrice !== null &&
					lowerPut.averageOpenPrice !== null &&
					upperPut.averageOpenPrice !== null
						? lowerCall.averageOpenPrice -
							upperCall.averageOpenPrice +
							(upperPut.averageOpenPrice - lowerPut.averageOpenPrice)
						: null;

				boxes.push({
					direction: longBox ? 'lend' : 'borrow',
					root: lowerCall.root,
					expiration: lowerCall.expiration,
					lowerStrike,
					upperStrike,
					quantity,
					accountNumber: lowerCall.accountNumber,
					accountName: lowerCall.accountName,
					openPrice: openPrice !== null && openPrice > 0 ? openPrice : null,
					symbols: {
						lowerCall: lowerCall.symbol,
						upperCall: upperCall.symbol,
						lowerPut: lowerPut.symbol,
						upperPut: upperPut.symbol
					}
				});

				lowerCall.quantity += longBox ? -quantity : quantity;
				upperCall.quantity += longBox ? quantity : -quantity;
				upperPut.quantity += longBox ? -quantity : quantity;
				lowerPut.quantity += longBox ? quantity : -quantity;
			}
		}
	}
	return boxes;
}

export function boxMarkPrice(box: DetectedBox, quotes: Map<string, OptionQuote>): number | null {
	return computeBoxPricing(
		{
			lower: { strike: box.lowerStrike, call: box.symbols.lowerCall, put: box.symbols.lowerPut },
			upper: { strike: box.upperStrike, call: box.symbols.upperCall, put: box.symbols.upperPut }
		},
		quotes,
		box.direction === 'borrow' ? 'borrow' : 'lend'
	).mid;
}

export function boxPositionPnl(
	direction: DetectedBox['direction'],
	openPrice: number | null,
	markPrice: number | null,
	quantity: number
): { pnl: number | null; yieldPct: number | null } {
	if (openPrice === null || markPrice === null || !(openPrice > 0) || !(quantity > 0)) {
		return { pnl: null, yieldPct: null };
	}
	const multiplier = BOX_CONTRACT_MULTIPLIER * quantity;
	if (direction === 'lend') {
		return { pnl: (markPrice - openPrice) * multiplier, yieldPct: markPrice / openPrice - 1 };
	}
	if (direction === 'borrow') {
		return { pnl: (openPrice - markPrice) * multiplier, yieldPct: (openPrice - markPrice) / openPrice };
	}
	return { pnl: null, yieldPct: null };
}
