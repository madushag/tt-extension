import { BOX_CONTRACT_MULTIPLIER } from './constants.js';
import { effectiveAnnualRate, impliedAnnualRate, isRoundStrike, parseOccSymbol } from './box-api.js';
import { buyingPowerEffect, type EffectTag } from './order-ticket.js';
import { treasuryYieldForDte, type TreasuryCurve } from './treasury.js';
import { parseBrokerAmount } from './tw-validate.js';
import { formatCurrency, formatPercent } from './ui.js';
import type {
	BoxDirection,
	BoxLegs,
	BoxPricing,
	SpxExpiration,
	TwMultiLegOrderRequest,
	TwOrderDryRunResponse
} from '../types/tw.js';

export interface BoxReviewRow {
	label: string;
	value: string;
	suffix?: string;
	suffixClass?: string;
}

export interface BoxSummaryInput {
	expiration: SpxExpiration;
	legs: BoxLegs;
	quantity: number;
	direction: BoxDirection;
	pricing: BoxPricing;
	price: number;
	spot: number | null;
	treasuryCurve: TreasuryCurve | null;
}

export interface BoxPreviewInput {
	order: TwMultiLegOrderRequest;
	price: number;
	width: number;
	quantity: number;
	dte: number;
	direction: BoxDirection;
	result: TwOrderDryRunResponse;
}

const expirationDateFormatter = new Intl.DateTimeFormat('en-US', {
	month: 'short',
	day: 'numeric',
	year: 'numeric',
	timeZone: 'UTC'
});

export function formatExpirationDate(date: string): string {
	const time = Date.parse(`${date}T00:00:00Z`);
	return Number.isFinite(time) ? expirationDateFormatter.format(time) : date;
}

export function formatLegSymbol(symbol: string): string {
	const parsed = parseOccSymbol(symbol);
	if (!parsed) return symbol;
	return `${parsed.strike} ${parsed.right === 'C' ? 'Call' : 'Put'}`;
}

function taggedRow(label: string, value: string, tag: EffectTag): BoxReviewRow {
	return { label, value, suffix: tag, suffixClass: tag === 'cr' ? 'order-credit-tag' : 'order-debit-tag' };
}

function rateLabel(direction: BoxDirection): string {
	return direction === 'borrow' ? 'borrow rate' : 'lend yield';
}

export function boxSummaryRows(input: BoxSummaryInput): BoxReviewRow[] {
	const { expiration: exp, legs, quantity, direction, pricing, price, spot, treasuryCurve } = input;
	const width = legs.upper.strike - legs.lower.strike;
	const faceValue = width * BOX_CONTRACT_MULTIPLIER * quantity;
	const priceText = (value: number | null): string =>
		value === null
			? 'Unavailable'
			: `${value.toFixed(2)} · ${formatPercent(impliedAnnualRate(value, width, exp.dte))} ${rateLabel(direction)}`;
	const treasuryYield = treasuryCurve === null ? null : treasuryYieldForDte(treasuryCurve, exp.dte);

	const rows: BoxReviewRow[] = [
		{ label: 'Strikes', value: `${legs.lower.strike} / ${legs.upper.strike} (width ${width})` },
		taggedRow('Face Value at Expiry', formatCurrency(faceValue), direction === 'borrow' ? 'db' : 'cr'),
		{ label: 'Contracts', value: `${quantity * 4} (${quantity} × 4 legs)` },
		{ label: 'Expiration', value: formatExpirationDate(exp.date) },
		{ label: 'Days to Expiry', value: `${exp.dte} (${exp.root} ${exp.settlementType})` },
		{ label: 'Mid', value: priceText(pricing.mid) },
		{ label: 'Natural', value: priceText(pricing.natural) },
		{ label: 'Treasury Yield', value: treasuryYield === null ? 'Unavailable' : formatPercent(treasuryYield) }
	];

	if (price > 0) {
		const isBorrow = direction === 'borrow';
		rows.push(
			taggedRow(
				isBorrow ? 'Cash Received Now' : 'Cash Paid Now',
				formatCurrency(price * BOX_CONTRACT_MULTIPLIER * quantity),
				isBorrow ? 'cr' : 'db'
			)
		);
	}

	if (!isRoundStrike(legs.lower.strike) || !isRoundStrike(legs.upper.strike)) {
		rows.push({ label: 'Tip', value: 'Round (★) strikes usually quote tighter' });
	}
	if (spot === null || !(legs.lower.strike < spot && spot < legs.upper.strike)) {
		rows.push({ label: 'Tip', value: 'Strikes should bracket SPX spot' });
	}
	return rows;
}

export function boxPreviewRows(input: BoxPreviewInput): BoxReviewRow[] {
	const { order, price, width, quantity, dte, direction, result } = input;
	const isBorrow = direction === 'borrow';
	const parsedFees = parseBrokerAmount(result.data?.['fee-calculation']?.['total-fees']);
	const fees = parsedFees.kind === 'value' ? Math.abs(parsedFees.value) : null;
	const grossInterest = (width - price) * BOX_CONTRACT_MULTIPLIER * quantity;
	const interest = fees === null ? null : isBorrow ? grossInterest + fees : grossInterest - fees;
	const effectiveRate = fees === null ? null : effectiveAnnualRate(price, fees, width, quantity, dte, direction);

	const rows: BoxReviewRow[] = order.legs.map((leg) => ({
		label: leg.action,
		value: `${leg.quantity} × ${formatLegSymbol(leg.symbol)}`
	}));

	const interestLabel = isBorrow ? 'Interest Paid incl. Fees' : 'Interest Earned incl. Fees';
	const interestIsCredit = interest !== null && (isBorrow ? interest < 0 : interest >= 0);

	rows.push(
		taggedRow(
			'Limit',
			`${price.toFixed(2)} · ${formatPercent(impliedAnnualRate(price, width, dte))} ${rateLabel(direction)}`,
			order['price-effect'] === 'Credit' ? 'cr' : 'db'
		),
		{ label: 'Time in Force', value: order['time-in-force'] },
		fees === null ? { label: 'Est. Fees', value: 'Unavailable' } : taggedRow('Est. Fees', formatCurrency(fees), 'db'),
		interest === null
			? { label: interestLabel, value: 'Unavailable' }
			: taggedRow(interestLabel, formatCurrency(Math.abs(interest)), interestIsCredit ? 'cr' : 'db'),
		{
			label: isBorrow ? 'Borrow Rate incl. Fees' : 'Lend Yield incl. Fees',
			value: fees === null ? 'Unavailable' : formatPercent(effectiveRate)
		}
	);

	const bp = buyingPowerEffect(result);
	if (bp) {
		rows.push({
			label: 'Estimated BP Effect',
			value: bp.label,
			suffix: bp.direction === 'none' ? undefined : formatCurrency(bp.amount),
			suffixClass:
				bp.direction === 'increase'
					? 'order-credit-tag'
					: bp.direction === 'decrease'
						? 'order-bp-amount'
						: 'order-neutral-amount'
		});
	}
	return rows;
}
