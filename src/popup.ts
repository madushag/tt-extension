import { ACCOUNT_ORDER_STORAGE_KEY, TARGET_TICKERS, TW_SITE_URL_PATTERNS } from './helpers/constants.js';
import {
	createTabTwGet,
	fetchAllAccountExcessCash,
	fetchTickerPrices,
	TwAuthError
} from './helpers/tw-api.js';
import type { AccountExcessCash, TickerPrices } from './types/tw.js';

const currencyFormatter = new Intl.NumberFormat('en-US', {
	style: 'currency',
	currency: 'USD',
	minimumFractionDigits: 2,
	maximumFractionDigits: 2
});

function formatCurrency(value: number): string {
	return currencyFormatter.format(value);
}

function createMetricRow(label: string, value: number, isHighlight = false, isWarning = false): HTMLDivElement {
	const row = document.createElement('div');
	row.className = 'metric-row';
	if (isHighlight) {
		row.classList.add('metric-row-highlight');
		if (isWarning) {
			row.classList.add('metric-warning');
		}
	}

	const labelEl = document.createElement('span');
	labelEl.textContent = label;

	const valueEl = document.createElement('span');
	valueEl.className = 'metric-value';
	valueEl.textContent = formatCurrency(value);

	row.appendChild(labelEl);
	row.appendChild(valueEl);
	return row;
}

function getSavedAccountOrder(): string[] {
	try {
		const raw = localStorage.getItem(ACCOUNT_ORDER_STORAGE_KEY);
		if (!raw) return [];
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
	} catch {
		return [];
	}
}

function saveAccountOrder(listEl: HTMLElement): void {
	const order = Array.from(listEl.querySelectorAll<HTMLElement>('.account-card'))
		.map((card) => card.dataset.accountNumber)
		.filter((id): id is string => Boolean(id));
	try {
		localStorage.setItem(ACCOUNT_ORDER_STORAGE_KEY, JSON.stringify(order));
	} catch {
		// Ignore storage errors
	}
}

function sortAccountsBySavedOrder(accounts: AccountExcessCash[]): AccountExcessCash[] {
	const savedOrder = getSavedAccountOrder();
	if (savedOrder.length === 0) return accounts;

	const orderMap = new Map(savedOrder.map((acctNum, idx) => [acctNum, idx]));
	return [...accounts].sort((a, b) => {
		const idxA = orderMap.get(a.accountNumber);
		const idxB = orderMap.get(b.accountNumber);
		if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
		if (idxA !== undefined) return -1;
		if (idxB !== undefined) return 1;
		return 0;
	});
}

function getDragAfterElement(container: HTMLElement, y: number): HTMLElement | null {
	const cards = Array.from(container.querySelectorAll<HTMLElement>('.account-card:not(.dragging)'));
	let closest: { offset: number; element: HTMLElement | null } = {
		offset: Number.NEGATIVE_INFINITY,
		element: null
	};

	for (const card of cards) {
		const box = card.getBoundingClientRect();
		const offset = y - box.top - box.height / 2;
		if (offset < 0 && offset > closest.offset) {
			closest = { offset, element: card };
		}
	}

	return closest.element;
}

function initDragAndDrop(listEl: HTMLElement): void {
	listEl.addEventListener('dragover', (event) => {
		event.preventDefault();
		const dragging = listEl.querySelector<HTMLElement>('.account-card.dragging');
		if (!dragging) return;

		const afterElement = getDragAfterElement(listEl, event.clientY);
		if (afterElement) {
			listEl.insertBefore(dragging, afterElement);
		} else {
			listEl.appendChild(dragging);
		}
	});
}

