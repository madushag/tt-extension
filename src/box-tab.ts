import {
	AUTO_INVEST_TICKER,
	BOX_BENCHMARK_TICKER_STORAGE_KEY,
	BOX_CONTRACT_MULTIPLIER,
	BOX_DEFAULT_TARGET_FACE,
	BOX_MIN_DTE,
	BOX_ORDER_TAG,
	BOX_PREFERRED_ROOT,
	HOLDING_TICKERS
} from './helpers/constants.js';
import {
	buildBoxOrder,
	computeBoxPricing,
	dryRunBoxOrder,
	effectiveAnnualRate,
	fetchOptionQuotes,
	fetchSpxExpirations,
	fetchSpxSpot,
	impliedAnnualRate,
	isRoundStrike,
	isStrikeInRange,
	priceForAnnualRate,
	roundToTick,
	selectBoxStrikes,
	submitBoxOrder
} from './helpers/box-api.js';
import {
	createTabTwGet,
	createTabTwPost,
	fetchAllAccountExcessCash,
	fetchTickerQuotes,
	findTastytradeTabId,
	hasBlockingWarnings,
	TwAuthError
} from './helpers/tw-api.js';
import { parseConfirmedSubmit } from './helpers/tw-validate.js';
import { hasPrivacyConsent } from './helpers/privacy.js';
import { createOrderDetailRow, formatCurrency, formatKnownCurrency, formatPercent, isMissingReceiverError } from './helpers/ui.js';
import type {
	AccountExcessCash,
	BoxDirection,
	BoxLegs,
	BoxPricing,
	OptionQuote,
	SpxExpiration,
	TickerQuotes,
	TwMultiLegOrderRequest,
	TwTimeInForce
} from './types/tw.js';

interface BoxElements {
	status: HTMLElement;
	form: HTMLElement;
	spot: HTMLElement;
	benchmark: HTMLElement;
	benchmarkTicker: HTMLSelectElement;
	account: HTMLSelectElement;
	direction: HTMLSelectElement;
	target: HTMLInputElement;
	expiration: HTMLSelectElement;
	includeWeeklies: HTMLInputElement;
	lower: HTMLSelectElement;
	upper: HTMLSelectElement;
	qty: HTMLInputElement;
	autoStrikes: HTMLButtonElement;
	summary: HTMLElement;
	price: HTMLInputElement;
	rate: HTMLInputElement;
	tif: HTMLSelectElement;
	useMid: HTMLButtonElement;
	useNatural: HTMLButtonElement;
	preview: HTMLElement;
	submit: HTMLButtonElement;
}

interface CurrentBoxOrder {
	accountNumber: string;
	expiration: SpxExpiration;
	legs: BoxLegs;
	width: number;
	quantity: number;
	price: number;
	order: TwMultiLegOrderRequest;
}

const DRY_RUN_DEBOUNCE_MS = 500;
const TARGET_DEBOUNCE_MS = 500;

const state = {
	tabId: null as number | null,
	accounts: [] as AccountExcessCash[],
	expirations: [] as SpxExpiration[],
	spot: null as number | null,
	quotes: new Map<string, OptionQuote>(),
	tickerQuotes: {} as TickerQuotes,
	pricing: { mid: null, natural: null } as BoxPricing
};

let els: BoxElements | null = null;
let dryRunTimer: number | undefined;
let targetTimer: number | undefined;
let dryRunSeq = 0;
let validatedOrder: { key: string; order: CurrentBoxOrder } | null = null;
let isSubmitting = false;

function orderKey(current: CurrentBoxOrder): string {
	return JSON.stringify({ accountNumber: current.accountNumber, order: current.order });
}

function invalidateValidation(): void {
	dryRunSeq += 1;
	validatedOrder = null;
	if (els) els.submit.disabled = true;
}

function renderBenchmarkYield(): void {
	if (!els) return;
	const ticker = els.benchmarkTicker.value || AUTO_INVEST_TICKER;
	const y = state.tickerQuotes[ticker]?.dividendYield ?? null;
	els.benchmark.textContent = formatPercent(y);
}

