import type {
	TwOrderDryRunResponse,
	TwOrderRequest,
	TwMultiLegOrderRequest,
	TwOrderSubmitResponse
} from '../types/tw.js';

export class TwSchemaError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'TwSchemaError';
	}
}

const ACCOUNT_NUMBER_RE = /^[A-Za-z0-9-]+$/;
const ORDER_ID_RE = /^[A-Za-z0-9._-]+$/;

export const PENDING_ORDER_STATUSES = new Set([
	'Received',
	'Routed',
	'In Flight',
	'Live',
	'Contingent',
	'Cancel Requested',
	'Replace Requested'
]);

export const TERMINAL_ORDER_STATUSES = new Set(['Filled', 'Cancelled', 'Expired', 'Rejected', 'Removed', 'Partially Removed']);

export const ACCEPTED_SUBMIT_STATUSES = new Set([
	'Received',
	'Routed',
	'In Flight',
	'Live',
	'Filled',
	'Contingent'
]);

export const KNOWN_ORDER_STATUSES = new Set([...PENDING_ORDER_STATUSES, ...TERMINAL_ORDER_STATUSES]);

export const POSITION_DIRECTIONS = new Set(['Long', 'Short', 'Zero']);

/** Broker-documented optional balance fields. Missing is allowed; present-but-invalid is not treated as zero. */
export const OPTIONAL_BALANCE_NUMERIC_FIELDS = [
	'long-equity-value',
	'short-equity-value',
	'long-derivative-value',
	'short-derivative-value',
	'long-futures-value',
	'short-futures-value',
	'margin-equity',
	'equity-buying-power',
	'derivative-buying-power',
	'day-trading-buying-power',
	'futures-margin-requirement',
	'available-trading-funds',
	'maintenance-requirement',
	'net-liquidating-value',
	'cash-available-to-withdraw',
	'pending-cash',
	'long-cryptocurrency-value',
	'short-cryptocurrency-value',
	'reg-t-margin-requirement',
	'futures-intraday-margin-requirement',
	'maintenance-excess',
	'cash-settle-balance',
	'margin-settle-balance',
	'total-settle-balance'
] as const;

export function isRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function requireRecord(value: unknown, label: string): Record<string, unknown> {
	if (!isRecord(value)) throw new TwSchemaError(`${label} is missing or malformed`);
	return value;
}

export function requireItemsArray(payload: unknown, label: string): unknown[] {
	const root = requireRecord(payload, label);
	const data = requireRecord(root.data, `${label} data`);
	if (!Array.isArray(data.items)) {
		throw new TwSchemaError(`${label} items array is missing`);
	}
	return data.items;
}

export function requireDataObject(payload: unknown, label: string): Record<string, unknown> {
	const root = requireRecord(payload, label);
	return requireRecord(root.data, `${label} data`);
}

export type ParsedAmount =
	| { kind: 'missing' }
	| { kind: 'invalid' }
	| { kind: 'value'; value: number };

export function parseBrokerAmount(value: unknown): ParsedAmount {
	if (value === undefined || value === null || value === '') return { kind: 'missing' };
	if (typeof value === 'number') {
		return Number.isFinite(value) ? { kind: 'value', value } : { kind: 'invalid' };
	}
	if (typeof value !== 'string') return { kind: 'invalid' };
	const trimmed = value.trim();
	if (!trimmed) return { kind: 'missing' };
	if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) return { kind: 'invalid' };
	const parsed = Number.parseFloat(trimmed);
	return Number.isFinite(parsed) ? { kind: 'value', value: parsed } : { kind: 'invalid' };
}

export function requireFiniteAmount(value: unknown, label: string): number {
	const parsed = parseBrokerAmount(value);
	if (parsed.kind !== 'value') throw new TwSchemaError(`${label} is missing or invalid`);
	return parsed.value;
}

export function optionalFiniteAmount(value: unknown, label: string): number | null {
	const parsed = parseBrokerAmount(value);
	if (parsed.kind === 'missing') return null;
	if (parsed.kind === 'invalid') throw new TwSchemaError(`${label} is invalid`);
	return parsed.value;
}

export function parsePositivePrice(value: unknown): number | null {
	const parsed = parseBrokerAmount(value);
	return parsed.kind === 'value' && parsed.value > 0 ? parsed.value : null;
}

export function requireAccountNumber(value: unknown, label = 'account number'): string {
	if (typeof value !== 'string' || !ACCOUNT_NUMBER_RE.test(value)) {
		throw new TwSchemaError(`${label} is missing or invalid`);
	}
	return value;
}

export function requireOrderId(value: unknown): string {
	if (typeof value === 'number' && Number.isFinite(value)) return String(value);
	if (typeof value === 'string' && ORDER_ID_RE.test(value)) return value;
	throw new TwSchemaError('Broker order ID is missing or invalid');
}

export function requireNonEmptyString(value: unknown, label: string): string {
	if (typeof value !== 'string' || !value.trim()) throw new TwSchemaError(`${label} is missing or invalid`);
	return value;
}

