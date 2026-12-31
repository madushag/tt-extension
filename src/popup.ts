import { initBoxTab, loadBoxTab } from './box-tab.js';
import { createAccountIcon, fetchAccountIconColors, resolveAccountIcons, type AccountIcon } from './helpers/account-icon.js';
import { detectBoxOrder } from './helpers/box-api.js';
import { createHelpLink, createOrderDetailRow, formatCurrency, formatKnownCurrency, isMissingReceiverError, wireHelpTips } from './helpers/ui.js';
import {
	ACCOUNT_ORDER_STORAGE_KEY,
	ACCOUNT_TICKER_STORAGE_KEY,
	ACTIVE_TAB_STORAGE_KEY,
	AUTO_INVEST_ACCOUNTS_STORAGE_KEY,
	AUTO_INVEST_SETTINGS_STORAGE_KEY,
	MANUAL_ORDER_TAG,
	MIN_CHECK_INTERVAL_SECONDS,
	MSG_AUTO_TRADE_EXECUTED,
	MSG_CLEAR_LOCAL_DATA,
	MSG_GRANT_PRIVACY_CONSENT,
	MSG_MODULE_SHOWN,
	MSG_RESOLVE_UNCERTAIN_ORDER,
	MSG_SET_AUTO_INVEST,
	MSG_STOP_ALL_AUTO_INVEST,
	TW_SITE_ORIGIN,
	UNCERTAIN_ORDERS_STORAGE_KEY
} from './helpers/constants.js';
import { hasPrivacyConsent } from './helpers/privacy.js';
import { initSupportNudge, maybeShowSupportNudge, recordSupportAction } from './helpers/support-nudge.js';
import { maybeShowWhatsNew } from './helpers/whats-new.js';
import {
	decodeStorageValue,
	getAccountOrder,
	getAccountTickers as readAccountTickers,
	getAutoInvestAccounts as readAutoInvestAccounts,
	getUncertainOrders,
	localSet
} from './helpers/secure-storage.js';
import {
	formatCashTickers,
	getAutoInvestSettings,
	normalizeAutoInvestSettings,
	parseCashTickersInput,
	resolveCashTicker,
	saveAutoInvestSettings
} from './helpers/settings.js';
import {
	cancelOrder,
	computeAutoTradeProposal,
	createTabTwDelete,
	createTabTwGet,
	createTabTwPost,
	dryRunEquityOrder,
	fetchAccountDividends,
	fetchAllAccountExcessCash,
	fetchAllLiveOrders,
	fetchSingleAccountExcessCash,
	fetchSymbolPositions,
	fetchTickerQuotes,
	fetchTodayFilledOrders,
	findTastytradeTabId,
	submitEquityOrder,
	TwAuthError
} from './helpers/tw-api.js';
import {
	buyingPowerEffect,
	defaultOrderLimitPrice,
	estimateOrderTotals,
	orderEffectTag,
	orderTicketQuotes
} from './helpers/order-ticket.js';
import { parseConfirmedSubmit } from './helpers/tw-validate.js';
import type {
	AccountDividends,
	AccountExcessCash,
	AutoInvestSettings,
	CheckFrequencyPreset,
	CheckFrequencyUnit,
	DailyTradeRecord,
	LiveOrderItem,
	SymbolPosition,
	TickerQuote,
	TickerQuotes,
	TwOrderAction,
	TwOrderType,
	TwTimeInForce,
	UncertainOrderRecord
} from './types/tw.js';

type AutoInvestMap = Record<string, boolean>;
type AccountTickerMap = Record<string, string>;

interface CashViewData {
	accounts: AccountExcessCash[];
	quotes: TickerQuotes;
	autoInvestMap: AutoInvestMap;
	accountTickerMap: AccountTickerMap;
	cashCushion: number;
	cashTickers: string[];
	liveOrders: LiveOrderItem[];
	dailyTrades: DailyTradeRecord[];
	holdingsByAccount: Map<string, SymbolPosition[]>;
	dividendsByAccount: Map<string, AccountDividends>;
	tabId: number;
	updatedAt: number;
}

const cardRefreshers = new Map<string, () => void>();
const dividendRowUpdaters = new Map<string, (year: number) => void>();
let selectedDividendYear = new Date().getFullYear();
let savedAccountOrder: string[] = [];
let accountIcons = new Map<string, AccountIcon>();
let lastViewData: CashViewData | null = null;

function isSameRecord(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
	const normalize = (rec: Record<string, unknown>): string =>
		JSON.stringify(
			Object.entries(rec)
				.filter(([, v]) => Boolean(v))
				.sort(([x], [y]) => x.localeCompare(y))
		);
	return normalize(a) === normalize(b);
}

async function getAccountTickers(): Promise<AccountTickerMap> {
	return readAccountTickers();
}

async function setAccountTicker(accountNumber: string, ticker: string): Promise<void> {
	const current = await getAccountTickers();
	current[accountNumber] = ticker;
	await localSet(ACCOUNT_TICKER_STORAGE_KEY, current);
}

async function getAutoInvestAccounts(): Promise<AutoInvestMap> {
	return readAutoInvestAccounts();
}

type AutoInvestStopResponse = {
	ok?: boolean;
	message?: string;
	error?: string;
	cancelledOrders?: number;
	cancelFailed?: boolean;
	cancelledAccounts?: string[];
};

async function setAutoInvestAccount(accountNumber: string, enabled: boolean): Promise<AutoInvestStopResponse> {
	const response = (await chrome.runtime.sendMessage({
		type: MSG_SET_AUTO_INVEST,
		accountNumber,
		enabled
	})) as AutoInvestStopResponse | undefined;
	if (!response?.ok) throw new Error(response?.error || 'Failed to update Auto-Invest');
	return response;
}

async function stopAllAutoInvest(): Promise<AutoInvestStopResponse> {
	const response = (await chrome.runtime.sendMessage({ type: MSG_STOP_ALL_AUTO_INVEST })) as
		| AutoInvestStopResponse
		| undefined;
	if (!response?.ok) throw new Error(response?.error || 'Failed to stop Auto-Invest');
	return response;
}

function setAutoInvestStopResult(message: string, isError = false): void {
	const resultEl = document.getElementById('auto-invest-stop-result');
	const textEl = document.getElementById('auto-invest-stop-result-text');
	const dismissBtn = document.getElementById('auto-invest-stop-result-dismiss');
	if (!resultEl || !textEl || !dismissBtn) return;
	textEl.textContent = message;
	resultEl.classList.toggle('auto-invest-stop-result-error', isError);
	dismissBtn.classList.toggle('hidden', !message);
}

function showAutoInvestStopResult(response: AutoInvestStopResponse): void {
	setAutoInvestStopResult(
		response.message || 'Auto-Invest stopped. Check working orders in tastytrade.',
		Boolean(response.cancelFailed) || !response.message
	);
	const accounts = response.cancelledAccounts ?? [];
	if (accounts.length > 0) {
		window.setTimeout(() => {
			for (const accountNumber of accounts) cardRefreshers.get(accountNumber)?.();
		}, 1500);
	}
}

function confirmPrivacyDisclosure(): Promise<boolean> {
	const dialog = document.getElementById('privacy-dialog') as HTMLDialogElement | null;
	const ackEl = document.getElementById('privacy-dialog-ack') as HTMLInputElement | null;
	const confirmBtn = document.getElementById('privacy-dialog-confirm') as HTMLButtonElement | null;
	if (!dialog || !ackEl || !confirmBtn) return Promise.resolve(false);

	ackEl.checked = false;
	confirmBtn.disabled = true;
	dialog.returnValue = '';

	return new Promise((resolve) => {
		const onAckChange = (): void => {
			confirmBtn.disabled = !ackEl.checked;
		};
		ackEl.addEventListener('change', onAckChange);
		dialog.addEventListener(
			'close',
			() => {
				ackEl.removeEventListener('change', onAckChange);
				const confirmed = dialog.returnValue === 'accept' && ackEl.checked;
				dialog.returnValue = '';
				resolve(confirmed);
			},
			{ once: true }
		);
		dialog.showModal();
	});
}

async function ensurePrivacyConsent(): Promise<boolean> {
	if (await hasPrivacyConsent()) return true;
	const accepted = await confirmPrivacyDisclosure();
	if (!accepted) {
		setStatus('Review and accept the privacy disclosure to load brokerage data.');
		return false;
	}
	const response = (await chrome.runtime.sendMessage({ type: MSG_GRANT_PRIVACY_CONSENT })) as
		| { ok?: boolean; error?: string }
		| undefined;
	if (!response?.ok) {
		setStatus(response?.error || 'Failed to save privacy consent.', true);
		return false;
	}
	return true;
}