async function loadSavedBenchmarkTicker(): Promise<void> {
	if (!els) return;
	try {
		const result = await chrome.storage.sync.get(BOX_BENCHMARK_TICKER_STORAGE_KEY);
		const saved = result[BOX_BENCHMARK_TICKER_STORAGE_KEY];
		if (typeof saved === 'string' && (HOLDING_TICKERS as readonly string[]).includes(saved)) {
			els.benchmarkTicker.value = saved;
		}
	} catch {
		// Ignore storage errors
	}
}

function queryElements(): BoxElements | null {
	const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
	const found: BoxElements = {
		status: byId('box-status'),
		form: byId('box-form'),
		spot: byId('box-spot'),
		benchmark: byId('box-benchmark'),
		benchmarkTicker: byId('box-benchmark-ticker'),
		account: byId('box-account'),
		direction: byId('box-direction'),
		target: byId('box-target'),
		expiration: byId('box-expiration'),
		includeWeeklies: byId('box-include-weeklies'),
		lower: byId('box-lower'),
		upper: byId('box-upper'),
		qty: byId('box-qty'),
		autoStrikes: byId('box-auto-strikes'),
		summary: byId('box-summary'),
		price: byId('box-price'),
		rate: byId('box-rate'),
		tif: byId('box-tif'),
		useMid: byId('box-use-mid'),
		useNatural: byId('box-use-natural'),
		preview: byId('box-preview'),
		submit: byId('box-submit')
	};
	return Object.values(found).every(Boolean) ? found : null;
}

function setBoxStatus(message: string, isError = false): void {
	if (!els) return;
	els.status.textContent = message;
	els.status.className = isError ? 'status status-error' : 'status';
	els.form.classList.add('hidden');
}

function showForm(): void {
	if (!els) return;
	els.status.classList.add('hidden');
	els.form.classList.remove('hidden');
}

function renderPreviewMessage(message: string, variant: 'info' | 'error' | 'ok' = 'info'): void {
	if (!els) return;
	els.preview.innerHTML = '';
	els.preview.className =
		variant === 'error'
			? 'order-preview order-preview-error'
			: variant === 'ok'
				? 'order-preview order-preview-ok'
				: 'order-preview';
	els.preview.textContent = message;
}

function getDirection(): BoxDirection {
	return els?.direction.value === 'lend' ? 'lend' : 'borrow';
}

function expirationKey(exp: SpxExpiration): string {
	return `${exp.root}|${exp.date}`;
}

function getSelectedExpiration(): SpxExpiration | undefined {
	if (!els) return undefined;
	return state.expirations.find((e) => expirationKey(e) === els.expiration.value);
}

function getSelectedLegs(): BoxLegs | null {
	const exp = getSelectedExpiration();
	if (!els || !exp) return null;
	const lowerValue = Number.parseFloat(els.lower.value);
	const upperValue = Number.parseFloat(els.upper.value);
	const lower = exp.strikes.find((s) => s.strike === lowerValue);
	const upper = exp.strikes.find((s) => s.strike === upperValue);
	if (!lower || !upper || upper.strike <= lower.strike) return null;
	return { lower, upper };
}

function getQuantity(): number {
	const qty = Number.parseInt(els?.qty.value ?? '', 10);
	return Number.isFinite(qty) && qty > 0 ? qty : 0;
}

function getPrice(): number {
	const price = Number.parseFloat(els?.price.value ?? '');
	return Number.isFinite(price) ? price : 0;
}

function populateAccounts(): void {
	if (!els) return;
	const previous = els.account.value;
	els.account.innerHTML = '';
	for (const account of state.accounts) {
		const option = document.createElement('option');
		option.value = account.accountNumber;
		option.textContent = `${account.accountName} (${account.accountNumber}) · ${formatKnownCurrency(account.excessCashBalance)}`;
		els.account.appendChild(option);
	}
	if (previous && state.accounts.some((a) => a.accountNumber === previous)) {
		els.account.value = previous;
	}
}