export function parseIsoTimestamp(value: unknown): number | null {
	if (typeof value !== 'string' || !value.trim()) return null;
	const ms = Date.parse(value);
	return Number.isFinite(ms) ? ms : null;
}

export interface ValidatedDryRun {
	buyingPowerChange: number;
	totalFees: number;
	warnings: Array<{ code?: string; message?: string }>;
	orderId: string | null;
	accountNumber: string | null;
}

export function validateDryRunResponse(
	payload: unknown,
	expected?: {
		accountNumber?: string;
		symbol?: string;
		quantity?: number;
		action?: string;
	}
): ValidatedDryRun {
	const data = requireDataObject(payload, 'Dry-run');
	if (Array.isArray(data.errors) && data.errors.length > 0) {
		throw new TwSchemaError('Dry-run returned errors');
	}

	const bp = requireRecord(data['buying-power-effect'], 'Dry-run buying-power-effect');
	const buyingPowerChange = requireFiniteAmount(bp['change-in-buying-power'], 'Dry-run change-in-buying-power');

	const feesObj = requireRecord(data['fee-calculation'], 'Dry-run fee-calculation');
	const totalFees = requireFiniteAmount(feesObj['total-fees'], 'Dry-run total-fees');

	if (!Array.isArray(data.warnings)) throw new TwSchemaError('Dry-run warnings array is missing');
	const warnings = data.warnings.map((entry, idx) => {
		const warning = requireRecord(entry, `Dry-run warning ${idx}`);
		return {
			code: typeof warning.code === 'string' ? warning.code : undefined,
			message: typeof warning.message === 'string' ? warning.message : undefined
		};
	});

	let orderId: string | null = null;
	let accountNumber: string | null = null;
	if (data.order !== undefined) {
		const order = requireRecord(data.order, 'Dry-run order');
		if (order.id !== undefined) orderId = requireOrderId(order.id);
		if (order['account-number'] !== undefined) {
			accountNumber = requireAccountNumber(order['account-number'], 'Dry-run account');
		}
		if (expected?.accountNumber && accountNumber && accountNumber !== expected.accountNumber) {
			throw new TwSchemaError('Dry-run account does not match the requested account');
		}
		if (expected?.symbol || expected?.quantity !== undefined || expected?.action) {
			if (!Array.isArray(order.legs) || order.legs.length === 0) {
				throw new TwSchemaError('Dry-run order legs are missing');
			}
			const first = requireRecord(order.legs[0], 'Dry-run order leg');
			if (expected.symbol && first.symbol !== expected.symbol) {
				throw new TwSchemaError('Dry-run symbol does not match the requested order');
			}
			if (expected.action && first.action !== expected.action) {
				throw new TwSchemaError('Dry-run action does not match the requested order');
			}
			if (expected.quantity !== undefined) {
				const qty = requireFiniteAmount(first.quantity, 'Dry-run quantity');
				if (qty !== expected.quantity) throw new TwSchemaError('Dry-run quantity does not match the requested order');
			}
		}
	}

	return { buyingPowerChange, totalFees, warnings, orderId, accountNumber };
}

export interface ConfirmedSubmit {
	orderId: string;
	status: string;
}

export function parseConfirmedSubmit(payload: unknown): ConfirmedSubmit | null {
	try {
		const data = requireDataObject(payload, 'Submit');
		const order = requireRecord(data.order, 'Submit order');
		const orderId = requireOrderId(order.id);
		const status = requireNonEmptyString(order.status, 'Submit status');
		if (!ACCEPTED_SUBMIT_STATUSES.has(status)) return null;
		return { orderId, status };
	} catch {
		return null;
	}
}

export function asDryRunResponse(payload: unknown): TwOrderDryRunResponse {
	return payload as TwOrderDryRunResponse;
}

export function asSubmitResponse(payload: unknown): TwOrderSubmitResponse {
	return payload as TwOrderSubmitResponse;
}

export function validateEquityOrderBody(body: unknown): asserts body is TwOrderRequest {
	const order = requireRecord(body, 'Order body');
	requireNonEmptyString(order['order-type'], 'order-type');
	requireNonEmptyString(order['time-in-force'], 'time-in-force');
	requireNonEmptyString(order['price-effect'], 'price-effect');
	if (!Array.isArray(order.legs) || order.legs.length === 0) throw new TwSchemaError('Order legs are missing');
	for (const [idx, raw] of order.legs.entries()) {
		const leg = requireRecord(raw, `Order leg ${idx}`);
		requireNonEmptyString(leg['instrument-type'], 'instrument-type');
		requireNonEmptyString(leg.symbol, 'symbol');
		requireNonEmptyString(leg.action, 'action');
		const qty = requireFiniteAmount(leg.quantity, 'quantity');
		if (!(qty > 0)) throw new TwSchemaError('quantity must be positive');
	}
	if (order['order-type'] === 'Limit') {
		requireFiniteAmount(order.price, 'price');
	}
}

export function validateMultiLegOrderBody(body: unknown): asserts body is TwMultiLegOrderRequest {
	validateEquityOrderBody(body);
}
