import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { before, beforeEach, describe, it } from 'node:test';
import vm from 'node:vm';
import { dist, importDist } from './helpers.mjs';

const EXTENSION_ID = 'ext-id';
const worker = { id: EXTENSION_ID, url: `chrome-extension://${EXTENSION_ID}/service-worker.js` };
const tab = { url: 'https://my.tastytrade.com/app.html' };

let listener;
const fetched = [];
const responses = [];

function send(request, sender = worker) {
	return new Promise((done) => {
		listener(request, sender, (response) => {
			responses.push({ request, response });
			done(response);
		});
	});
}

function brokerBody(url, method) {
	const path = url.pathname;
	if (path === '/customers/me/accounts') return { data: { items: [{ account: { 'account-number': 'ABC' } }] } };
	if (path.endsWith('/balances')) return { data: { 'cash-balance': '1' } };
	if (path.endsWith('/orders/dry-run')) {
		return {
			data: {
				'buying-power-effect': { 'change-in-buying-power': '1' },
				'fee-calculation': { 'total-fees': '0' },
				warnings: []
			}
		};
	}
	if (method !== 'GET') return { data: {} };
	return { data: { items: [] } };
}

before(async () => {
	globalThis.chrome = {
		runtime: { id: EXTENSION_ID, onMessage: { addListener: (fn) => (listener = fn) } },
		tabs: { sendMessage: (_tabId, request) => send(request) }
	};
	globalThis.fetch = async (href, init) => {
		const url = new URL(href);
		fetched.push({ url, init });
		return { ok: true, status: 200, redirected: false, json: async () => brokerBody(url, init.method) };
	};
	vm.runInThisContext(await readFile(resolve(dist, 'content.js'), 'utf8'), { filename: 'content.js' });
});

beforeEach(() => {
	fetched.length = 0;
	responses.length = 0;
});

const leg = { 'instrument-type': 'Equity', symbol: 'VBIL', quantity: 1, action: 'Buy to Open' };
const validOrder = {
	'order-type': 'Limit',
	'time-in-force': 'Day',
	'price-effect': 'Debit',
	price: '100.00',
	legs: [leg]
};

describe('content-script order body validation', () => {
	const post = (body) => send({ type: 'TW_API_POST', path: '/accounts/ABC/orders', body });
	const withLeg = (changes) => ({ ...validOrder, legs: [{ ...leg, ...changes }] });

	it('forwards a valid order unchanged', async () => {
		assert.equal((await post(validOrder)).ok, true);
		assert.deepEqual(JSON.parse(fetched[0].init.body), validOrder);
		assert.equal(fetched[0].init.method, 'POST');
		assert.equal(fetched[0].init.credentials, 'include');
		assert.equal(fetched[0].init.redirect, 'error');
		assert.equal(fetched[0].init.headers['x-tastyworks-csrf'], '1');
	});

	const invalid = [
		['a missing body', undefined, 'Order body is missing'],
		['an array body', [validOrder], 'Order body is missing'],
		['an extra field', { ...validOrder, 'stop-trigger': '1' }, 'Unexpected order field'],
		['no order type', { ...validOrder, 'order-type': undefined }, 'Order type is invalid'],
		['an unknown price effect', { ...validOrder, 'price-effect': 'None' }, 'Price effect is invalid'],
		['no legs', { ...validOrder, legs: [] }, 'Order legs are missing'],
		['a malformed leg', { ...validOrder, legs: [null] }, 'Order leg is malformed'],
		['a futures leg', withLeg({ 'instrument-type': 'Future' }), 'Unsupported instrument'],
		['an empty symbol', withLeg({ symbol: '' }), 'Order symbol is invalid'],
		['an empty action', withLeg({ action: '' }), 'Order action is invalid'],
		['a zero quantity', withLeg({ quantity: 0 }), 'Order quantity is invalid'],
		['a negative quantity', withLeg({ quantity: -1 }), 'Order quantity is invalid'],
		['a text quantity', withLeg({ quantity: '1' }), 'Order quantity is invalid'],
		['a limit order without a price', { ...validOrder, price: undefined }, 'Limit price is invalid'],
		['a zero limit price', { ...validOrder, price: '0' }, 'Limit price is invalid'],
		['a non-text source', { ...validOrder, source: 7 }, 'Order source is invalid']
	];

	for (const [what, body, error] of invalid) {
		it(`rejects ${what} without calling the broker`, async () => {
			const response = await post(body);
			assert.equal(response.ok, false);
			assert.equal(response.error, error);
			assert.equal(fetched.length, 0);
		});
	}
});

