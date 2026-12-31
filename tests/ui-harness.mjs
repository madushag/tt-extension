// Loads the real popup.html and popup.js in jsdom against an in-memory broker.
// No real browser, network request, or order is involved.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { dist, distUrl, makeStore } from './helpers.mjs';

export const ACCOUNT = 'TEST-ACCOUNT';

/** A broker response standing for an error instead of an order. */
export const failed = (status, error = 'Mock failure') => ({ failure: { ok: false, status, error } });

const strikes = [6500, 7000, 7500, 8000, 8500];
const occ = (right, strike) => `SPX   270617${right}${String(strike * 1000).padStart(8, '0')}`;
// Premiums that make the 7000/8000 lend box worth 980.00 at mid.
const premiums = { C7000: 600, C8000: 100, P8000: 600, P7000: 120 };

function optionQuotes(path) {
	const symbols = new URLSearchParams(path.split('?')[1]).get('equity-option').split(',');
	return symbols.map((symbol) => {
		const value = premiums[`${symbol.slice(-9, -8)}${Number(symbol.slice(-8)) / 1000}`] ?? 50;
		return { symbol, bid: String(value - 1), ask: String(value + 1), mid: String(value) };
	});
}

export async function startPopup() {
	const html = await readFile(resolve(dist, 'popup.html'), 'utf8');
	const { window } = new JSDOM(html, { url: 'https://extension.test/popup.html' });
	await new Promise((done) => window.addEventListener('load', done));
	const { document } = window;

	const globals = [
		'document',
		'location',
		'Node',
		'HTMLElement',
		'HTMLInputElement',
		'HTMLButtonElement',
		'HTMLAnchorElement',
		'SVGElement',
		'MutationObserver'
	];
	globalThis.window = window;
	for (const name of globals) globalThis[name] = window[name];

	const local = {};
	const requests = [];
	const messages = [];
	const broker = {};
	let activity = 0;
	const touch = () => {
		activity += 1;
	};

	/** Restores the broker and storage to one funded account with nothing outstanding. */
	function reset() {
		for (const key of Object.keys(local)) delete local[key];
		Object.assign(local, {
			privacyConsent: { granted: true, policyVersion: 1, grantedAt: Date.now() },
			whatsNewSeenVersion: '1.0.0'
		});
		for (const key of Object.keys(broker)) delete broker[key];
		broker.nextId = 1;
		requests.length = 0;
		messages.length = 0;
	}
	reset();

	const ok = (body) => ({ ok: true, status: 200, body: structuredClone(body) });
	const items = (list) => ok({ data: { items: list } });

	function respond({ type, path, body }) {
		if (type === 'TW_API_GET') {
			if (path === '/customers/me/accounts') {
				return items([{ account: { 'account-number': ACCOUNT, nickname: 'TEST ONLY' } }]);
			}
			if (path.endsWith('/balances')) {
				return ok({
					data: {
						'cash-balance': '2500',
						'futures-overnight-margin-requirement': '0',
						'cryptocurrency-margin-requirement': '0'
					}
				});
			}
			if (path.startsWith('/preferences')) return ok({ data: {} });
			if (path.startsWith('/market-data/by-type?equity=')) {
				return items(
					['BIL', 'SGOV', 'VBIL'].map((symbol) => ({
						symbol,
						mark: '100',
						bid: '99.99',
						ask: '100.01',
						'updated-at': new Date().toISOString()
					}))
				);
			}
			if (path.startsWith('/market-data/by-type?index=')) return items([{ symbol: 'SPX', mark: '7400' }]);
			if (path.startsWith('/market-data/by-type?equity-option=')) return items(optionQuotes(path));
			if (path.startsWith('/option-chains/')) {
				return items([
					{
						'root-symbol': 'SPX',
						expirations: [
							{
								'expiration-date': '2027-06-17',
								'days-to-expiration': 169,
								'expiration-type': 'Regular',
								'settlement-type': 'AM',
								strikes: strikes.map((strike) => ({
									'strike-price': strike,
									call: occ('C', strike),
									put: occ('P', strike)
								}))
							}
						]
					}
				]);
			}
			// Positions, live and historical orders, metrics and dividends are all empty.
			return items([]);
		}
		if (type === 'TW_API_POST' && path.endsWith('/orders/dry-run')) {
			const override = broker.onDryRun?.(body);
			return (
				override?.failure ??
				ok({
					data: {
						'buying-power-effect': { 'change-in-buying-power': '100', 'change-in-buying-power-effect': 'Debit' },
						'fee-calculation': { 'total-fees': '0' },
						warnings: []
					}
				})
			);
		}
		if (type === 'TW_API_POST' && path.endsWith('/orders')) {
			const override = broker.onSubmit?.(body);
			if (override) return override.failure ?? ok(override);
			return ok({ data: { order: { id: `ORDER-${broker.nextId++}`, status: 'Received' } } });
		}
		throw new Error(`Unexpected mock request: ${type} ${path}`);
	}

	globalThis.chrome = {
		storage: {
			local: makeStore(local, touch),
			sync: makeStore({}, touch),
			onChanged: { addListener() {} }
		},
		runtime: {
			// A store build, so diagnostic logging stays off.
			getManifest: () => ({ version: '1.0.0', update_url: 'https://example.invalid' }),
			async sendMessage(message) {
				touch();
				messages.push(message);
				return { ok: true };
			},
			onMessage: { addListener() {} }
		},
		tabs: {
			async getCurrent() {
				return undefined;
			},
			async query() {
				return [{ id: 1, active: true, url: 'https://my.tastytrade.com/' }];
			},
			async sendMessage(_tabId, request) {
				touch();
				requests.push(structuredClone(request));
				return respond(request);
			}
		}
	};
	// The Treasury curve is the one request the UI makes itself.
	globalThis.fetch = async () => ({ ok: false });

	const pause = (ms) => new Promise((done) => setTimeout(done, ms));

	/** Waits until the UI stops calling Chrome for longer than the dry-run debounce. */
	async function settle() {
		let seen = -1;
		for (let i = 0; i < 20; i += 1) {
			if (activity === seen) return;
			seen = activity;
			await pause(650);
		}
		throw new Error('The popup did not settle');
	}

	async function waitFor(check, what) {
		for (let i = 0; i < 800; i += 1) {
			const result = check();
			if (result) return result;
			await pause(10);
		}
		throw new Error(`Timed out waiting for ${what}`);
	}

	await import(distUrl('popup.js'));
	document.dispatchEvent(new window.Event('DOMContentLoaded'));
	await settle();

	return {
		window,
		document,
		broker,
		local,
		messages,
		reset,
		settle,
		waitFor,
		get submits() {
			return requests.filter((r) => r.type === 'TW_API_POST' && r.path.endsWith('/orders')).map((r) => r.body);
		},
		/** Sets a form control the way a user edit would. */
		edit(element, value, event = 'input') {
			element.value = value;
			element.dispatchEvent(new window.Event(event, { bubbles: true }));
		},
		close: () => window.close()
	};
}
