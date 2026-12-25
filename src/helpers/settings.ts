import {
	AUTO_INVEST_CUSHION,
	AUTO_INVEST_SETTINGS_STORAGE_KEY,
	DEFAULT_MAX_ORDER_NOTIONAL,
	DEFAULT_MAX_ORDER_QUANTITY,
	MIN_CHECK_INTERVAL_SECONDS
} from './constants.js';
import type { AutoInvestSettings, CheckFrequencyPreset, CheckFrequencyUnit } from '../types/tw.js';

export const DEFAULT_AUTO_INVEST_SETTINGS: AutoInvestSettings = {
	frequencyPreset: 'daily',
	customValue: 30,
	customUnit: 'minutes',
	cashCushion: AUTO_INVEST_CUSHION,
	maxOrderQuantity: DEFAULT_MAX_ORDER_QUANTITY,
	maxOrderNotional: DEFAULT_MAX_ORDER_NOTIONAL
};

const VALID_PRESETS: readonly CheckFrequencyPreset[] = ['daily', 'weekly', 'custom'];
const VALID_UNITS: readonly CheckFrequencyUnit[] = ['seconds', 'minutes', 'days'];

const UNIT_MS: Record<CheckFrequencyUnit, number> = {
	seconds: 1000,
	minutes: 60 * 1000,
	days: 24 * 60 * 60 * 1000
};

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

	return { frequencyPreset, customValue, customUnit, cashCushion, maxOrderQuantity, maxOrderNotional };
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