function confirmAutoInvest(account: AccountExcessCash): Promise<boolean> {
	const dialog = document.getElementById('auto-invest-dialog') as HTMLDialogElement | null;
	const accountEl = document.getElementById('auto-invest-dialog-account');
	const ackEl = document.getElementById('auto-invest-dialog-ack') as HTMLInputElement | null;
	const confirmBtn = document.getElementById('auto-invest-dialog-confirm') as HTMLButtonElement | null;
	if (!dialog || !accountEl || !ackEl || !confirmBtn) return Promise.resolve(false);

	accountEl.textContent = `${account.accountName} (${account.accountNumber})`;
	ackEl.checked = false;
	confirmBtn.disabled = true;
	dialog.returnValue = '';

	return new Promise((resolve) => {
		const onAckChange = (): void => {
			confirmBtn.disabled = !ackEl.checked;
		};
		ackEl.addEventListener('change', onAckChange);
		dialog.addEventListener(
			'close',
			() => {
				ackEl.removeEventListener('change', onAckChange);
				const confirmed = dialog.returnValue === 'confirm' && ackEl.checked;
				dialog.returnValue = '';
				resolve(confirmed);
			},
			{ once: true }
		);
		dialog.showModal();
	});
}

function renderAutoInvestBanner(autoInvestMap: AutoInvestMap): void {
	const banner = document.getElementById('auto-invest-banner');
	const textEl = document.getElementById('auto-invest-banner-text');
	if (!banner || !textEl) return;
	const count = Object.values(autoInvestMap).filter(Boolean).length;
	banner.classList.toggle('hidden', count === 0);
	textEl.textContent = `Auto-Invest is active on ${count} ${count === 1 ? 'account' : 'accounts'} and can submit live orders. Stop prevents new orders and cancels unfilled Auto-Invest orders.`;
}

async function refreshAutoInvestBanner(): Promise<void> {
	renderAutoInvestBanner(await getAutoInvestAccounts());
}

function createMetricRow(
	label: string,
	value: number | null,
	isHighlight = false,
	isWarning = false,
	helpKey?: string
): HTMLDivElement {
	const row = document.createElement('div');
	row.className = 'metric-row';
	if (isHighlight) {
		row.classList.add('metric-row-highlight');
		if (isWarning) {
			row.classList.add('metric-warning');
		}
	}
	if (value === null) row.classList.add('metric-unknown');

	const labelEl = document.createElement('span');
	if (helpKey) {
		labelEl.className = 'metric-label';
		labelEl.append(label, createHelpLink(helpKey));
	} else {
		labelEl.textContent = label;
	}

	const valueEl = document.createElement('span');
	valueEl.className = 'metric-value';
	valueEl.textContent = formatKnownCurrency(value);

	row.appendChild(labelEl);
	row.appendChild(valueEl);
	return row;
}

function getSavedAccountOrder(): string[] {
	return savedAccountOrder;
}

async function loadSavedAccountOrder(): Promise<void> {
	try {
		savedAccountOrder = await getAccountOrder();
	} catch {
		savedAccountOrder = [];
	}
}