function renderAccountCard(
	account: AccountExcessCash,
	listEl: HTMLElement,
	prices: TickerPrices
): HTMLDivElement {
	const card = document.createElement('div');
	card.className = 'account-card';
	card.draggable = true;
	card.dataset.accountNumber = account.accountNumber;

	card.addEventListener('dragstart', () => {
		card.classList.add('dragging');
	});

	card.addEventListener('dragend', () => {
		card.classList.remove('dragging');
		saveAccountOrder(listEl);
	});

	const header = document.createElement('div');
	header.className = 'account-header';

	const titleGroup = document.createElement('div');
	titleGroup.className = 'account-title-group';

	const gripEl = document.createElement('span');
	gripEl.className = 'drag-handle';
	gripEl.textContent = '⋮⋮';
	gripEl.title = 'Drag to reorder';

	const nameEl = document.createElement('span');
	nameEl.className = 'account-name';
	nameEl.textContent = account.accountName;

	titleGroup.appendChild(gripEl);
	titleGroup.appendChild(nameEl);

	const numberEl = document.createElement('span');
	numberEl.className = 'account-number';
	numberEl.textContent = account.accountNumber;

	header.appendChild(titleGroup);
	header.appendChild(numberEl);
	card.appendChild(header);

	card.appendChild(createMetricRow('Cash Balance', account.cashBalance));
	card.appendChild(createMetricRow('Futures Overnight Margin', account.futuresOvernightMargin));
	card.appendChild(createMetricRow('Crypto Margin', account.cryptoMargin));

	const isNegative = account.excessCashBalance < 0;
	card.appendChild(createMetricRow('Excess Cash Balance', account.excessCashBalance, true, isNegative));

	if (account.excessCashBalance > 0) {
		const sharesSection = document.createElement('div');
		sharesSection.className = 'shares-section';

		for (const ticker of TARGET_TICKERS) {
			const price = prices[ticker];
			const row = document.createElement('div');
			row.className = 'share-row';

			const labelEl = document.createElement('span');
			labelEl.textContent = price ? `${ticker} (${formatCurrency(price)})` : ticker;

			const valueEl = document.createElement('span');
			valueEl.className = 'share-value';
			if (price) {
				const shares = Math.round(account.excessCashBalance / price);
				valueEl.textContent = `${shares.toLocaleString()} ${shares === 1 ? 'share' : 'shares'}`;
			} else {
				valueEl.textContent = 'Price unavailable';
			}

			row.appendChild(labelEl);
			row.appendChild(valueEl);
			sharesSection.appendChild(row);
		}

		card.appendChild(sharesSection);
	}

	const statusEl = document.createElement('div');
	statusEl.className = isNegative ? 'account-status account-status-warning' : 'account-status account-status-ok';
	statusEl.textContent = isNegative ? 'Using margin — accruing interest' : 'No margin used — in good standing';
	card.appendChild(statusEl);

	return card;
}

function setStatus(message: string, isError = false): void {
	const statusEl = document.getElementById('status');
	const listEl = document.getElementById('accounts-list');
	if (!statusEl || !listEl) return;

	listEl.innerHTML = '';
	statusEl.textContent = message;
	statusEl.className = isError ? 'status status-error' : 'status';
}

function renderAccounts(
	accounts: AccountExcessCash[],
	prices: TickerPrices,
	updatedAt: number
): void {
	const statusEl = document.getElementById('status');
	const listEl = document.getElementById('accounts-list');
	const updatedEl = document.getElementById('updated-at');
	if (!statusEl || !listEl || !updatedEl) return;

	if (accounts.length === 0) {
		setStatus('No open accounts found.');
		updatedEl.textContent = '';
		return;
	}

	statusEl.classList.add('hidden');
	listEl.innerHTML = '';
	for (const account of sortAccountsBySavedOrder(accounts)) {
		listEl.appendChild(renderAccountCard(account, listEl, prices));
	}

	updatedEl.textContent = `Updated ${new Date(updatedAt).toLocaleTimeString()}`;
}

async function findTastytradeTabId(): Promise<number | null> {
	const tabs = await chrome.tabs.query({ url: TW_SITE_URL_PATTERNS });
	if (tabs.length === 0) return null;
	const activeTab = tabs.find((tab) => tab.active && tab.id !== undefined);
	return (activeTab ?? tabs[0]).id ?? null;
}

function isMissingReceiverError(error: unknown): boolean {
	return error instanceof Error && error.message.includes('Receiving end does not exist');
}

async function loadBalances(): Promise<void> {
	const refreshBtn = document.getElementById('refresh-btn') as HTMLButtonElement | null;
	const updatedEl = document.getElementById('updated-at');
	if (refreshBtn) refreshBtn.disabled = true;
	setStatus('Loading balances...');

	try {
		const tabId = await findTastytradeTabId();
		if (tabId === null) {
			if (updatedEl) updatedEl.textContent = '';
			setStatus('Open my.tastytrade.com and log in.');
			return;
		}

		const twGet = createTabTwGet(tabId);
		const [accounts, prices] = await Promise.all([
			fetchAllAccountExcessCash(twGet),
			fetchTickerPrices(twGet, TARGET_TICKERS)
		]);
		renderAccounts(accounts, prices, Date.now());
	} catch (error) {
		if (updatedEl) updatedEl.textContent = '';
		if (error instanceof TwAuthError) {
			setStatus('Session expired. Log in to my.tastytrade.com.', true);
		} else if (isMissingReceiverError(error)) {
			setStatus('Reload the tastytrade tab and try again.', true);
		} else {
			setStatus(error instanceof Error ? error.message : 'Failed to load balances.', true);
		}
	} finally {
		if (refreshBtn) refreshBtn.disabled = false;
	}
}

document.addEventListener('DOMContentLoaded', () => {
	const listEl = document.getElementById('accounts-list');
	if (listEl) {
		initDragAndDrop(listEl);
	}
	const refreshBtn = document.getElementById('refresh-btn');
	refreshBtn?.addEventListener('click', () => {
		void loadBalances();
	});
	void loadBalances();
});