function populateExpirations(): void {
	if (!els) return;
	const previous = els.expiration.value;
	const includeWeeklies = els.includeWeeklies.checked;
	const visible = state.expirations.filter(
		(e) => e.dte >= 1 && (includeWeeklies || e.root === BOX_PREFERRED_ROOT)
	);

	els.expiration.innerHTML = '';
	for (const exp of visible) {
		const option = document.createElement('option');
		option.value = expirationKey(exp);
		const details = [exp.root, exp.settlementType, exp.expirationType].filter(Boolean).join(' · ');
		option.textContent = `${exp.date} (${exp.dte}d) · ${details}`;
		els.expiration.appendChild(option);
	}

	if (visible.some((e) => expirationKey(e) === previous)) {
		els.expiration.value = previous;
		return;
	}

	const preferred =
		visible.find((e) => e.root === BOX_PREFERRED_ROOT && e.dte >= BOX_MIN_DTE) ??
		visible.find((e) => e.dte >= BOX_MIN_DTE) ??
		visible[0];
	if (preferred) {
		els.expiration.value = expirationKey(preferred);
	}
}

function populateStrikeSelects(exp: SpxExpiration): void {
	if (!els) return;
	const spot = state.spot;
	const strikes = spot === null ? exp.strikes : exp.strikes.filter((s) => isStrikeInRange(s.strike, spot));

	for (const select of [els.lower, els.upper]) {
		const previous = select.value;
		select.innerHTML = '';
		for (const s of strikes) {
			const option = document.createElement('option');
			option.value = String(s.strike);
			option.textContent = isRoundStrike(s.strike) ? `${s.strike} ★` : String(s.strike);
			select.appendChild(option);
		}
		if (strikes.some((s) => String(s.strike) === previous)) {
			select.value = previous;
		}
	}
}

function syncRateFromPrice(): void {
	const exp = getSelectedExpiration();
	const legs = getSelectedLegs();
	if (!els || !exp || !legs) return;
	const rate = impliedAnnualRate(getPrice(), legs.upper.strike - legs.lower.strike, exp.dte);
	els.rate.value = rate === null ? '' : (rate * 100).toFixed(2);
}

function syncPriceFromRate(): void {
	const exp = getSelectedExpiration();
	const legs = getSelectedLegs();
	if (!els || !exp || !legs) return;
	const ratePct = Number.parseFloat(els.rate.value);
	const price = priceForAnnualRate(ratePct / 100, legs.upper.strike - legs.lower.strike, exp.dte);
	if (price !== null) {
		els.price.value = price.toFixed(2);
	}
}

function setPrice(price: number): void {
	if (!els) return;
	els.price.value = roundToTick(price).toFixed(2);
	syncRateFromPrice();
}

function renderSummary(): void {
	if (!els) return;
	els.summary.innerHTML = '';

	const exp = getSelectedExpiration();
	const legs = getSelectedLegs();
	const qty = getQuantity();
	if (!exp || !legs || qty <= 0) return;

	const width = legs.upper.strike - legs.lower.strike;
	const faceValue = width * BOX_CONTRACT_MULTIPLIER * qty;
	const direction = getDirection();
	const rateLabel = direction === 'borrow' ? 'borrow rate' : 'lend yield';
	const { mid, natural } = state.pricing;
	const priceText = (value: number | null): string =>
		value === null ? 'Unavailable' : `${value.toFixed(2)} · ${formatPercent(impliedAnnualRate(value, width, exp.dte))} ${rateLabel}`;

	const strikesText = `${legs.lower.strike} / ${legs.upper.strike}`;
	const roundStrikes = isRoundStrike(legs.lower.strike) && isRoundStrike(legs.upper.strike);
	const bracketsSpot = state.spot !== null && legs.lower.strike < state.spot && state.spot < legs.upper.strike;

	els.summary.appendChild(createOrderDetailRow('Strikes', `${strikesText} (width ${width})`));
	els.summary.appendChild(createOrderDetailRow('Face Value at Expiry', formatCurrency(faceValue)));
	els.summary.appendChild(createOrderDetailRow('Contracts', `${qty * 4} (${qty} × 4 legs)`));
	els.summary.appendChild(createOrderDetailRow('Days to Expiry', `${exp.dte} (${exp.root} ${exp.settlementType})`));
	els.summary.appendChild(createOrderDetailRow('Mid', priceText(mid)));
	els.summary.appendChild(createOrderDetailRow('Natural', priceText(natural)));

	const price = getPrice();
	if (price > 0) {
		const cashNow = price * BOX_CONTRACT_MULTIPLIER * qty;
		els.summary.appendChild(
			createOrderDetailRow(direction === 'borrow' ? 'Cash Received Now' : 'Cash Paid Now', formatCurrency(cashNow))
		);
	}

	if (!roundStrikes) {
		els.summary.appendChild(createOrderDetailRow('Tip', 'Round (★) strikes usually quote tighter'));
	}
	if (!bracketsSpot) {
		els.summary.appendChild(createOrderDetailRow('Tip', 'Strikes should bracket SPX spot'));
	}
}