function saveAccountOrder(listEl: HTMLElement): void {
	savedAccountOrder = Array.from(listEl.querySelectorAll<HTMLElement>('.account-card'))
		.map((card) => card.dataset.accountNumber)
		.filter((id): id is string => Boolean(id));
	void localSet(ACCOUNT_ORDER_STORAGE_KEY, savedAccountOrder).catch(() => {
		// Ignore storage errors
	});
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

function renderOrderPanel(
	account: AccountExcessCash,
	symbol: string,
	action: TwOrderAction,
	defaultQty: number,
	quote: TickerQuote,
	tabId: number,
	onClose: () => void,
	onOrderSubmitted: () => void
): HTMLDivElement {
	const isBuy = action === 'Buy to Open';
	const sideLabel = isBuy ? 'BUY STOCK' : 'SELL STOCK';
	const effectTag = orderEffectTag(action);
	const tagClass = (tag: 'db' | 'cr'): string => (tag === 'cr' ? 'order-credit-tag' : 'order-debit-tag');
	const initialPrice = defaultOrderLimitPrice(action, quote);

	const panel = document.createElement('div');
	panel.className = 'order-panel';

	const header = document.createElement('div');
	header.className = 'order-panel-header';
	const headerPrefix = document.createTextNode('Confirm ');
	const headerAccent = document.createElement('span');
	headerAccent.className = isBuy ? 'order-header-accent' : 'order-header-accent-sell';
	headerAccent.textContent = `${defaultQty} ${symbol} ${sideLabel}`;
	header.appendChild(headerPrefix);
	header.appendChild(headerAccent);
	header.appendChild(createHelpLink('order-ticket'));
	panel.appendChild(header);

	const inputsRow = document.createElement('div');
	inputsRow.className = 'order-inputs';

	const qtyLabel = document.createElement('label');
	qtyLabel.className = 'order-field';
	qtyLabel.textContent = 'Qty';
	const qtyInput = document.createElement('input');
	qtyInput.type = 'number';
	qtyInput.min = '1';
	qtyInput.step = '1';
	qtyInput.value = String(defaultQty);
	qtyInput.className = 'order-input';
	qtyLabel.appendChild(qtyInput);

	const priceLabel = document.createElement('label');
	priceLabel.className = 'order-field';
	priceLabel.textContent = 'Limit Price';
	const priceInput = document.createElement('input');
	priceInput.type = 'number';
	priceInput.min = '0.01';
	priceInput.step = '0.01';
	priceInput.value = initialPrice.toFixed(2);
	priceInput.className = 'order-input';
	priceLabel.appendChild(priceInput);

	inputsRow.appendChild(qtyLabel);
	inputsRow.appendChild(priceLabel);
	panel.appendChild(inputsRow);

	const selectsRow = document.createElement('div');
	selectsRow.className = 'order-inputs';

	const typeLabel = document.createElement('label');
	typeLabel.className = 'order-field';
	typeLabel.textContent = 'Order Type';
	const typeSelect = document.createElement('select');
	typeSelect.className = 'order-select';
	for (const opt of ['Limit', 'Market'] as TwOrderType[]) {
		const optionEl = document.createElement('option');
		optionEl.value = opt;
		optionEl.textContent = opt;
		typeSelect.appendChild(optionEl);
	}
	typeLabel.appendChild(typeSelect);

	const tifLabel = document.createElement('label');
	tifLabel.className = 'order-field';
	tifLabel.textContent = 'Time in Force';
	const tifSelect = document.createElement('select');
	tifSelect.className = 'order-select';
	for (const opt of ['Day', 'GTC', 'Ext', 'GTC Ext'] as TwTimeInForce[]) {
		const optionEl = document.createElement('option');
		optionEl.value = opt;
		optionEl.textContent = opt;
		tifSelect.appendChild(optionEl);
	}
	tifLabel.appendChild(tifSelect);

	selectsRow.appendChild(typeLabel);
	selectsRow.appendChild(tifLabel);
	panel.appendChild(selectsRow);

	let quoteSlider: HTMLInputElement | null = null;

	if (quote.bid !== null || quote.mid !== null || quote.ask !== null) {
		const quoteBar = document.createElement('div');
		quoteBar.className = 'quote-bar';

		const quoteItems = orderTicketQuotes(action, quote);
		const labelsRow = document.createElement('div');
		labelsRow.className = 'quote-row';
		for (const item of quoteItems) {
			const span = document.createElement('span');
			span.className = 'quote-label';
			span.textContent = item.label;
			labelsRow.appendChild(span);
		}
		quoteBar.appendChild(labelsRow);

		const trackWrap = document.createElement('div');
		trackWrap.className = 'quote-track-wrap';

		if (quote.bid !== null && quote.ask !== null && quote.ask > quote.bid) {
			quoteSlider = document.createElement('input');
			quoteSlider.type = 'range';
			quoteSlider.className = 'quote-slider';
			quoteSlider.min = quote.bid.toFixed(2);
			quoteSlider.max = quote.ask.toFixed(2);
			quoteSlider.step = '0.01';
			const clamped = Math.min(quote.ask, Math.max(quote.bid, initialPrice));
			quoteSlider.value = clamped.toFixed(2);
			quoteSlider.addEventListener('input', () => {
				if (!quoteSlider) return;
				typeSelect.value = 'Limit';
				priceInput.disabled = false;
				priceInput.value = Number.parseFloat(quoteSlider.value).toFixed(2);
				scheduleDryRun();
			});
			trackWrap.appendChild(quoteSlider);
		} else {
			const staticTrack = document.createElement('div');
			staticTrack.className = 'quote-static-track';
			trackWrap.appendChild(staticTrack);
		}
		quoteBar.appendChild(trackWrap);

		const valuesRow = document.createElement('div');
		valuesRow.className = 'quote-row';

		for (const item of quoteItems) {
			const btn = document.createElement('button');
			btn.type = 'button';
			btn.className = item.isMid ? 'quote-val-btn quote-val-mid' : 'quote-val-btn';
			btn.disabled = item.value === null;
			btn.textContent = item.value !== null ? `${item.value.toFixed(2)} ${effectTag}` : '—';

			if (item.value !== null) {
				const chosenPrice = item.value;
				btn.addEventListener('click', () => {
					typeSelect.value = 'Limit';
					priceInput.disabled = false;
					priceInput.value = chosenPrice.toFixed(2);
					if (quoteSlider && quote.bid !== null && quote.ask !== null) {
						quoteSlider.value = Math.min(quote.ask, Math.max(quote.bid, chosenPrice)).toFixed(2);
					}
					void runDryRun();
				});
			}

			valuesRow.appendChild(btn);
		}
		quoteBar.appendChild(valuesRow);

		panel.appendChild(quoteBar);
	}

	const previewEl = document.createElement('div');
	previewEl.className = 'order-preview';
	previewEl.textContent = 'Validating order (dry-run)...';
	panel.appendChild(previewEl);

	const actions = document.createElement('div');
	actions.className = 'order-actions';

	const cancelBtn = document.createElement('button');
	cancelBtn.type = 'button';
	cancelBtn.className = 'order-btn order-btn-secondary';
	cancelBtn.textContent = 'Cancel';
	cancelBtn.addEventListener('click', onClose);

	const confirmBtn = document.createElement('button');
	confirmBtn.type = 'button';
	confirmBtn.className = 'order-btn order-btn-confirm';
	confirmBtn.textContent = 'Submit Trade';
	confirmBtn.disabled = true;

	actions.appendChild(cancelBtn);
	actions.appendChild(confirmBtn);
	panel.appendChild(actions);

	const twPost = createTabTwPost(tabId);
	let dryRunSeq = 0;
	let isSubmitting = false;
	let validatedOrder: {
		key: string;
		qty: number;
		orderType: TwOrderType;
		timeInForce: TwTimeInForce;
		price: number | undefined;
	} | null = null;

	const currentOrderKey = (): string | null => {
		const qty = Number.parseInt(qtyInput.value, 10);
		const orderType = typeSelect.value as TwOrderType;
		const timeInForce = tifSelect.value as TwTimeInForce;
		const parsedPrice = Number.parseFloat(priceInput.value);
		const price = orderType === 'Limit' ? parsedPrice : undefined;
		if (!Number.isInteger(qty) || qty <= 0) return null;
		if (orderType === 'Limit' && (!Number.isFinite(parsedPrice) || parsedPrice <= 0)) return null;
		return JSON.stringify({
			tabId,
			accountNumber: account.accountNumber,
			symbol,
			action,
			qty,
			orderType,
			timeInForce,
			price: price ?? null
		});
	};

	const setInputsDisabled = (disabled: boolean): void => {
		qtyInput.disabled = disabled;
		priceInput.disabled = disabled || typeSelect.value === 'Market';
		typeSelect.disabled = disabled;
		tifSelect.disabled = disabled;
		cancelBtn.disabled = disabled;
		if (quoteSlider) quoteSlider.disabled = disabled;
	};

	const invalidateValidation = (): void => {
		dryRunSeq += 1;
		validatedOrder = null;
		confirmBtn.disabled = true;
	};

	const runDryRun = async (): Promise<boolean> => {
		if (isSubmitting) return false;
		invalidateValidation();
		const seq = dryRunSeq;
		const qty = Number.parseInt(qtyInput.value, 10);
		const orderType = typeSelect.value as TwOrderType;
		const timeInForce = tifSelect.value as TwTimeInForce;
		const parsedPrice = Number.parseFloat(priceInput.value);
		const price = orderType === 'Limit' ? parsedPrice : undefined;
		confirmBtn.disabled = true;

		if (!Number.isInteger(qty) || qty <= 0) {
			previewEl.innerHTML = '';
			previewEl.className = 'order-preview order-preview-error';
			previewEl.textContent = 'Enter a valid quantity.';
			return false;
		}

		if (orderType === 'Limit' && (!Number.isFinite(parsedPrice) || parsedPrice <= 0)) {
			previewEl.innerHTML = '';
			previewEl.className = 'order-preview order-preview-error';
			previewEl.textContent = 'Enter a valid limit price.';
			return false;
		}

		const key = currentOrderKey();
		headerAccent.textContent = `${qty} ${symbol} ${sideLabel}`;
		if (previewEl.childElementCount === 0) {
			previewEl.className = 'order-preview';
			previewEl.textContent = 'Validating order (dry-run)...';
		} else {
			previewEl.classList.add('order-preview-loading');
		}

		try {
			const result = await dryRunEquityOrder(
				twPost,
				account.accountNumber,
				symbol,
				qty,
				action,
				orderType,
				timeInForce,
				price,
				MANUAL_ORDER_TAG
			);
			if (seq !== dryRunSeq || isSubmitting || currentOrderKey() !== key) return false;

			const feesRaw = result.data?.['fee-calculation']?.['total-fees'];
			const rawWarnings = result.data?.warnings ?? [];
			const warnings = rawWarnings.map((w) => w.message).filter((m): m is string => Boolean(m));

			const estUnitPrice = price ?? quote.price;
			const estimate = estimateOrderTotals(action, qty, estUnitPrice, feesRaw);
			const bp = buyingPowerEffect(result);

			previewEl.innerHTML = '';
			previewEl.className = 'order-preview';

			const details = document.createElement('div');
			details.className = 'order-details';
			details.appendChild(
				createOrderDetailRow('Type', orderType === 'Limit' && price ? `Limit @ ${formatCurrency(price)}` : 'Market')
			);
			details.appendChild(createOrderDetailRow('Time in Force', timeInForce));
			details.appendChild(
				createOrderDetailRow(
					isBuy ? 'Estimated Trade Cost' : 'Estimated Proceeds',
					formatCurrency(estimate.tradeAmount),
					effectTag,
					tagClass(effectTag)
				)
			);
			details.appendChild(
				createOrderDetailRow('Est. Fees', estimate.fees !== null ? formatCurrency(estimate.fees) : 'Unknown', 'db')
			);
			details.appendChild(
				createOrderDetailRow(
					'Estimated Total',
					formatCurrency(estimate.total),
					estimate.totalTag,
					tagClass(estimate.totalTag)
				)
			);

			if (bp) {
				const bpClass =
					bp.direction === 'increase'
						? 'order-credit-tag'
						: bp.direction === 'decrease'
							? 'order-bp-amount'
							: 'order-neutral-amount';
				details.appendChild(
					createOrderDetailRow(
						'Estimated BP Effect',
						bp.label,
						bp.direction === 'none' ? undefined : formatCurrency(bp.amount),
						bpClass
					)
				);
			}
			previewEl.appendChild(details);

			for (const warningText of warnings) {
				const warnBox = document.createElement('div');
				warnBox.className = 'order-warning-box';
				warnBox.textContent = `! ${warningText}`;
				previewEl.appendChild(warnBox);
			}

			validatedOrder = { key: key ?? '', qty, orderType, timeInForce, price };
			confirmBtn.disabled = false;
			return true;
		} catch (error) {
			if (seq !== dryRunSeq) return false;
			previewEl.innerHTML = '';
			previewEl.className = 'order-preview order-preview-error';
			previewEl.textContent = error instanceof Error ? error.message : 'Dry-run failed.';
			return false;
		}
	};

	let dryRunTimer: number | undefined;
	const scheduleDryRun = (): void => {
		if (isSubmitting) return;
		invalidateValidation();
		window.clearTimeout(dryRunTimer);
		dryRunTimer = window.setTimeout(() => {
			void runDryRun();
		}, 400);
	};
	qtyInput.addEventListener('input', scheduleDryRun);
	priceInput.addEventListener('input', () => {
		if (quoteSlider && quote.bid !== null && quote.ask !== null) {
			const parsed = Number.parseFloat(priceInput.value);
			if (Number.isFinite(parsed)) {
				quoteSlider.value = Math.min(quote.ask, Math.max(quote.bid, parsed)).toFixed(2);
			}
		}
		scheduleDryRun();
	});
	typeSelect.addEventListener('change', () => {
		priceInput.disabled = typeSelect.value === 'Market';
		void runDryRun();
	});
	tifSelect.addEventListener('change', () => {
		void runDryRun();
	});

	confirmBtn.addEventListener('click', async () => {
		if (isSubmitting) return;
		const snapshot = validatedOrder;
		const key = currentOrderKey();
		if (!snapshot || !key || snapshot.key !== key) {
			previewEl.className = 'order-preview order-preview-error';
			previewEl.textContent = 'Order changed since the preview. Re-validating...';
			void runDryRun();
			return;
		}

		isSubmitting = true;
		invalidateValidation();
		window.clearTimeout(dryRunTimer);
		setInputsDisabled(true);
		confirmBtn.disabled = true;
		previewEl.innerHTML = '';
		previewEl.className = 'order-preview';
		previewEl.textContent = `Submitting ${snapshot.qty} ${symbol}...`;

		try {
			const uncertain = await getUncertainOrders<UncertainOrderRecord>();
			if (uncertain[account.accountNumber]) {
				previewEl.className = 'order-preview order-preview-error';
				previewEl.textContent = 'An unconfirmed order is still open for this account. Reconcile it before submitting again.';
				return;
			}

			await dryRunEquityOrder(
				twPost,
				account.accountNumber,
				symbol,
				snapshot.qty,
				action,
				snapshot.orderType,
				snapshot.timeInForce,
				snapshot.price,
				MANUAL_ORDER_TAG
			);

			const res = await submitEquityOrder(
				twPost,
				account.accountNumber,
				symbol,
				snapshot.qty,
				action,
				snapshot.orderType,
				snapshot.timeInForce,
				snapshot.price,
				MANUAL_ORDER_TAG
			);
			const confirmed = parseConfirmedSubmit(res);
			if (!confirmed) {
				await localSet(UNCERTAIN_ORDERS_STORAGE_KEY, {
					...uncertain,
					[account.accountNumber]: {
						accountNumber: account.accountNumber,
						symbol,
						action,
						quantity: snapshot.qty,
						limitPrice: snapshot.price,
						source: MANUAL_ORDER_TAG.source,
						recordedAt: Date.now(),
						reason: 'Broker response did not include a confirmed order ID and status'
					} satisfies UncertainOrderRecord
				});
				previewEl.className = 'order-preview order-preview-error';
				previewEl.textContent = 'Broker did not confirm an order ID. Status is unknown; do not resubmit until reconciled.';
				return;
			}
			previewEl.className = 'order-preview order-preview-ok';
			previewEl.textContent = `Order #${confirmed.orderId} (${confirmed.status})`;
			recordSupportAction();
			window.setTimeout(onOrderSubmitted, 1500);
		} catch (error) {
			previewEl.className = 'order-preview order-preview-error';
			previewEl.textContent = error instanceof Error ? error.message : 'Order submission failed.';
		} finally {
			isSubmitting = false;
			setInputsDisabled(false);
		}
	});

	void runDryRun();
	return panel;
}

function renderAccountCard(
	account: AccountExcessCash,
	listEl: HTMLElement,
	quotes: TickerQuotes,
	autoInvestMap: AutoInvestMap,
	accountTickerMap: AccountTickerMap,
	cashCushion: number,
	cashTickers: string[],
	liveOrders: LiveOrderItem[],
	dailyTrades: DailyTradeRecord[],
	holdings: SymbolPosition[] | undefined,
	dividends: AccountDividends | undefined,
	tabId: number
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

	const isNegative = account.excessCashBalance !== null && account.excessCashBalance < 0;
	const balancesUnknown = !account.balancesKnown || account.excessCashBalance === null;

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

	const badgeEl = document.createElement('span');
	badgeEl.className = balancesUnknown || isNegative ? 'status-badge status-badge-warning' : 'status-badge status-badge-ok';
	badgeEl.textContent = balancesUnknown ? '?' : isNegative ? '!' : '✓';
	badgeEl.title = balancesUnknown
		? 'Balance data is unknown'
		: isNegative
			? 'Using margin — accruing interest'
			: 'No margin used — in good standing';

	titleGroup.appendChild(gripEl);
	const accountIcon = accountIcons.get(account.accountNumber);
	if (accountIcon) titleGroup.appendChild(createAccountIcon(accountIcon));
	titleGroup.appendChild(nameEl);
	titleGroup.appendChild(badgeEl);

	const numberEl = document.createElement('span');
	numberEl.className = 'account-number';
	numberEl.textContent = account.accountNumber;

	header.appendChild(titleGroup);
	header.appendChild(numberEl);
	card.appendChild(header);

	const metricsGroup = document.createElement('div');
	metricsGroup.className = 'account-metrics';
	metricsGroup.appendChild(createMetricRow('Cash Balance', account.cashBalance));
	metricsGroup.appendChild(createMetricRow('Futures Overnight Margin', account.futuresOvernightMargin));
	metricsGroup.appendChild(createMetricRow('Crypto Margin', account.cryptoMargin));
	metricsGroup.appendChild(
		createMetricRow(
			'Excess Cash (est.)',
			account.excessCashBalance,
			true,
			isNegative || balancesUnknown,
			'excess-cash'
		)
	);
	card.appendChild(metricsGroup);

	const uncertainEl = document.createElement('div');
	uncertainEl.className = 'order-warning-box hidden';
	card.appendChild(uncertainEl);
	void getUncertainOrders<UncertainOrderRecord>().then((uncertain) => {
		const record = uncertain[account.accountNumber];
		if (!record) return;
		uncertainEl.classList.remove('hidden');
		uncertainEl.textContent = 'Unconfirmed order status. New orders are blocked until you reconcile. ';
		uncertainEl.appendChild(createHelpLink('unconfirmed-order-status'));
		const resolveBtn = document.createElement('button');
		resolveBtn.type = 'button';
		resolveBtn.className = 'trade-action-btn';
		resolveBtn.textContent = 'Mark reconciled';
		resolveBtn.addEventListener('click', () => {
			void chrome.runtime.sendMessage({
				type: MSG_RESOLVE_UNCERTAIN_ORDER,
				accountNumber: account.accountNumber
			}).then(() => cardRefreshers.get(account.accountNumber)?.());
		});
		uncertainEl.appendChild(resolveBtn);
	});

	if (holdings !== undefined) {
		const holdingSection = document.createElement('div');
		holdingSection.className = 'holding-section';

		if (holdings.length === 0) {
			holdingSection.appendChild(createMetricRow(`${cashTickers.join('/')} Invested`, 0));
		} else {
			for (const pos of holdings) {
				const quote = quotes[pos.symbol];
				const unitPrice = quote?.price ?? pos.closePrice ?? null;
				const investedCash = unitPrice !== null ? pos.quantity * unitPrice : 0;
				const holdingLabel = `${pos.symbol} Invested (${pos.quantity.toLocaleString()} sh)`;
				holdingSection.appendChild(createMetricRow(holdingLabel, investedCash));

				if (investedCash > 0 && quote?.dividendYield !== null && quote?.dividendYield !== undefined) {
					const yearlyInterest = investedCash * quote.dividendYield;
					const monthlyInterest = yearlyInterest / 12;
					const yieldPct = (quote.dividendYield * 100).toFixed(2);

					const interestRow = document.createElement('div');
					interestRow.className = 'holding-interest-row';

					const interestLabel = document.createElement('span');
					interestLabel.textContent = `Est. Interest (${yieldPct}%)`;

					const interestValue = document.createElement('span');
					interestValue.className = 'holding-interest-value';
					interestValue.textContent = `${formatCurrency(monthlyInterest)}/mo · ${formatCurrency(yearlyInterest)}/yr`;

					interestRow.appendChild(interestLabel);
					interestRow.appendChild(interestValue);
					holdingSection.appendChild(interestRow);
				}
			}
		}

		if (dividends !== undefined) {
			const earnedRow = document.createElement('div');
			earnedRow.className = 'holding-interest-row';

			const earnedLabel = document.createElement('span');
			const earnedValue = document.createElement('span');
			earnedValue.className = 'holding-interest-value';

			const updateEarnedRow = (yr: number): void => {
				const isCurrentYear = yr === new Date().getFullYear();
				earnedLabel.textContent = isCurrentYear ? 'Dividends Earned YTD' : `Dividends Earned (${yr})`;
				earnedValue.textContent = formatCurrency(dividends.byYear[yr] ?? 0);
			};

			updateEarnedRow(selectedDividendYear);
			dividendRowUpdaters.set(account.accountNumber, updateEarnedRow);

			earnedRow.appendChild(earnedLabel);
			earnedRow.appendChild(earnedValue);
			holdingSection.appendChild(earnedRow);
		}

		card.appendChild(holdingSection);
	}

	const orderContainer = document.createElement('div');
	orderContainer.className = 'order-container';

	const refreshThisCard = (): void => {
		void (async () => {
			try {
				const twGet = createTabTwGet(tabId);
				const [updated, latestAutoInvest, latestAccountTickers, latestSettings] = await Promise.all([
					fetchSingleAccountExcessCash(twGet, account.accountNumber, account.accountName),
					getAutoInvestAccounts(),
					getAccountTickers(),
					getAutoInvestSettings()
				]);
				const [latestLiveOrders, latestFilledTrades, latestHoldings, latestDividends] = await Promise.all([
					fetchAllLiveOrders(twGet, [updated], { cashTickers: latestSettings.cashTickers }),
					fetchTodayFilledOrders(twGet, [updated]),
					fetchSymbolPositions(twGet, [updated], latestSettings.cashTickers),
					fetchAccountDividends(twGet, [updated], latestSettings.cashTickers)
				]);
				const updatedCard = renderAccountCard(
					updated,
					listEl,
					quotes,
					latestAutoInvest,
					latestAccountTickers,
					latestSettings.cashCushion,
					latestSettings.cashTickers,
					latestLiveOrders,
					latestFilledTrades,
					latestHoldings.get(updated.accountNumber),
					latestDividends.get(updated.accountNumber),
					tabId
				);
				card.replaceWith(updatedCard);

				if (lastViewData) {
					const data = lastViewData;
					data.accounts = data.accounts.map((a) => (a.accountNumber === updated.accountNumber ? updated : a));
					data.liveOrders = [
						...data.liveOrders.filter((o) => o.accountNumber !== updated.accountNumber),
						...latestLiveOrders
					];
					data.dailyTrades = [
						...data.dailyTrades.filter((t) => t.accountNumber !== updated.accountNumber),
						...latestFilledTrades
					];
					data.holdingsByAccount.set(updated.accountNumber, latestHoldings.get(updated.accountNumber) ?? []);
					const updatedDividends = latestDividends.get(updated.accountNumber);
					if (updatedDividends) data.dividendsByAccount.set(updated.accountNumber, updatedDividends);
					renderSummaryCard(data.accounts, data.quotes, data.holdingsByAccount, data.dividendsByAccount);
				}
			} catch {
				// Keep existing card if single-account refresh fails
			}
		})();
	};

	cardRefreshers.set(account.accountNumber, refreshThisCard);

	const openOrderPanel = (
		symbol: string,
		action: TwOrderAction,
		qty: number,
		quote: TickerQuote
	): void => {
		orderContainer.innerHTML = '';
		orderContainer.appendChild(
			renderOrderPanel(
				account,
				symbol,
				action,
				qty,
				quote,
				tabId,
				() => {
					orderContainer.innerHTML = '';
				},
				refreshThisCard
			)
		);
	};

	const savedTicker = accountTickerMap[account.accountNumber];
	let selectedTicker = resolveCashTicker(savedTicker, cashTickers);

	const actionsGroup = document.createElement('div');
	actionsGroup.className = 'account-actions-col';

	const autoInvestRow = document.createElement('div');
	autoInvestRow.className = 'auto-invest-row';

	const autoLabel = document.createElement('label');
	autoLabel.className = 'auto-invest-toggle';
	const autoCheckbox = document.createElement('input');
	autoCheckbox.type = 'checkbox';
	autoCheckbox.checked = Boolean(autoInvestMap[account.accountNumber]);
	const autoPrefix = document.createElement('span');
	autoPrefix.textContent = 'Auto-Invest';
	autoLabel.appendChild(autoCheckbox);
	autoLabel.appendChild(autoPrefix);

	const tickerSelect = document.createElement('select');
	tickerSelect.className = 'ticker-select';
	tickerSelect.title = 'Target cash ETF';
	for (const t of cashTickers) {
		const opt = document.createElement('option');
		opt.value = t;
		opt.textContent = t;
		opt.selected = t === selectedTicker;
		tickerSelect.appendChild(opt);
	}

	const autoSuffix = document.createElement('span');
	autoSuffix.className = 'auto-invest-suffix';
	autoSuffix.textContent = `($${cashCushion.toLocaleString()} cushion)`;

	autoInvestRow.appendChild(autoLabel);
	autoInvestRow.appendChild(tickerSelect);
	autoInvestRow.appendChild(autoSuffix);
	autoInvestRow.appendChild(createHelpLink('auto-invest-row'));
	actionsGroup.appendChild(autoInvestRow);

	const proposalContainer = document.createElement('div');
	proposalContainer.className = 'auto-proposal-container';
	actionsGroup.appendChild(proposalContainer);

	const renderAutoProposal = (enabled: boolean): void => {
		proposalContainer.innerHTML = '';
		if (!enabled || !account.balancesKnown) return;
		const proposal = computeAutoTradeProposal(account, quotes, selectedTicker, holdings ?? [], cashCushion);
		if (!proposal) return;

		const banner = document.createElement('div');
		banner.className =
			proposal.action === 'Buy to Open'
				? 'auto-proposal auto-proposal-buy'
				: 'auto-proposal auto-proposal-sell';

		const info = document.createElement('span');
		info.className = 'auto-proposal-text';
		info.textContent = proposal.reason;
		banner.appendChild(info);

		const proposalQuote = quotes[proposal.symbol];
		if (!proposal.blocked && proposalQuote) {
			const reviewBtn = document.createElement('button');
			reviewBtn.type = 'button';
			reviewBtn.className = 'buy-btn';
			const verb = proposal.action === 'Buy to Open' ? 'Buy' : 'Sell';
			reviewBtn.textContent = `Review ${verb} ${proposal.quantity} ${proposal.symbol}`;
			reviewBtn.addEventListener('click', (event) => {
				event.stopPropagation();
				openOrderPanel(proposal.symbol, proposal.action, proposal.quantity, proposalQuote);
			});
			banner.appendChild(reviewBtn);
		}

		proposalContainer.appendChild(banner);
	};

	const investableCash = account.excessCashBalance === null ? 0 : account.excessCashBalance - cashCushion;
	const sharesSection = document.createElement('div');
	sharesSection.className = 'shares-section';

	const renderSharesSection = (): void => {
		sharesSection.innerHTML = '';
		if (investableCash <= 0) {
			sharesSection.classList.add('hidden');
			return;
		}
		sharesSection.classList.remove('hidden');

		const quote = quotes[selectedTicker];
		const price = quote?.price ?? null;
		const row = document.createElement('div');
		row.className = 'share-row';

		const labelEl = document.createElement('span');
		labelEl.textContent = price ? `${selectedTicker} (${formatCurrency(price)})` : selectedTicker;

		const rightGroup = document.createElement('div');
		rightGroup.className = 'share-right';

		const valueEl = document.createElement('span');
		valueEl.className = 'share-value';
		const execPrice = quote?.ask ?? price;
		const shares = execPrice ? Math.floor(investableCash / execPrice) : 0;
		if (price) {
			valueEl.textContent = `${shares.toLocaleString()} ${shares === 1 ? 'share' : 'shares'}`;
		} else {
			valueEl.textContent = 'Price unavailable';
		}
		rightGroup.appendChild(valueEl);

		if (quote && shares > 0) {
			const buyBtn = document.createElement('button');
			buyBtn.type = 'button';
			buyBtn.className = 'buy-btn';
			buyBtn.textContent = 'Buy';
			buyBtn.addEventListener('click', (event) => {
				event.stopPropagation();
				openOrderPanel(selectedTicker, 'Buy to Open', shares, quote);
			});
			rightGroup.appendChild(buyBtn);
			rightGroup.appendChild(createHelpLink('buy-shares'));
		}

		row.appendChild(labelEl);
		row.appendChild(rightGroup);
		sharesSection.appendChild(row);

		if (quote && shares > 0 && quote.dividendYield !== null) {
			const monthlyInterest = (shares * quote.price * quote.dividendYield) / 12;
			const yieldPct = (quote.dividendYield * 100).toFixed(2);
			const interestEl = document.createElement('div');
			interestEl.className = 'share-interest';
			interestEl.textContent = `Est. ${formatCurrency(monthlyInterest)}/mo (${yieldPct}% yield)`;
			sharesSection.appendChild(interestEl);
		}
	};

	renderAutoProposal(autoCheckbox.checked);
	renderSharesSection();

	autoCheckbox.addEventListener('change', async () => {
		const enabled = autoCheckbox.checked;
		if (enabled) {
			autoCheckbox.checked = false;
			if (!(await confirmAutoInvest(account))) return;
			autoCheckbox.checked = true;
		}
		autoCheckbox.disabled = true;
		try {
			const response = await setAutoInvestAccount(account.accountNumber, enabled);
			autoInvestMap[account.accountNumber] = enabled;
			renderAutoProposal(enabled);
			if (enabled) {
				setAutoInvestStopResult('');
				recordSupportAction();
			} else if (response.cancelFailed || (response.cancelledOrders ?? 0) > 0) {
				showAutoInvestStopResult(response);
			}
		} catch {
			autoCheckbox.checked = !enabled;
		} finally {
			autoCheckbox.disabled = false;
		}
	});

	tickerSelect.addEventListener('change', () => {
		selectedTicker = tickerSelect.value;
		accountTickerMap[account.accountNumber] = selectedTicker;
		void setAccountTicker(account.accountNumber, selectedTicker);
		renderAutoProposal(autoCheckbox.checked);
		renderSharesSection();
	});

	actionsGroup.appendChild(sharesSection);

	card.appendChild(actionsGroup);
	card.appendChild(orderContainer);

	if (liveOrders.length > 0 || dailyTrades.length > 0) {
		const tradesBlock = document.createElement('div');
		tradesBlock.className = 'account-trades';

		if (liveOrders.length > 0) {
			const heading = document.createElement('div');
			heading.className = 'account-trades-heading';
			heading.append(`Pending Orders (${liveOrders.length})`, createHelpLink('pending-orders'));
			tradesBlock.appendChild(heading);

			const twDelete = createTabTwDelete(tabId);
			for (const order of liveOrders) {
				const item = document.createElement('div');
				item.className = 'trade-item';

				const info = document.createElement('div');
				info.className = 'trade-item-info';

				const top = document.createElement('div');
				top.className = 'trade-item-title';
				const pricePart = order.price ? ` @ $${Number.parseFloat(order.price).toFixed(2)}` : '';
				const legsText = (order.legs ?? [])
					.map((leg) => `${leg.action} ${leg.quantity} ${leg.symbol}`)
					.join('; ');
				top.textContent = `${legsText || `${order.action} ${order.quantity} ${order.symbol}`}${pricePart}`;

				const sub = document.createElement('div');
				sub.className = 'trade-item-sub';
				sub.textContent = `${order.status} · #${order.id}`;

				info.appendChild(top);
				info.appendChild(sub);

				const canCancel =
					order.supportedCancel ||
					(order.statusKnown && order.status !== 'Cancel Requested' && detectBoxOrder(order) !== null);
				const cancelBtn = document.createElement('button');
				cancelBtn.type = 'button';
				cancelBtn.className = 'trade-action-btn trade-cancel-btn';
				cancelBtn.textContent = canCancel ? 'Cancel' : 'Details';
				cancelBtn.addEventListener('click', async (event) => {
					event.stopPropagation();
					const details = `${legsText || `${order.action} ${order.quantity} ${order.symbol}`}\nStatus: ${order.status}\nOrder #${order.id}`;
					if (!canCancel) {
						window.alert(`This order is shown in full and is not cancelled from this panel.\n\n${details}`);
						return;
					}
					cancelBtn.disabled = true;
					cancelBtn.textContent = 'Cancelling...';
					try {
						await cancelOrder(twDelete, order.accountNumber, order.id);
						refreshThisCard();
					} catch (error) {
						cancelBtn.disabled = false;
						cancelBtn.textContent = 'Cancel';
						sub.textContent = error instanceof Error ? error.message : 'Cancel failed';
					}
				});

				item.appendChild(info);
				item.appendChild(cancelBtn);
				tradesBlock.appendChild(item);
			}
		}

		if (dailyTrades.length > 0) {
			const heading = document.createElement('div');
			heading.className = 'account-trades-heading';
			heading.append(`Today's Trades (${dailyTrades.length})`, createHelpLink('todays-trades'));
			tradesBlock.appendChild(heading);

			for (const trade of dailyTrades) {
				const item = document.createElement('div');
				item.className = 'trade-item';

				const info = document.createElement('div');
				info.className = 'trade-item-info';

				const top = document.createElement('div');
				top.className = 'trade-item-title';
				const verb = trade.action === 'Buy to Open' ? 'Bought' : 'Sold';
				top.textContent = `${verb} ${trade.quantity} ${trade.symbol} @ ${formatCurrency(trade.price)}`;

				const sub = document.createElement('div');
				sub.className = 'trade-item-sub';
				const timeStr = new Date(trade.placedAt).toLocaleTimeString();
				sub.textContent = `${trade.source} · ${timeStr}`;

				info.appendChild(top);
				info.appendChild(sub);

				const reverseBtn = document.createElement('button');
				reverseBtn.type = 'button';
				reverseBtn.className = 'trade-action-btn';
				reverseBtn.textContent = 'Reverse';
				reverseBtn.addEventListener('click', (event) => {
					event.stopPropagation();
					const oppositeAction: TwOrderAction =
						trade.action === 'Buy to Open' ? 'Sell to Close' : 'Buy to Open';
					const quote: TickerQuote = quotes[trade.symbol] ?? {
						price: trade.price,
						bid: null,
						mid: null,
						ask: null,
						dividendYield: null,
						updatedAt: null,
						tradingHalted: false
					};
					openOrderPanel(trade.symbol, oppositeAction, trade.quantity, quote);
				});

				item.appendChild(info);
				item.appendChild(reverseBtn);
				tradesBlock.appendChild(item);
			}
		}

		card.appendChild(tradesBlock);
	}

	return card;
}

function setStatus(message: string, isError = false): void {
	const statusEl = document.getElementById('status');
	const summaryEl = document.getElementById('accounts-summary');
	const listEl = document.getElementById('accounts-list');
	if (!statusEl || !listEl) return;

	if (summaryEl) {
		summaryEl.innerHTML = '';
		summaryEl.classList.add('hidden');
	}
	listEl.innerHTML = '';
	statusEl.textContent = message;
	statusEl.className = isError ? 'status status-error' : 'status';
}

function renderSummaryCard(
	accounts: AccountExcessCash[],
	quotes: TickerQuotes,
	holdingsByAccount: Map<string, SymbolPosition[]>,
	dividendsByAccount: Map<string, AccountDividends>
): void {
	const summaryEl = document.getElementById('accounts-summary');
	if (!summaryEl) return;

	const currentYear = new Date().getFullYear();
	const isCurrentYear = selectedDividendYear === currentYear;

	let totalCash = 0;
	let totalExcessCash = 0;
	let cashKnown = true;
	let excessKnown = true;
	let totalInvested = 0;
	let totalYearlyInterest = 0;
	let totalEarnedYtd = 0;
	let totalEarnedForYear = 0;

	for (const account of accounts) {
		if (account.cashBalance === null) cashKnown = false;
		else totalCash += account.cashBalance;
		if (account.excessCashBalance === null) excessKnown = false;
		else totalExcessCash += account.excessCashBalance;
		const holdings = holdingsByAccount.get(account.accountNumber) ?? [];
		for (const pos of holdings) {
			const quote = quotes[pos.symbol];
			const unitPrice = quote?.price ?? pos.closePrice ?? null;
			const invested = unitPrice !== null ? pos.quantity * unitPrice : 0;
			totalInvested += invested;
			if (invested > 0 && quote?.dividendYield !== null && quote?.dividendYield !== undefined) {
				totalYearlyInterest += invested * quote.dividendYield;
			}
		}
		const divs = dividendsByAccount.get(account.accountNumber);
		if (divs) {
			totalEarnedYtd += divs.byYear[currentYear] ?? 0;
			totalEarnedForYear += divs.byYear[selectedDividendYear] ?? 0;
		}
	}

	const now = new Date();
	const startOfYear = new Date(currentYear, 0, 1).getTime();
	const endOfYear = new Date(currentYear + 1, 0, 1).getTime();
	const remainingFraction = Math.max(0, (endOfYear - now.getTime()) / (endOfYear - startOfYear));
	const estFullYear = totalEarnedYtd + totalYearlyInterest * remainingFraction;
	const weightedYieldPct = totalInvested > 0 ? `${((totalYearlyInterest / totalInvested) * 100).toFixed(2)}%` : '—';

	type SummaryStat = { label: string; value: string; accentClass?: string; hasYearSelect?: boolean };
	const stats: SummaryStat[] = [
		{ label: 'Total Cash', value: cashKnown ? formatCurrency(totalCash) : 'Unknown' },
		{
			label: 'Total Excess Cash (est.)',
			value: excessKnown ? formatCurrency(totalExcessCash) : 'Unknown',
			accentClass: !excessKnown || totalExcessCash < 0 ? 'summary-value-warn' : 'summary-value-ok'
		},
		{ label: 'Total Invested', value: formatCurrency(totalInvested) },
		{ label: 'Earned YTD', value: formatCurrency(totalEarnedYtd), accentClass: 'summary-value-ok' },
		{
			label: isCurrentYear ? 'Est. Full Year' : 'Earned in',
			value: formatCurrency(isCurrentYear ? estFullYear : totalEarnedForYear),
			accentClass: 'summary-value-ok',
			hasYearSelect: true
		},
		{ label: 'Avg. Yield', value: weightedYieldPct }
	];

	summaryEl.innerHTML = '';

	const createYearSelect = (): HTMLSelectElement => {
		const yearSelect = document.createElement('select');
		yearSelect.className = 'summary-year-select';
		yearSelect.title = 'Select year';
		for (let i = 0; i < 5; i += 1) {
			const yr = currentYear - i;
			const opt = document.createElement('option');
			opt.value = String(yr);
			opt.textContent = String(yr);
			opt.selected = yr === selectedDividendYear;
			yearSelect.appendChild(opt);
		}
		yearSelect.addEventListener('change', () => {
			const nextYear = Number.parseInt(yearSelect.value, 10);
			if (!Number.isInteger(nextYear)) return;
			selectedDividendYear = nextYear;
			renderSummaryCard(accounts, quotes, holdingsByAccount, dividendsByAccount);
			for (const updater of dividendRowUpdaters.values()) {
				updater(selectedDividendYear);
			}
		});
		return yearSelect;
	};

	const createStatEl = (stat: SummaryStat): HTMLDivElement => {
		const item = document.createElement('div');
		item.className = 'summary-stat';

		const labelEl = document.createElement(stat.hasYearSelect ? 'label' : 'span');
		labelEl.className = stat.hasYearSelect ? 'summary-label summary-label-with-select' : 'summary-label';
		if (stat.hasYearSelect) {
			const textEl = document.createElement('span');
			textEl.textContent = stat.label;
			labelEl.appendChild(textEl);
			labelEl.appendChild(createYearSelect());
		} else {
			labelEl.textContent = stat.label;
			if (stat.label === 'Total Excess Cash (est.)') {
				labelEl.appendChild(createHelpLink('summary-bar'));
			}
		}

		const valueEl = document.createElement('span');
		valueEl.className = stat.accentClass ? `summary-value ${stat.accentClass}` : 'summary-value';
		valueEl.textContent = stat.value;

		item.appendChild(labelEl);
		item.appendChild(valueEl);
		return item;
	};

	for (const stat of stats) {
		summaryEl.appendChild(createStatEl(stat));
	}
	summaryEl.classList.remove('hidden');
}

function renderAccounts(data: CashViewData): void {
	const {
		accounts,
		quotes,
		autoInvestMap,
		accountTickerMap,
		cashCushion,
		cashTickers,
		liveOrders,
		dailyTrades,
		holdingsByAccount,
		dividendsByAccount,
		tabId,
		updatedAt
	} = data;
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
	renderSummaryCard(accounts, quotes, holdingsByAccount, dividendsByAccount);
	listEl.innerHTML = '';
	cardRefreshers.clear();
	dividendRowUpdaters.clear();
	for (const account of sortAccountsBySavedOrder(accounts)) {
		const acctLive = liveOrders.filter((o) => o.accountNumber === account.accountNumber);
		const acctTrades = dailyTrades.filter((t) => t.accountNumber === account.accountNumber);
		listEl.appendChild(
			renderAccountCard(
				account,
				listEl,
				quotes,
				autoInvestMap,
				accountTickerMap,
				cashCushion,
				cashTickers,
				acctLive,
				acctTrades,
				holdingsByAccount.get(account.accountNumber),
				dividendsByAccount.get(account.accountNumber),
				tabId
			)
		);
	}

	updatedEl.textContent = `Updated ${new Date(updatedAt).toLocaleTimeString()}`;
}

async function loadBalances(): Promise<void> {
	const refreshBtn = document.getElementById('refresh-btn') as HTMLButtonElement | null;
	const updatedEl = document.getElementById('updated-at');
	if (!(await hasPrivacyConsent())) {
		if (updatedEl) updatedEl.textContent = '';
		setStatus('Review and accept the privacy disclosure to load brokerage data.');
		return;
	}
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
		const [accounts, autoInvestMap, accountTickerMap, settings, iconColors] = await Promise.all([
			fetchAllAccountExcessCash(twGet),
			getAutoInvestAccounts(),
			getAccountTickers(),
			getAutoInvestSettings(),
			fetchAccountIconColors(twGet),
			loadSavedAccountOrder()
		]);
		accountIcons = resolveAccountIcons(accounts, iconColors);
		const quotes = await fetchTickerQuotes(twGet, settings.cashTickers);
		const [liveOrders, filledTrades, holdingsByAccount, dividendsByAccount] = await Promise.all([
			fetchAllLiveOrders(twGet, accounts, { cashTickers: settings.cashTickers }),
			fetchTodayFilledOrders(twGet, accounts),
			fetchSymbolPositions(twGet, accounts, settings.cashTickers),
			fetchAccountDividends(twGet, accounts, settings.cashTickers)
		]);
		lastViewData = {
			accounts,
			quotes,
			autoInvestMap,
			accountTickerMap,
			cashCushion: settings.cashCushion,
			cashTickers: settings.cashTickers,
			liveOrders,
			dailyTrades: filledTrades,
			holdingsByAccount,
			dividendsByAccount,
			tabId,
			updatedAt: Date.now()
		};
		renderAccounts(lastViewData);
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

type TabId = 'vbil' | 'box' | 'settings';

let activeTab: TabId = 'vbil';
let isBoxTabLoaded = false;
let settingsStatusTimer: number | undefined;

function populateSettingsForm(settings: AutoInvestSettings): void {
	const presetEl = document.getElementById('settings-freq-preset') as HTMLSelectElement | null;
	const customRowEl = document.getElementById('settings-custom-freq-row');
	const customValEl = document.getElementById('settings-custom-value') as HTMLInputElement | null;
	const customUnitEl = document.getElementById('settings-custom-unit') as HTMLSelectElement | null;
	const hintEl = document.getElementById('settings-freq-hint');
	const cushionEl = document.getElementById('settings-cash-cushion') as HTMLInputElement | null;
	const cashTickersEl = document.getElementById('settings-cash-tickers') as HTMLInputElement | null;
	const maxQtyEl = document.getElementById('settings-max-qty') as HTMLInputElement | null;
	const maxNotionalEl = document.getElementById('settings-max-notional') as HTMLInputElement | null;

	if (presetEl) presetEl.value = settings.frequencyPreset;
	if (customValEl) customValEl.value = String(settings.customValue);
	if (customUnitEl) customUnitEl.value = settings.customUnit;
	if (cashTickersEl) cashTickersEl.value = formatCashTickers(settings.cashTickers);
	if (cushionEl) cushionEl.value = String(settings.cashCushion);
	if (maxQtyEl) maxQtyEl.value = String(settings.maxOrderQuantity);
	if (maxNotionalEl) maxNotionalEl.value = String(settings.maxOrderNotional);

	const isCustom = settings.frequencyPreset === 'custom';
	customRowEl?.classList.toggle('hidden', !isCustom);
	hintEl?.classList.toggle('hidden', !isCustom);
}

async function loadSettingsTab(): Promise<void> {
	const settings = await getAutoInvestSettings();
	populateSettingsForm(settings);
}

function initSettingsTab(): void {
	const formEl = document.getElementById('settings-form') as HTMLFormElement | null;
	const presetEl = document.getElementById('settings-freq-preset') as HTMLSelectElement | null;
	const customRowEl = document.getElementById('settings-custom-freq-row');
	const customValEl = document.getElementById('settings-custom-value') as HTMLInputElement | null;
	const customUnitEl = document.getElementById('settings-custom-unit') as HTMLSelectElement | null;
	const hintEl = document.getElementById('settings-freq-hint');
	const cushionEl = document.getElementById('settings-cash-cushion') as HTMLInputElement | null;
	const cashTickersEl = document.getElementById('settings-cash-tickers') as HTMLInputElement | null;
	const maxQtyEl = document.getElementById('settings-max-qty') as HTMLInputElement | null;
	const maxNotionalEl = document.getElementById('settings-max-notional') as HTMLInputElement | null;
	const statusEl = document.getElementById('settings-status');

	const setSettingsStatus = (message: string, isError = false): void => {
		if (!statusEl) return;
		window.clearTimeout(settingsStatusTimer);
		statusEl.textContent = message;
		statusEl.className = isError ? 'settings-status settings-status-error' : 'settings-status';
		if (!isError && message) {
			settingsStatusTimer = window.setTimeout(() => {
				statusEl.textContent = '';
			}, 2500);
		}
	};

	const syncCustomVisibility = (): void => {
		const isCustom = presetEl?.value === 'custom';
		customRowEl?.classList.toggle('hidden', !isCustom);
		hintEl?.classList.toggle('hidden', !isCustom);
	};

	presetEl?.addEventListener('change', syncCustomVisibility);

	formEl?.addEventListener('submit', (event) => {
		event.preventDefault();
		const frequencyPreset = (presetEl?.value ?? 'daily') as CheckFrequencyPreset;
		const customUnit = (customUnitEl?.value ?? 'minutes') as CheckFrequencyUnit;
		const customValue = Number.parseInt(customValEl?.value ?? '', 10);
		const cashCushion = Number.parseFloat(cushionEl?.value ?? '');
		const cashTickers = parseCashTickersInput(cashTickersEl?.value ?? '');
		const maxOrderQuantity = Number.parseInt(maxQtyEl?.value ?? '', 10);
		const maxOrderNotional = Number.parseFloat(maxNotionalEl?.value ?? '');

		if (frequencyPreset === 'custom') {
			if (!Number.isInteger(customValue) || customValue < 1) {
				setSettingsStatus('Enter a valid custom interval.', true);
				return;
			}
			if (customUnit === 'seconds' && customValue < MIN_CHECK_INTERVAL_SECONDS) {
				setSettingsStatus(`Minimum custom interval is ${MIN_CHECK_INTERVAL_SECONDS} seconds.`, true);
				return;
			}
		}

		if (!cashTickers) {
			setSettingsStatus('Enter 1 to 12 unique cash ticker symbols.', true);
			return;
		}

		if (!Number.isFinite(cashCushion) || cashCushion < 0) {
			setSettingsStatus('Cash cushion must be $0 or greater.', true);
			return;
		}

		if (!Number.isInteger(maxOrderQuantity) || maxOrderQuantity < 1) {
			setSettingsStatus('Max order quantity must be at least 1 share.', true);
			return;
		}

		if (!Number.isFinite(maxOrderNotional) || maxOrderNotional <= 0) {
			setSettingsStatus('Max order notional must be greater than $0.', true);
			return;
		}

		void saveAutoInvestSettings({
			frequencyPreset,
			customValue: Number.isInteger(customValue) && customValue >= 1 ? customValue : 30,
			customUnit,
			cashCushion,
			maxOrderQuantity,
			maxOrderNotional,
			cashTickers
		})
			.then((saved) => {
				populateSettingsForm(saved);
				setSettingsStatus('Settings saved.');
				recordSupportAction();
				if (lastViewData && lastViewData.cashTickers.join(',') !== saved.cashTickers.join(',')) {
					void loadBalances();
				}
				if (isBoxTabLoaded) void loadBoxTab();
			})
			.catch((error: unknown) => {
				setSettingsStatus(error instanceof Error ? error.message : 'Failed to save settings.', true);
			});
	});

	document.getElementById('settings-clear-data')?.addEventListener('click', () => {
		if (!window.confirm('Clear local extension data on this device? This does not cancel broker orders. Logging out or uninstalling also does not cancel orders.')) {
			return;
		}
		void chrome.runtime.sendMessage({ type: MSG_CLEAR_LOCAL_DATA }).then(async () => {
			setSettingsStatus('Local data cleared.');
			setAutoInvestStopResult('');
			if (await ensurePrivacyConsent()) {
				await maybeShowWhatsNew();
				void maybeShowSupportNudge();
				void loadBalances();
			} else {
				void maybeShowSupportNudge();
			}
		});
	});

	void loadSettingsTab();
}

async function getSavedTab(): Promise<TabId> {
	try {
		const result = await chrome.storage.local.get(ACTIVE_TAB_STORAGE_KEY);
		const saved = result[ACTIVE_TAB_STORAGE_KEY];
		if (saved === 'box' || saved === 'settings') return saved;
		return 'vbil';
	} catch {
		return 'vbil';
	}
}

function activateTab(tab: TabId, persist = true): void {
	activeTab = tab;
	document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
		btn.classList.toggle('tab-btn-active', btn.dataset.tab === tab);
	});
	document.querySelectorAll<HTMLElement>('.tab-panel').forEach((panel) => {
		panel.classList.toggle('hidden', panel.id !== `tab-${tab}`);
	});
	if (persist) {
		void chrome.storage.local.set({ [ACTIVE_TAB_STORAGE_KEY]: tab }).catch(() => {
			// Ignore storage errors
		});
	}

	if (tab === 'box' && !isBoxTabLoaded) {
		isBoxTabLoaded = true;
		void loadBoxTab();
	} else if (tab === 'settings') {
		void loadSettingsTab();
		void maybeShowSupportNudge();
	} else if (tab === 'vbil') {
		void hasPrivacyConsent().then((granted) => {
			if (activeTab !== 'vbil') return;
			if (!granted) {
				setStatus('Review and accept the privacy disclosure to load brokerage data.');
				return;
			}
			void loadBalances();
		});
	}
}

