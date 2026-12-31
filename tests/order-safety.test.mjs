import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import vm from 'node:vm';
import { dist, importDist } from './helpers.mjs';

const { parseConfirmedSubmit, validateDryRunResponse, validateMultiLegOrderBody, TwSchemaError } =
	await importDist('helpers/tw-validate.js');
const { createTabTwPost, isBrokerRejection } = await importDist('helpers/tw-api.js');

const validDryRun = {
	data: {
		'buying-power-effect': { 'change-in-buying-power': '2000' },
		'fee-calculation': { 'total-fees': '6.88' },
		warnings: []
	}
};

const validBoxOrder = {
	'order-type': 'Limit',
	'time-in-force': 'Day',
	price: '992.60',
	'price-effect': 'Debit',
	legs: [
		{ 'instrument-type': 'Equity Option', symbol: 'SPX   270219C07000000', quantity: 1, action: 'Buy to Open' },
		{ 'instrument-type': 'Equity Option', symbol: 'SPX   270219C08000000', quantity: 1, action: 'Sell to Open' },
		{ 'instrument-type': 'Equity Option', symbol: 'SPX   270219P08000000', quantity: 1, action: 'Buy to Open' },
		{ 'instrument-type': 'Equity Option', symbol: 'SPX   270219P07000000', quantity: 1, action: 'Sell to Open' }
	]
};

describe('order safety', () => {
	it('accepts a complete dry-run and rejects missing schema fields', () => {
		const parsed = validateDryRunResponse(validDryRun);
		assert.equal(parsed.buyingPowerChange, 2000);
		assert.equal(parsed.totalFees, 6.88);
		assert.throws(() => validateDryRunResponse({}), TwSchemaError);
		assert.throws(() => validateDryRunResponse({ data: {} }), TwSchemaError);
		assert.throws(
			() =>
				validateDryRunResponse({
					data: {
						'buying-power-effect': { 'change-in-buying-power': '2000' },
						'fee-calculation': { 'total-fees': '6.88' }
					}
				}),
			TwSchemaError
		);
	});

	it('treats a missing broker order ID as unconfirmed', () => {
		assert.deepEqual(parseConfirmedSubmit({ data: { order: { id: '123', status: 'Received' } } }), {
			orderId: '123',
			status: 'Received'
		});
		assert.equal(parseConfirmedSubmit({ data: {} }), null);
		assert.equal(parseConfirmedSubmit({ data: { order: { status: 'Received' } } }), null);
	});

	it('validates multi-leg order bodies', () => {
		assert.doesNotThrow(() => validateMultiLegOrderBody(validBoxOrder));
		assert.throws(() => validateMultiLegOrderBody({ ...validBoxOrder, legs: [] }), TwSchemaError);
		assert.throws(
			() =>
				validateMultiLegOrderBody({
					...validBoxOrder,
					legs: [{ 'instrument-type': 'Equity Option', symbol: 'SPX', quantity: 0, action: 'Buy to Open' }]
				}),
			TwSchemaError
		);
	});
});

describe('failed submits', () => {
	async function failureFor(response) {
		globalThis.chrome = { tabs: { sendMessage: async () => response } };
		return createTabTwPost(1)('/accounts/ABC/orders', {}).catch((error) => error);
	}

	it('counts an explicit refusal as a rejection', async () => {
		for (const status of [400, 401, 403, 404, 422, 429]) {
			assert.equal(isBrokerRejection(await failureFor({ ok: false, status })), true, String(status));
		}
	});

	it('treats every other failure as an unknown outcome', async () => {
		for (const status of [0, 408, 500, 502, 503, 504]) {
			assert.equal(isBrokerRejection(await failureFor({ ok: false, status })), false, String(status));
		}
		assert.equal(isBrokerRejection(await failureFor(undefined)), false);
	});
});

describe('content-script API allowlists', () => {
	const sender = { id: 'ext-id', url: 'chrome-extension://ext-id/popup.html' };
	let listener;

	it('loads the content script', async () => {
		globalThis.chrome = {
			runtime: {
				id: 'ext-id',
				onMessage: {
					addListener(fn) {
						listener = fn;
					}
				}
			}
		};
		globalThis.fetch = async () => ({
			ok: true,
			status: 200,
			redirected: false,
			json: async () => ({ data: {} })
		});
		const source = await readFile(resolve(dist, 'content.js'), 'utf8');
		vm.runInThisContext(source, { filename: 'content.js' });
		assert.equal(typeof listener, 'function');
	});

	function send(request, requestSender = sender) {
		return new Promise((resolve) => {
			const async = listener(request, requestSender, resolve);
			if (async === false) {
				// Unauthorized or invalid requests still call sendResponse synchronously.
			}
		});
	}

	it('allows documented GET, POST, and DELETE paths', async () => {
		assert.equal((await send({ type: 'TW_API_GET', path: '/accounts/ABC/orders/live' })).ok, true);
		assert.equal((await send({ type: 'TW_API_GET', path: '/accounts/ABC/positions' })).ok, true);
		assert.equal(
			(await send({ type: 'TW_API_POST', path: '/accounts/ABC/orders/dry-run', body: validBoxOrder })).ok,
			true
		);
		assert.equal((await send({ type: 'TW_API_DELETE', path: '/accounts/ABC/orders/123' })).ok, true);
	});

	it('rejects undocumented paths, query keys, and methods', async () => {
		assert.equal((await send({ type: 'TW_API_GET', path: '/sessions' })).error, 'GET path is not allowed');
		assert.equal(
			(await send({ type: 'TW_API_GET', path: '/accounts/ABC/orders/live?foo=1' })).error,
			'GET path is not allowed'
		);
		assert.equal((await send({ type: 'TW_API_GET', path: '/accounts/ABC/../orders/live' })).error, 'Invalid API path');
		assert.equal(
			(await send({ type: 'TW_API_POST', path: '/accounts/ABC/orders?x=1', body: validBoxOrder })).error,
			'POST path is not allowed'
		);
		assert.equal(
			(await send({ type: 'TW_API_DELETE', path: '/accounts/ABC/orders/123', body: {} })).error,
			'DELETE must not include a body'
		);
		assert.equal((await send({ type: 'TW_API_GET', path: '/customers/me/accounts' }, { id: 'other' })).error, 'Unauthorized sender');
	});
});
