import {
	AUTO_INVEST_CUSHION,
	AUTO_INVEST_SETTINGS_STORAGE_KEY,
	AUTO_INVEST_TICKER,
	CASH_TICKER_PATTERN,
	DEFAULT_CASH_TICKERS,
	DEFAULT_MAX_ORDER_NOTIONAL,
	DEFAULT_MAX_ORDER_QUANTITY,
	MAX_CASH_TICKERS,
	MIN_CHECK_INTERVAL_SECONDS
} from './constants.js';
import type { AutoInvestSettings, CheckFrequencyPreset, CheckFrequencyUnit } from '../types/tw.js';

export const DEFAULT_AUTO_INVEST_SETTINGS: AutoInvestSettings = {
	frequencyPreset: 'daily',
	customValue: 30,
	customUnit: 'minutes',
	cashCushion: AUTO_INVEST_CUSHION,
	maxOrderQuantity: DEFAULT_MAX_ORDER_QUANTITY,
	maxOrderNotional: DEFAULT_MAX_ORDER_NOTIONAL,
	cashTickers: [...DEFAULT_CASH_TICKERS]
};

const VALID_PRESETS: readonly CheckFrequencyPreset[] = ['daily', 'weekly', 'custom'];
const VALID_UNITS: readonly CheckFrequencyUnit[] = ['seconds', 'minutes', 'days'];

const UNIT_MS: Record<CheckFrequencyUnit, number> = {
	seconds: 1000,
	minutes: 60 * 1000,
	days: 24 * 60 * 60 * 1000
};

export function normalizeCashTickers(raw: unknown): string[] {
	const values = Array.isArray(raw)
		? raw
		: typeof raw === 'string'
			? raw.split(/[,\s]+/)
			: [];
	const tickers: string[] = [];
	for (const value of values) {
		if (typeof value !== 'string') continue;
		const ticker = value.trim().toUpperCase();
		if (!CASH_TICKER_PATTERN.test(ticker) || tickers.includes(ticker)) continue;
		tickers.push(ticker);
		if (tickers.length >= MAX_CASH_TICKERS) break;
	}
	return tickers.length > 0 ? tickers : [...DEFAULT_CASH_TICKERS];
}

export function parseCashTickersInput(raw: string): string[] | null {
	const parts = raw
		.split(/[,\s]+/)
		.map((value) => value.trim().toUpperCase())
		.filter(Boolean);
	if (parts.length === 0 || parts.length > MAX_CASH_TICKERS) return null;
	const tickers: string[] = [];
	for (const ticker of parts) {
		if (!CASH_TICKER_PATTERN.test(ticker) || tickers.includes(ticker)) return null;
		tickers.push(ticker);
	}
	return tickers;
}

export function formatCashTickers(tickers: readonly string[]): string {
	return tickers.join(', ');
}

export function resolveCashTicker(saved: string | null | undefined, cashTickers: readonly string[]): string {
	if (saved && cashTickers.includes(saved)) return saved;
	if (cashTickers.includes(AUTO_INVEST_TICKER)) return AUTO_INVEST_TICKER;
	return cashTickers[0] ?? AUTO_INVEST_TICKER;
}

export function normalizeAutoInvestSettings(raw: unknown): AutoInvestSettings {
	const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};

	const frequencyPreset: CheckFrequencyPreset =
		typeof obj.frequencyPreset === 'string' && (VALID_PRESETS as readonly string[]).includes(obj.frequencyPreset)
			? (obj.frequencyPreset as CheckFrequencyPreset)
			: DEFAULT_AUTO_INVEST_SETTINGS.frequencyPreset;

	const customUnit: CheckFrequencyUnit =
		typeof obj.customUnit === 'string' && (VALID_UNITS as readonly string[]).includes(obj.customUnit)
			? (obj.customUnit as CheckFrequencyUnit)
			: DEFAULT_AUTO_INVEST_SETTINGS.customUnit;

	const parsedCustomValue = typeof obj.customValue === 'number' ? obj.customValue : Number(obj.customValue);
	const customValue =
		Number.isFinite(parsedCustomValue) && parsedCustomValue >= 1
			? Math.floor(parsedCustomValue)
			: DEFAULT_AUTO_INVEST_SETTINGS.customValue;

	const parsedCushion = typeof obj.cashCushion === 'number' ? obj.cashCushion : Number(obj.cashCushion);
	const cashCushion =
		Number.isFinite(parsedCushion) && parsedCushion >= 0
			? Math.round(parsedCushion * 100) / 100
			: DEFAULT_AUTO_INVEST_SETTINGS.cashCushion;

	const parsedMaxQty = typeof obj.maxOrderQuantity === 'number' ? obj.maxOrderQuantity : Number(obj.maxOrderQuantity);
	const maxOrderQuantity =
		Number.isInteger(parsedMaxQty) && parsedMaxQty >= 1
			? parsedMaxQty
			: DEFAULT_AUTO_INVEST_SETTINGS.maxOrderQuantity;

	const parsedMaxNotional =
		typeof obj.maxOrderNotional === 'number' ? obj.maxOrderNotional : Number(obj.maxOrderNotional);
	const maxOrderNotional =
		Number.isFinite(parsedMaxNotional) && parsedMaxNotional > 0
			? Math.round(parsedMaxNotional * 100) / 100
			: DEFAULT_AUTO_INVEST_SETTINGS.maxOrderNotional;

	return {
		frequencyPreset,
		customValue,
		customUnit,
		cashCushion,
		maxOrderQuantity,
		maxOrderNotional,
		cashTickers: normalizeCashTickers(obj.cashTickers)
	};
}

export function getCheckIntervalMs(settings: AutoInvestSettings): number {
	if (settings.frequencyPreset === 'daily') return UNIT_MS.days;
	if (settings.frequencyPreset === 'weekly') return 7 * UNIT_MS.days;
	const rawMs = settings.customValue * UNIT_MS[settings.customUnit];
	return Math.max(MIN_CHECK_INTERVAL_SECONDS * 1000, rawMs);
}

export async function getAutoInvestSettings(): Promise<AutoInvestSettings> {
	const result = await chrome.storage.sync.get(AUTO_INVEST_SETTINGS_STORAGE_KEY);
	return normalizeAutoInvestSettings(result[AUTO_INVEST_SETTINGS_STORAGE_KEY]);
}

export async function saveAutoInvestSettings(settings: AutoInvestSettings): Promise<AutoInvestSettings> {
	const normalized = normalizeAutoInvestSettings(settings);
	await chrome.storage.sync.set({ [AUTO_INVEST_SETTINGS_STORAGE_KEY]: normalized });
	return normalized;
}
