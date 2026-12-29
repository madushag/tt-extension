import { MSG_DIAG_LOG } from './constants.js';

export type DiagArea = 'check' | 'order' | 'watch' | 'replace';

let diagTabId: number | null = null;
const enabled = (() => {
	try {
		const manifest = chrome.runtime.getManifest?.();
		return Boolean(manifest) && !('update_url' in manifest);
	} catch {
		return false;
	}
})();

export function setDiagTab(tabId: number): void {
	diagTabId = tabId;
}

export function diagAccount(accountNumber: string): string {
	return `…${accountNumber.slice(-4)}`;
}

export function diagError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export function diag(area: DiagArea, message: string, details?: Record<string, unknown>): void {
	if (!enabled) return;
	const prefix = `[CM-DIAG][${area}]`;
	let text = '';
	if (details) {
		try {
			text = JSON.stringify(details);
		} catch {
			text = String(details);
		}
	}
	console.log(prefix, message, text);
	if (diagTabId !== null) {
		chrome.tabs.sendMessage(diagTabId, { type: MSG_DIAG_LOG, prefix, message, details: text }).catch(() => undefined);
	}
}
