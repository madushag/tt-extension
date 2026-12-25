import {
	BOX_CONTRACT_MULTIPLIER,
	BOX_NOTIONAL_TOLERANCE_PCT,
	BOX_PRICE_TICK,
	BOX_ROUND_STRIKE_STEPS,
	BOX_STRIKE_RANGE_PCT,
	BOX_UNDERLYING,
	BOX_WIDTH_CANDIDATES
} from './constants.js';
import { assertValidDryRun, type TwGet, type TwPost } from './tw-api.js';
import type {
	BoxDirection,
	BoxLegs,
	BoxPricing,
	BoxStrikeSelection,
	OptionQuote,
	OrderTag,
	SpxExpiration,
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
		quotes.set(item.symbol, { bid, ask, mid });
	}
	return quotes;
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
	const c1 = quotes.get(legs.lower.call);
	const c2 = quotes.get(legs.upper.call);
	const p1 = quotes.get(legs.lower.put);
	const p2 = quotes.get(legs.upper.put);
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
