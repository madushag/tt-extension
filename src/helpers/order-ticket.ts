import { quoteMidPrice, roundPriceToCent } from './tw-api.js';
import { parseBrokerAmount } from './tw-validate.js';
import type { TickerQuote, TwOrderAction, TwOrderDryRunResponse } from '../types/tw.js';

export type EffectTag = 'db' | 'cr';

export interface OrderTicketQuote {
	label: string;
	value: number | null;
	isMid: boolean;
}

export function orderEffectTag(action: TwOrderAction): EffectTag {
	return action === 'Buy to Open' ? 'db' : 'cr';
}

export function orderTicketQuotes(action: TwOrderAction, quote: TickerQuote): OrderTicketQuote[] {
	const isBuy = action === 'Buy to Open';
	return [
		{ label: isBuy ? 'BID (OPP)' : 'BID (NAT)', value: quote.bid, isMid: false },
		{ label: 'MID', value: quoteMidPrice(quote, action), isMid: true },
		{ label: isBuy ? 'ASK (NAT)' : 'ASK (OPP)', value: quote.ask, isMid: false }
	];
}

export function defaultOrderLimitPrice(action: TwOrderAction, quote: TickerQuote): number {
	return quoteMidPrice(quote, action) ?? roundPriceToCent(quote.price);
}

export interface OrderEstimate {
	tradeAmount: number;
	fees: number | null;
	total: number;
	totalTag: EffectTag;
}

export function estimateOrderTotals(
	action: TwOrderAction,
	quantity: number,
	unitPrice: number,
	rawFees: unknown
): OrderEstimate {
	const tradeAmount = roundPriceToCent(quantity * unitPrice);
	const parsedFees = parseBrokerAmount(rawFees);
	const fees = parsedFees.kind === 'value' ? Math.abs(parsedFees.value) : null;
	const feeAmount = fees ?? 0;
	if (action === 'Buy to Open') {
		return { tradeAmount, fees, total: roundPriceToCent(tradeAmount + feeAmount), totalTag: 'db' };
	}
	const net = roundPriceToCent(tradeAmount - feeAmount);
	return { tradeAmount, fees, total: Math.abs(net), totalTag: net < 0 ? 'db' : 'cr' };
}

export interface BuyingPowerEffect {
	label: 'Reduced by' | 'Increased by' | 'Change of' | 'No change';
	amount: number;
	direction: 'decrease' | 'increase' | 'unknown' | 'none';
}

export function buyingPowerEffect(result: TwOrderDryRunResponse): BuyingPowerEffect | null {
	const effect = result.data?.['buying-power-effect'];
	const parsed = parseBrokerAmount(effect?.['change-in-buying-power']);
	if (parsed.kind !== 'value') return null;
	const amount = Math.abs(parsed.value);
	if (amount === 0) return { label: 'No change', amount, direction: 'none' };
	const rawSide = effect?.['change-in-buying-power-effect'];
	const side = typeof rawSide === 'string' ? rawSide.toLowerCase() : '';
	if (side === 'debit') return { label: 'Reduced by', amount, direction: 'decrease' };
	if (side === 'credit') return { label: 'Increased by', amount, direction: 'increase' };
	return { label: 'Change of', amount, direction: 'unknown' };
}