function buildCurrentOrder(): CurrentBoxOrder | null {
	if (!els) return null;
	const accountNumber = els.account.value;
	const expiration = getSelectedExpiration();
	const legs = getSelectedLegs();
	const quantity = getQuantity();
	const price = getPrice();
	if (!accountNumber || !expiration || !legs || quantity <= 0 || !(price > 0)) return null;

	const width = legs.upper.strike - legs.lower.strike;
	if (price >= width) return null;

	const order = buildBoxOrder(
		getDirection(),
		legs,
		quantity,
		price,
		els.tif.value as TwTimeInForce,
		BOX_ORDER_TAG
	);
	return { accountNumber, expiration, legs, width, quantity, price, order };
}

async function runDryRun(): Promise<boolean> {
	if (!els || isSubmitting) return false;
	invalidateValidation();
	const seq = dryRunSeq;

	const current = buildCurrentOrder();
	if (!current || state.tabId === null) {
		renderPreviewMessage('Pick strikes, a quantity and a limit price below the strike width.', 'error');
		return false;
	}
	const key = orderKey(current);

	els.preview.classList.add('order-preview-loading');
	try {
		const result = await dryRunBoxOrder(createTabTwPost(state.tabId), current.accountNumber, current.order);
		const latest = buildCurrentOrder();
		if (seq !== dryRunSeq || isSubmitting || !latest || orderKey(latest) !== key) return false;

		const feesRaw = result.data?.['fee-calculation']?.['total-fees'];
		const parsedFees = feesRaw ? Math.abs(Number.parseFloat(feesRaw)) : 0;
		const fees = Number.isFinite(parsedFees) ? parsedFees : 0;
		const bpRaw = result.data?.['buying-power-effect']?.['change-in-buying-power'];
		const direction = getDirection();
		const effectiveRate = effectiveAnnualRate(
			current.price,
			fees,
			current.width,
			current.quantity,
			current.expiration.dte,
			direction
		);

		els.preview.innerHTML = '';
		els.preview.className = 'order-preview';

		const details = document.createElement('div');
		details.className = 'order-details';
		for (const leg of current.order.legs) {
			details.appendChild(createOrderDetailRow(leg.action, `${leg.quantity} × ${leg.symbol}`));
		}
		details.appendChild(
			createOrderDetailRow(
				'Limit',
				`${current.price.toFixed(2)} ${current.order['price-effect']}`,
				current.order['time-in-force'],
				'order-detail-label'
			)
		);
		details.appendChild(createOrderDetailRow('Est. Fees', formatCurrency(fees)));
		details.appendChild(
			createOrderDetailRow(
				direction === 'borrow' ? 'Borrow Rate incl. Fees' : 'Lend Yield incl. Fees',
				formatPercent(effectiveRate)
			)
		);
		if (bpRaw !== undefined) {
			const bpNum = Math.abs(Number.parseFloat(bpRaw));
			details.appendChild(
				createOrderDetailRow('Estimated BP Effect', Number.isFinite(bpNum) ? formatCurrency(bpNum) : bpRaw)
			);
		}
		els.preview.appendChild(details);

		for (const warning of result.data?.warnings ?? []) {
			if (!warning.message) continue;
			const warnBox = document.createElement('div');
			warnBox.className = 'order-warning-box';
			warnBox.textContent = `! ${warning.message}`;
			els.preview.appendChild(warnBox);
		}

		if (hasBlockingWarnings(result)) return false;

		validatedOrder = { key, order: current };
		els.submit.disabled = false;
		return true;
	} catch (error) {
		if (seq !== dryRunSeq) return false;
		renderPreviewMessage(error instanceof Error ? error.message : 'Dry-run failed.', 'error');
		return false;
	}
}