async function refreshActiveTab(refreshBtn: HTMLButtonElement): Promise<void> {
	if (activeTab === 'vbil') {
		await loadBalances();
		return;
	}
	if (activeTab === 'settings') {
		await loadSettingsTab();
		return;
	}
	refreshBtn.disabled = true;
	try {
		await loadBoxTab();
	} finally {
		refreshBtn.disabled = false;
	}
}

document.addEventListener('DOMContentLoaded', () => {
	if (new URLSearchParams(location.search).get('mode') === 'embedded') {
		document.body.classList.add('embedded');
	}
	wireHelpTips();
	initSupportNudge();

	const listEl = document.getElementById('accounts-list');
	if (listEl) {
		initDragAndDrop(listEl);
	}
	initBoxTab();
	initSettingsTab();
	document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
		btn.addEventListener('click', () => {
			const tab = btn.dataset.tab;
			activateTab(tab === 'box' || tab === 'settings' ? tab : 'vbil');
		});
	});
	activateTab('vbil', false);
	void getSavedTab().then((tab) => {
		if (tab !== activeTab) activateTab(tab, false);
	});

	const refreshBtn = document.getElementById('refresh-btn') as HTMLButtonElement | null;
	refreshBtn?.addEventListener('click', () => {
		void ensurePrivacyConsent().then(async (granted) => {
			if (!granted) return;
			await maybeShowWhatsNew();
			void refreshActiveTab(refreshBtn);
		});
	});

	const stopAllBtn = document.getElementById('auto-invest-stop-all') as HTMLButtonElement | null;
	stopAllBtn?.addEventListener('click', () => {
		stopAllBtn.disabled = true;
		setAutoInvestStopResult('Stopping Auto-Invest and cancelling unfilled orders...');
		document.getElementById('auto-invest-stop-result-dismiss')?.classList.add('hidden');
		void stopAllAutoInvest()
			.then(showAutoInvestStopResult)
			.catch(() => setAutoInvestStopResult('Could not confirm that Auto-Invest stopped. Check working orders in tastytrade.', true))
			.finally(() => {
				stopAllBtn.disabled = false;
			});
	});
	document.getElementById('auto-invest-stop-result-dismiss')?.addEventListener('click', () => {
		setAutoInvestStopResult('');
		refreshBtn?.focus();
	});
	void refreshAutoInvestBanner();

	window.addEventListener('message', (event) => {
		if (event.origin !== TW_SITE_ORIGIN || event.data?.type !== MSG_MODULE_SHOWN) return;
		void maybeShowSupportNudge();
		if (refreshBtn && !refreshBtn.disabled) void refreshActiveTab(refreshBtn);
	});

	chrome.storage.onChanged.addListener((changes, area) => {
		void (async () => {
			if (area === 'sync' && changes[AUTO_INVEST_SETTINGS_STORAGE_KEY]) {
				const nextSettings = normalizeAutoInvestSettings(changes[AUTO_INVEST_SETTINGS_STORAGE_KEY].newValue);
				populateSettingsForm(nextSettings);
				if (lastViewData && lastViewData.cashTickers.join(',') !== nextSettings.cashTickers.join(',')) {
					void loadBalances();
					if (isBoxTabLoaded) void loadBoxTab();
				} else if (lastViewData && lastViewData.cashCushion !== nextSettings.cashCushion) {
					lastViewData.cashCushion = nextSettings.cashCushion;
					renderAccounts(lastViewData);
				}
			}

			if (area === 'local' && changes[AUTO_INVEST_ACCOUNTS_STORAGE_KEY]) {
				const decoded = await decodeStorageValue(changes[AUTO_INVEST_ACCOUNTS_STORAGE_KEY].newValue);
				renderAutoInvestBanner((decoded as AutoInvestMap | undefined) ?? {});
			}

			if (!lastViewData) return;
			let changed = false;

			if (area === 'local') {
				const autoChange = changes[AUTO_INVEST_ACCOUNTS_STORAGE_KEY];
				if (autoChange) {
					const next = ((await decodeStorageValue(autoChange.newValue)) as AutoInvestMap | undefined) ?? {};
					if (!isSameRecord(next, lastViewData.autoInvestMap)) {
						lastViewData.autoInvestMap = { ...next };
						changed = true;
					}
				}
				const tickerChange = changes[ACCOUNT_TICKER_STORAGE_KEY];
				if (tickerChange) {
					const next = ((await decodeStorageValue(tickerChange.newValue)) as AccountTickerMap | undefined) ?? {};
					if (!isSameRecord(next, lastViewData.accountTickerMap)) {
						lastViewData.accountTickerMap = { ...next };
						changed = true;
					}
				}

				const orderChange = changes[ACCOUNT_ORDER_STORAGE_KEY];
				if (orderChange) {
					const decoded = await decodeStorageValue(orderChange.newValue);
					const next = Array.isArray(decoded) ? (decoded as string[]) : [];
					if (JSON.stringify(next) !== JSON.stringify(savedAccountOrder)) {
						savedAccountOrder = next;
						changed = true;
					}
				}
			}

			if (changed) renderAccounts(lastViewData);
		})();
	});
	chrome.runtime.onMessage.addListener((message) => {
		if (message?.type === MSG_AUTO_TRADE_EXECUTED) {
			const accountNumber = typeof message.accountNumber === 'string' ? message.accountNumber : '';
			const refreshCard = cardRefreshers.get(accountNumber);
			window.setTimeout(() => {
				if (refreshCard) {
					refreshCard();
				} else {
					void loadBalances();
				}
			}, 1500);
		}
	});
	void ensurePrivacyConsent()
		.then(async (granted) => {
			if (granted) await maybeShowWhatsNew();
			void maybeShowSupportNudge();
			if (!granted) return;
			if (activeTab === 'box') void loadBoxTab();
			else if (activeTab === 'vbil') void loadBalances();
		})
		.catch((error: unknown) => {
			setStatus(error instanceof Error ? error.message : 'Failed to check privacy consent.', true);
		});
});
