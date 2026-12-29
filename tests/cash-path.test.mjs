import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { importDist } from './helpers.mjs';

const { computeAutoTradeProposal, fetchAllLiveOrders, quoteIsFresh, quoteSpreadAcceptable } =
	await importDist('helpers/tw-api.js');

const account = {
	accountNumber: 'ABC',
	accountName: 'Test',
	cashBalance: 3000,
	futuresOvernightMargin: 0,
	cryptoMargin: 0,
	excessCashBalance: 3000,
	balancesKnown: true
};

describe('cash path', () => {
	it('sizes a buy from excess cash, cushion, mid, and notional cap', () => {
		const proposal = computeAutoTradeProposal(
			account,
			{ VBIL: { price: 100, bid: 99.99, mid: 100, ask: 100.01, dividendYield: null, updatedAt: Date.now(), tradingHalted: false } },
			'VBIL',
			[],
			500,
			1000,
			25000
		);
		assert.equal(proposal?.action, 'Buy to Open');
		assert.equal(proposal?.symbol, 'VBIL');
		assert.equal(proposal?.limitPrice, 100);
		assert.equal(proposal?.quantity, 24);
	});

	it('buys above the cash cushion once one share is affordable', () => {
		const quotes = {
			VBIL: { price: 75.52, bid: 75.52, mid: 75.525, ask: 75.53, dividendYield: null, updatedAt: Date.now(), tradingHalted: false }
		};
		const propose = (excessCashBalance, cushion = 500) =>
			computeAutoTradeProposal({ ...account, excessCashBalance }, quotes, 'VBIL', [], cushion);
		assert.equal(propose(636.11)?.quantity, 1);
		assert.equal(propose(550), null);
		assert.equal(propose(500), null);
		assert.equal(propose(636.11, 600), null);
	});

	it('returns null when balances are unknown or the ask is missing', () => {
		assert.equal(computeAutoTradeProposal({ ...account, balancesKnown: false }, {}), null);
		assert.equal(
			computeAutoTradeProposal(account, {
				VBIL: { price: 100, bid: 99.99, mid: 100, ask: null, dividendYield: null, updatedAt: Date.now(), tradingHalted: false }
			}),
			null
		);
	});

	it('gates quotes by freshness and spread', () => {
		const now = Date.now();
		assert.equal(quoteIsFresh(now, now), true);
		assert.equal(quoteIsFresh(now - 16 * 60 * 1000, now), false);
		assert.equal(quoteSpreadAcceptable(99.5, 100.5), true);
		assert.equal(quoteSpreadAcceptable(90, 110), false);
		assert.equal(quoteSpreadAcceptable(null, 100), false);
	});

	it('parses multi-leg live orders and keeps every leg', async () => {
		const orders = await fetchAllLiveOrders(
			async () => ({
				data: {
					items: [
						{
							id: 'BOX-9',
							status: 'Live',
							price: '992.60',
							'order-type': 'Limit',
							'time-in-force': 'Day',
							legs: [
								{ symbol: 'SPX   270219C07000000', action: 'Buy to Open', quantity: '1' },
								{ symbol: 'SPX   270219C08000000', action: 'Sell to Open', quantity: '1' },
								{ symbol: 'SPX   270219P08000000', action: 'Buy to Open', quantity: '1' },
								{ symbol: 'SPX   270219P07000000', action: 'Sell to Open', quantity: '1' }
							]
						}
					]
				}
			}),
			[account]
		);
		assert.equal(orders.length, 1);
		assert.equal(orders[0].legs.length, 4);
		assert.equal(orders[0].supportedCancel, false);
		assert.equal(orders[0].price, '992.60');
	});
});