describe('content-script sender checks', () => {
	const request = { type: 'TW_API_GET', path: '/customers/me/accounts' };

	it('accepts the extension iframe embedded in tastytrade', async () => {
		const response = await send(request, {
			id: EXTENSION_ID,
			url: `chrome-extension://${EXTENSION_ID}/popup.html?mode=embedded`,
			tab,
			frameId: 3
		});
		assert.equal(response.ok, true);
	});

	const untrusted = [
		['another extension', { id: 'other' }],
		['a web page', { id: EXTENSION_ID, url: 'https://example.com/' }],
		['a tab outside tastytrade', { id: EXTENSION_ID, tab: { url: 'https://example.com/' } }],
		['a subframe with no extension URL', { id: EXTENSION_ID, tab, frameId: 3 }],
		['a malformed sender URL', { id: EXTENSION_ID, url: 'not a url' }]
	];

	for (const [who, sender] of untrusted) {
		it(`rejects ${who} without calling the broker`, async () => {
			assert.equal((await send(request, sender)).error, 'Unauthorized sender');
			assert.equal(fetched.length, 0);
		});
	}

	it('rejects paths that leave the broker API', async () => {
		for (const path of ['//example.com/x', 'https://example.com/x', '/accounts/%2e%2e/orders', '/a\\b']) {
			assert.equal((await send({ type: 'TW_API_GET', path })).error, 'Invalid API path', path);
		}
		assert.equal(fetched.length, 0);
	});
});

// The other tests mock the content script away, so this is the check that every request
// the extension builds is one the content script lets through.
describe('content-script allowlist matches the app', () => {
	it('allows every broker request the helpers build', async () => {
		const api = await importDist('helpers/tw-api.js');
		const box = await importDist('helpers/box-api.js');
		const icons = await importDist('helpers/account-icon.js');
		const { AUTO_ORDER_TAG, BOX_ORDER_TAG, DEFAULT_CASH_TICKERS, MANUAL_ORDER_TAG } =
			await importDist('helpers/constants.js');

		const get = api.createTabTwGet(1);
		const post = api.createTabTwPost(1);
		const remove = api.createTabTwDelete(1);
		const account = { accountNumber: '5WX00000', accountName: 'Test' };
		const symbol = 'SPX   270219C07000000';
		const strike = { strike: 7000, call: symbol, put: 'SPX   270219P07000000' };
		const equity = [account.accountNumber, 'VBIL', 1];
		const boxOrder = (direction) =>
			box.buildBoxOrder(direction, { lower: strike, upper: strike }, 1, 990, 'Day', BOX_ORDER_TAG);

		const calls = {
			fetchAccountNumbers: () => api.fetchAccountNumbers(get),
			fetchAllAccountExcessCash: () => api.fetchAllAccountExcessCash(get),
			fetchSingleAccountExcessCash: () => api.fetchSingleAccountExcessCash(get, account.accountNumber, 'Test'),
			fetchSymbolPositions: () => api.fetchSymbolPositions(get, [account], DEFAULT_CASH_TICKERS, { strict: true }),
			fetchTickerQuotes: () => api.fetchTickerQuotes(get, DEFAULT_CASH_TICKERS, { strict: true }),
			fetchAccountDividends: () => api.fetchAccountDividends(get, [account], DEFAULT_CASH_TICKERS),
			fetchTodayFilledOrders: () => api.fetchTodayFilledOrders(get, [account]),
			fetchAllLiveOrders: () => api.fetchAllLiveOrders(get, [account], { strict: true }),
			fetchAccountOrderSnapshot: () =>
				api.fetchAccountOrderSnapshot(get, account.accountNumber, '123', '2026-12-22'),
			cancelOrder: () => api.cancelOrder(remove, account.accountNumber, '123'),
			dryRunEquityOrder: () =>
				api.dryRunEquityOrder(post, ...equity, 'Buy to Open', 'Limit', 'Day', 100, AUTO_ORDER_TAG),
			submitEquityOrder: () =>
				api.submitEquityOrder(post, ...equity, 'Sell to Close', 'Limit', 'GTC', 100, MANUAL_ORDER_TAG),
			fetchAccountIconColors: () => icons.fetchAccountIconColors(get),
			fetchSpxExpirations: () => box.fetchSpxExpirations(get),
			fetchSpxSpot: () => box.fetchSpxSpot(get),
			fetchOptionQuotes: () => box.fetchOptionQuotes(get, [strike.call, strike.put]),
			fetchSpxOptionPositions: () => box.fetchSpxOptionPositions(get, [account]),
			dryRunBoxOrder: () => box.dryRunBoxOrder(post, account.accountNumber, boxOrder('lend')),
			submitBoxOrder: () => box.submitBoxOrder(post, account.accountNumber, boxOrder('borrow'))
		};

		// A new request function, in any helper module, has to be added above.
		const notBrokerRequests = ['dryRunFees', 'fetchTreasuryCurve'];
		const requestFunctions = [];
		for (const file of await readdir(resolve(dist, 'helpers'))) {
			const names = Object.keys(await importDist(`helpers/${file}`));
			requestFunctions.push(
				...names.filter((name) => /^(fetch|submit|dryRun|cancel)/.test(name) && !notBrokerRequests.includes(name))
			);
		}
		assert.deepEqual(Object.keys(calls).sort(), requestFunctions.sort());

		for (const [name, call] of Object.entries(calls)) {
			fetched.length = 0;
			responses.length = 0;
			await call();
			assert.ok(fetched.length > 0, `${name} sent no request`);
			// Some callers swallow errors, so check what the content script answered.
			for (const { request, response } of responses) {
				assert.equal(response.ok, true, `${name}: ${request.path} was rejected: ${response.error}`);
			}
		}
	});
});
