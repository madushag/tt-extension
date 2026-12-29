import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { dist, importDist } from './helpers.mjs';

const { autoInvestNaturalRepricePrice, computeAutoTradeProposal, quoteHasOneCentSpread, quoteMidPrice } =
	await importDist('helpers/tw-api.js');
const { buyingPowerEffect, defaultOrderLimitPrice, estimateOrderTotals, orderEffectTag, orderTicketQuotes } =
	await importDist('helpers/order-ticket.js');

const quote = (bid, ask, extra = {}) => ({
	price: bid,
	bid,
	mid: (bid + ask) / 2,
	ask,
	dividendYield: null,
	updatedAt: Date.now(),
	tradingHalted: false,
	...extra
});

const bpResult = (amount, effect) => ({
	data: { 'buying-power-effect': { 'change-in-buying-power': amount, 'change-in-buying-power-effect': effect } }
});

describe('mid price rounding', () => {
	it('rounds a half-cent mid down for buys and up for sells', () => {
		const q = quote(75.52, 75.53);
		assert.equal(quoteMidPrice(q, 'Buy to Open'), 75.52);
		assert.equal(quoteMidPrice(q, 'Sell to Close'), 75.53);
		assert.equal(quoteMidPrice({ ...q, mid: null }, 'Buy to Open'), 75.52);
		assert.equal(quoteMidPrice({ ...q, mid: null }, 'Sell to Close'), 75.53);
	});

	it('keeps an exact-cent mid unchanged on both sides', () => {
		for (let cents = 5000; cents < 11000; cents += 1) {
			const q = quote(cents / 100, (cents + 2) / 100);
			const expected = (cents + 1) / 100;
			assert.equal(quoteMidPrice(q, 'Buy to Open'), expected);
			assert.equal(quoteMidPrice(q, 'Sell to Close'), expected);
		}
	});

	it('never starts on the aggressive side of a one-cent spread', () => {
		for (let cents = 5000; cents < 11000; cents += 1) {
			const q = quote(cents / 100, (cents + 1) / 100);
			assert.equal(quoteMidPrice(q, 'Buy to Open'), q.bid);
			assert.equal(quoteMidPrice(q, 'Sell to Close'), q.ask);
		}
	});

	it('reprices a one-cent spread to the ask for buys and the bid for sells', () => {
		for (let cents = 5000; cents < 11000; cents += 1) {
			const q = quote(cents / 100, (cents + 1) / 100);
			assert.equal(quoteHasOneCentSpread(q.bid, q.ask), true);
			assert.equal(autoInvestNaturalRepricePrice('Buy to Open', q.bid, q), q.ask);
			assert.equal(autoInvestNaturalRepricePrice('Sell to Close', q.ask, q), q.bid);
		}
		const q = quote(75.52, 75.53);
		assert.equal(autoInvestNaturalRepricePrice('Buy to Open', 75.53, q), null);
		assert.equal(autoInvestNaturalRepricePrice('Sell to Close', 75.52, q), null);
		assert.equal(quoteHasOneCentSpread(75.52, 75.54), false);
		assert.equal(quoteHasOneCentSpread(75.52, 75.52), false);
		assert.equal(quoteHasOneCentSpread(null, 75.53), false);
		assert.equal(autoInvestNaturalRepricePrice('Buy to Open', 75.53, quote(75.52, 75.54)), null);
	});

	it('uses the side-aware mid in Auto-Invest proposals', () => {
		const account = {
			accountNumber: 'ABC',
			accountName: 'Test',
			cashBalance: 3000,
			futuresOvernightMargin: 0,
			cryptoMargin: 0,
			excessCashBalance: 3000,
			balancesKnown: true
		};
		const quotes = { VBIL: quote(75.52, 75.53) };
		assert.equal(computeAutoTradeProposal(account, quotes, 'VBIL')?.limitPrice, 75.52);
		const holdings = [{ accountNumber: 'ABC', symbol: 'VBIL', quantity: 100, closePrice: 75.5 }];
		const sell = computeAutoTradeProposal({ ...account, excessCashBalance: -100 }, quotes, 'VBIL', holdings);
		assert.equal(sell?.action, 'Sell to Close');
		assert.equal(sell?.limitPrice, 75.53);
	});
});