function scheduleDryRun(): void {
	if (!els) return;
	invalidateValidation();
	window.clearTimeout(dryRunTimer);
	dryRunTimer = window.setTimeout(() => {
		void runDryRun();
	}, DRY_RUN_DEBOUNCE_MS);
}

async function refreshQuotes(resetPrice: boolean): Promise<void> {
	const legs = getSelectedLegs();
	if (!legs || state.tabId === null) {
		state.pricing = { mid: null, natural: null };
		renderSummary();
		return;
	}

	try {
		state.quotes = await fetchOptionQuotes(createTabTwGet(state.tabId), [
			legs.lower.call,
			legs.upper.call,
			legs.lower.put,
			legs.upper.put
		]);
	} catch (error) {
		renderPreviewMessage(error instanceof Error ? error.message : 'Failed to load option quotes.', 'error');
		return;
	}

	state.pricing = computeBoxPricing(legs, state.quotes, getDirection());
	if (resetPrice && state.pricing.mid !== null) {
		setPrice(state.pricing.mid);
	} else {
		syncRateFromPrice();
	}
	renderSummary();
	scheduleDryRun();
}

function autoSelectStrikes(): void {
	const exp = getSelectedExpiration();
	if (!els || !exp || state.spot === null) return;

	populateStrikeSelects(exp);
	const selection = selectBoxStrikes(exp, state.spot, Number.parseFloat(els.target.value));
	if (!selection) {
		renderPreviewMessage('No round-strike box found for this expiration. Pick strikes manually.', 'error');
		return;
	}

	els.lower.value = String(selection.lower.strike);
	els.upper.value = String(selection.upper.strike);
	els.qty.value = String(selection.quantity);
	void refreshQuotes(true);
}

export async function loadBoxTab(): Promise<void> {
	if (!els) return;
	setBoxStatus('Loading SPX option chain...');

	try {
		if (!(await hasPrivacyConsent())) {
			setBoxStatus('Review and accept the privacy disclosure to load brokerage data.');
			return;
		}
		const tabId = await findTastytradeTabId();
		if (tabId === null) {
			setBoxStatus('Open my.tastytrade.com and log in.');
			return;
		}
		state.tabId = tabId;

		const twGet = createTabTwGet(tabId);
		const [accounts, expirations, spot, tickerQuotes] = await Promise.all([
			fetchAllAccountExcessCash(twGet),
			fetchSpxExpirations(twGet),
			fetchSpxSpot(twGet),
			fetchTickerQuotes(twGet, HOLDING_TICKERS)
		]);
		state.accounts = accounts;
		state.expirations = expirations;
		state.spot = spot;
		state.tickerQuotes = tickerQuotes;

		els.spot.textContent = spot === null ? '--' : spot.toFixed(2);
		await loadSavedBenchmarkTicker();
		renderBenchmarkYield();

		if (accounts.length === 0) {
			setBoxStatus('No open accounts found.');
			return;
		}
		if (expirations.length === 0 || spot === null) {
			setBoxStatus('SPX option chain unavailable.', true);
			return;
		}

		populateAccounts();
		populateExpirations();
		showForm();

		const exp = getSelectedExpiration();
		if (exp) populateStrikeSelects(exp);
		if (getSelectedLegs() && getQuantity() > 0) {
			void refreshQuotes(!els.price.value);
		} else {
			autoSelectStrikes();
		}
	} catch (error) {
		if (error instanceof TwAuthError) {
			setBoxStatus('Session expired. Log in to my.tastytrade.com.', true);
		} else if (isMissingReceiverError(error)) {
			setBoxStatus('Reload the tastytrade tab and try again.', true);
		} else {
			setBoxStatus(error instanceof Error ? error.message : 'Failed to load SPX data.', true);
		}
	}
}

