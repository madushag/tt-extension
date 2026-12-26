import { SUPPORT_NUDGE_ACTION_THRESHOLD, SUPPORT_NUDGE_STORAGE_KEY } from './constants.js';

interface SupportNudgeState {
	count: number;
	dismissed: boolean;
}

const DEFAULT_STATE: SupportNudgeState = {
	count: 0,
	dismissed: false
};

let writeChain: Promise<void> = Promise.resolve();

function normalizeState(raw: unknown): SupportNudgeState {
	const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
	const parsedCount = typeof obj.count === 'number' ? obj.count : Number(obj.count);
	return {
		count: Number.isInteger(parsedCount) && parsedCount > 0 ? Math.min(parsedCount, 9999) : 0,
		dismissed: obj.dismissed === true
	};
}

async function readState(): Promise<SupportNudgeState> {
	const result = await chrome.storage.local.get(SUPPORT_NUDGE_STORAGE_KEY);
	if (!(SUPPORT_NUDGE_STORAGE_KEY in result)) return { ...DEFAULT_STATE };
	return normalizeState(result[SUPPORT_NUDGE_STORAGE_KEY]);
}

async function writeState(state: SupportNudgeState): Promise<void> {
	await chrome.storage.local.set({ [SUPPORT_NUDGE_STORAGE_KEY]: state });
}

function enqueueWrite(task: () => Promise<void>): void {
	writeChain = writeChain.then(task).catch(() => undefined);
}

function getNudgeEls(): {
	wrap: HTMLElement;
	link: HTMLAnchorElement;
	mark: SVGElement;
	dismiss: HTMLButtonElement;
} | null {
	const wrap = document.getElementById('coffee-nudge');
	const link = document.getElementById('coffee-link');
	const mark = document.getElementById('coffee-mark');
	const dismiss = document.getElementById('coffee-nudge-dismiss');
	if (
		!(wrap instanceof HTMLElement) ||
		!(link instanceof HTMLAnchorElement) ||
		!(mark instanceof SVGElement) ||
		!(dismiss instanceof HTMLButtonElement)
	) {
		return null;
	}
	return { wrap, link, mark, dismiss };
}

function isPanelIdle(): boolean {
	if (document.querySelector('dialog[open]')) return false;
	if (document.querySelector('.order-panel')) return false;
	const boxPreview = document.getElementById('box-preview');
	if (boxPreview?.textContent?.startsWith('Re-checking and submitting box order')) return false;
	return true;
}

function getSettingsNoteEls(): {
	note: HTMLElement;
	link: HTMLAnchorElement;
	dismiss: HTMLButtonElement;
} | null {
	const note = document.getElementById('settings-support-note');
	const link = document.getElementById('settings-coffee-link');
	const dismiss = document.getElementById('settings-support-dismiss');
	if (
		!(note instanceof HTMLElement) ||
		!(link instanceof HTMLAnchorElement) ||
		!(dismiss instanceof HTMLButtonElement)
	) {
		return null;
	}
	return { note, link, dismiss };
}

function hideSupportNudge(): void {
	const els = getNudgeEls();
	if (els) {
		els.wrap.classList.remove('footer-coffee-nudge');
		els.mark.classList.add('hidden');
		els.dismiss.classList.add('hidden');
	}
	getSettingsNoteEls()?.note.classList.add('hidden');
}

function showSupportNudge(): void {
	const els = getNudgeEls();
	if (els) {
		els.wrap.classList.add('footer-coffee-nudge');
		els.mark.classList.remove('hidden');
		els.dismiss.classList.remove('hidden');
	}
	getSettingsNoteEls()?.note.classList.remove('hidden');
}

export function recordSupportAction(): void {
	enqueueWrite(async () => {
		const state = await readState();
		if (state.dismissed) return;
		state.count = Math.min(state.count + 1, 9999);
		await writeState(state);
	});
}

export async function dismissSupportNudge(): Promise<void> {
	const state = await readState();
	state.dismissed = true;
	await writeState(state);
	hideSupportNudge();
}

export async function maybeShowSupportNudge(): Promise<void> {
	const state = await readState();
	if (state.dismissed || state.count < SUPPORT_NUDGE_ACTION_THRESHOLD) {
		hideSupportNudge();
		return;
	}
	if (!isPanelIdle()) return;
	showSupportNudge();
}

export function initSupportNudge(): void {
	const els = getNudgeEls();
	if (!els) return;

	els.dismiss.addEventListener('click', () => {
		void dismissSupportNudge().then(() => {
			els.link.focus();
		});
	});
	els.link.addEventListener('click', () => {
		void dismissSupportNudge();
	});

	const settingsEls = getSettingsNoteEls();
	settingsEls?.dismiss.addEventListener('click', () => {
		void dismissSupportNudge().then(() => {
			document.getElementById('settings-save')?.focus();
		});
	});
	settingsEls?.link.addEventListener('click', () => {
		void dismissSupportNudge();
	});

	void maybeShowSupportNudge();

	chrome.storage.onChanged.addListener((changes, area) => {
		if (area !== 'local' || !changes[SUPPORT_NUDGE_STORAGE_KEY]) return;
		const next = normalizeState(changes[SUPPORT_NUDGE_STORAGE_KEY].newValue);
		if (next.dismissed || next.count < SUPPORT_NUDGE_ACTION_THRESHOLD) hideSupportNudge();
	});
}