describe('order ticket quotes', () => {
	const q = quote(75.52, 75.53);

	it('labels buy quotes and uses the buy mid', () => {
		assert.deepEqual(orderTicketQuotes('Buy to Open', q), [
			{ label: 'BID (OPP)', value: 75.52, isMid: false },
			{ label: 'MID', value: 75.52, isMid: true },
			{ label: 'ASK (NAT)', value: 75.53, isMid: false }
		]);
		assert.equal(orderEffectTag('Buy to Open'), 'db');
	});

	it('labels sell quotes and uses the sell mid', () => {
		assert.deepEqual(orderTicketQuotes('Sell to Close', q), [
			{ label: 'BID (NAT)', value: 75.52, isMid: false },
			{ label: 'MID', value: 75.53, isMid: true },
			{ label: 'ASK (OPP)', value: 75.53, isMid: false }
		]);
		assert.equal(orderEffectTag('Sell to Close'), 'cr');
	});

	it('starts the limit at the side-aware mid', () => {
		assert.equal(defaultOrderLimitPrice('Sell to Close', q), 75.53);
		assert.equal(defaultOrderLimitPrice('Buy to Open', { ...q, price: 75.53 }), 75.52);
	});

	it('falls back to the quote price without bid and ask', () => {
		const bare = { ...q, price: 75.5, bid: null, mid: null, ask: null };
		assert.equal(defaultOrderLimitPrice('Sell to Close', bare), 75.5);
		assert.equal(orderTicketQuotes('Sell to Close', bare)[1].value, null);
	});
});

describe('order ticket estimates', () => {
	it('adds fees to a buy total', () => {
		assert.deepEqual(estimateOrderTotals('Buy to Open', 11, 75.52, '0.03'), {
			tradeAmount: 830.72,
			fees: 0.03,
			total: 830.75,
			totalTag: 'db'
		});
	});

	it('subtracts fees from a sell total', () => {
		assert.deepEqual(estimateOrderTotals('Sell to Close', 11, 75.52, '0.03'), {
			tradeAmount: 830.72,
			fees: 0.03,
			total: 830.69,
			totalTag: 'cr'
		});
	});

	it('shows a debit when sell fees exceed proceeds', () => {
		const estimate = estimateOrderTotals('Sell to Close', 1, 0.02, '0.05');
		assert.equal(estimate.total, 0.03);
		assert.equal(estimate.totalTag, 'db');
	});

	it('handles zero and missing fees', () => {
		assert.equal(estimateOrderTotals('Buy to Open', 1, 10, 0).fees, 0);
		const missing = estimateOrderTotals('Sell to Close', 1, 10, undefined);
		assert.equal(missing.fees, null);
		assert.equal(missing.total, 10);
	});

	it('follows the broker buying-power direction', () => {
		assert.deepEqual(buyingPowerEffect(bpResult('207.65', 'Credit')), {
			label: 'Increased by',
			amount: 207.65,
			direction: 'increase'
		});
		assert.deepEqual(buyingPowerEffect(bpResult('207.65', 'Debit')), {
			label: 'Reduced by',
			amount: 207.65,
			direction: 'decrease'
		});
		assert.equal(buyingPowerEffect(bpResult('207.65', undefined))?.label, 'Change of');
		assert.equal(buyingPowerEffect(bpResult('0', 'Debit'))?.label, 'No change');
		assert.equal(buyingPowerEffect({ data: {} }), null);
	});
});

describe('order ticket wiring', () => {
	it('renders the ticket from the shared helpers', () => {
		const popup = readFileSync(resolve(dist, 'popup.js'), 'utf8');
		for (const name of ['defaultOrderLimitPrice', 'orderTicketQuotes', 'orderEffectTag', 'estimateOrderTotals', 'buyingPowerEffect']) {
			assert.match(popup, new RegExp(`${name}\\(`));
		}
		assert.doesNotMatch(popup, /'Reduced by'/);
	});
});