async function submitOrder(): Promise<void> {
	if (!els || isSubmitting || state.tabId === null) return;
	const snapshot = validatedOrder;
	const formOrder = buildCurrentOrder();
	if (!snapshot || !formOrder || orderKey(formOrder) !== snapshot.key) {
		renderPreviewMessage('Order changed since the preview. Re-validating...', 'error');
		scheduleDryRun();
		return;
	}

	isSubmitting = true;
	invalidateValidation();
	window.clearTimeout(dryRunTimer);
	const { accountNumber, order } = snapshot.order;
	const twPost = createTabTwPost(state.tabId);
	renderPreviewMessage('Re-checking and submitting box order...');
	try {
		const recheck = await dryRunBoxOrder(twPost, accountNumber, order);
		if (hasBlockingWarnings(recheck)) {
			renderPreviewMessage('Dry-run now returns warnings. Order not submitted; review and try again.', 'error');
			return;
		}
		const res = await submitBoxOrder(twPost, accountNumber, order);
		const confirmed = parseConfirmedSubmit(res);
		if (!confirmed) {
			renderPreviewMessage('Broker did not confirm an order ID. Status is unknown; do not resubmit until reconciled.', 'error');
			return;
		}
		renderPreviewMessage(`Order #${confirmed.orderId} (${confirmed.status})`, 'ok');
	} catch (error) {
		renderPreviewMessage(error instanceof Error ? error.message : 'Order submission failed.', 'error');
	} finally {
		isSubmitting = false;
	}
}

export function initBoxTab(): void {
	els = queryElements();
	if (!els) return;
	const ui = els;

	ui.target.value = String(BOX_DEFAULT_TARGET_FACE);

	ui.account.addEventListener('change', scheduleDryRun);
	ui.direction.addEventListener('change', () => {
		void refreshQuotes(true);
	});
	ui.target.addEventListener('input', () => {
		window.clearTimeout(targetTimer);
		targetTimer = window.setTimeout(autoSelectStrikes, TARGET_DEBOUNCE_MS);
	});
	ui.expiration.addEventListener('change', autoSelectStrikes);
	ui.includeWeeklies.addEventListener('change', () => {
		populateExpirations();
		autoSelectStrikes();
	});
	ui.lower.addEventListener('change', () => {
		void refreshQuotes(true);
	});
	ui.upper.addEventListener('change', () => {
		void refreshQuotes(true);
	});
	ui.qty.addEventListener('input', () => {
		renderSummary();
		scheduleDryRun();
	});
	ui.autoStrikes.addEventListener('click', autoSelectStrikes);
	ui.price.addEventListener('input', () => {
		syncRateFromPrice();
		renderSummary();
		scheduleDryRun();
	});
	ui.rate.addEventListener('input', () => {
		syncPriceFromRate();
		renderSummary();
		scheduleDryRun();
	});
	ui.tif.addEventListener('change', scheduleDryRun);
	ui.useMid.addEventListener('click', () => {
		if (state.pricing.mid === null) return;
		setPrice(state.pricing.mid);
		renderSummary();
		scheduleDryRun();
	});
	ui.useNatural.addEventListener('click', () => {
		if (state.pricing.natural === null) return;
		setPrice(state.pricing.natural);
		renderSummary();
		scheduleDryRun();
	});
	ui.benchmarkTicker.addEventListener('change', () => {
		const ticker = ui.benchmarkTicker.value;
		renderBenchmarkYield();
		void chrome.storage.sync.set({ [BOX_BENCHMARK_TICKER_STORAGE_KEY]: ticker }).catch(() => {
			// Ignore storage errors
		});
	});
	ui.submit.addEventListener('click', () => {
		void submitOrder();
	});
}
