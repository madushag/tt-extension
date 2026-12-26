import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { importDist } from './helpers.mjs';

const {
	boxMarkPrice,
	boxPositionPnl,
	detectBoxOrder,
	matchOpenBoxes,
	parseOccSymbol
} = await importDist('helpers/box-api.js');

const symbols = {
	lowerCall: 'SPX   270219C07000000',
	upperCall: 'SPX   270219C08000000',
	lowerPut: 'SPX   270219P07000000',
	upperPut: 'SPX   270219P08000000'
};

function liveOrder(legs, extras = {}) {
	return {
		id: 'BOX-1',
		accountNumber: 'ABC',
		accountName: 'Test',
		symbol: legs[0].symbol,
		action: legs[0].action,
		quantity: legs[0].quantity,
		status: 'Live',
		legs,
		statusKnown: true,
		supportedCancel: false,
		...extras
	};
}

function position(symbol, quantity, averageOpenPrice) {
	const parsed = parseOccSymbol(symbol);
	return {
		accountNumber: 'ABC',
		accountName: 'Test',
		symbol,
		quantity,
		averageOpenPrice,
		expiration: parsed.expiration,
		right: parsed.right,
		strike: parsed.strike,
		root: parsed.root
	};
}

describe('SPX box detection', () => {
	it('parses padded SPX and SPXW OCC symbols', () => {
		assert.deepEqual(parseOccSymbol('SPX   270219C07000000'), {
			root: 'SPX',
			expiration: '2027-02-19',
			right: 'C',
			strike: 7000
		});
		assert.deepEqual(parseOccSymbol('SPXW  261226P06900000'), {
			root: 'SPXW',
			expiration: '2026-12-26',
			right: 'P',
			strike: 6900
		});
		assert.equal(parseOccSymbol('VBIL'), null);
		assert.equal(parseOccSymbol('AAPL  270219C00200000'), null);
	});

	it('detects pending lend, borrow, and close box orders', () => {
		const lend = detectBoxOrder(
			liveOrder([
				{ symbol: symbols.lowerCall, action: 'Buy to Open', quantity: 1 },
				{ symbol: symbols.upperCall, action: 'Sell to Open', quantity: 1 },
				{ symbol: symbols.upperPut, action: 'Buy to Open', quantity: 1 },
				{ symbol: symbols.lowerPut, action: 'Sell to Open', quantity: 1 }
			])
		);
		assert.equal(lend?.direction, 'lend');
		assert.equal(lend?.lowerStrike, 7000);
		assert.equal(lend?.upperStrike, 8000);

		const borrow = detectBoxOrder(
			liveOrder([
				{ symbol: symbols.lowerCall, action: 'Sell to Open', quantity: 2 },
				{ symbol: symbols.upperCall, action: 'Buy to Open', quantity: 2 },
				{ symbol: symbols.upperPut, action: 'Sell to Open', quantity: 2 },
				{ symbol: symbols.lowerPut, action: 'Buy to Open', quantity: 2 }
			])
		);
		assert.equal(borrow?.direction, 'borrow');
		assert.equal(borrow?.quantity, 2);

		const close = detectBoxOrder(
			liveOrder([
				{ symbol: symbols.lowerCall, action: 'Sell to Close', quantity: 1 },
				{ symbol: symbols.upperCall, action: 'Buy to Close', quantity: 1 },
				{ symbol: symbols.upperPut, action: 'Sell to Close', quantity: 1 },
				{ symbol: symbols.lowerPut, action: 'Buy to Close', quantity: 1 }
			])
		);
		assert.equal(close?.direction, 'close');
		assert.equal(detectBoxOrder(liveOrder([{ symbol: 'VBIL', action: 'Buy to Open', quantity: 1 }])), null);
	});

	it('matches open long and short boxes from signed positions', () => {
		const longBoxes = matchOpenBoxes([
			position(symbols.lowerCall, 1, 180),
			position(symbols.upperCall, -1, 40),
			position(symbols.upperPut, 1, 30),
			position(symbols.lowerPut, -1, 10)
		]);
		assert.equal(longBoxes.length, 1);
		assert.equal(longBoxes[0].direction, 'lend');
		assert.equal(longBoxes[0].openPrice, 160);

		const shortBoxes = matchOpenBoxes([
			position(symbols.lowerCall, -1, 180),
			position(symbols.upperCall, 1, 40),
			position(symbols.upperPut, -1, 30),
			position(symbols.lowerPut, 1, 10)
		]);
		assert.equal(shortBoxes.length, 1);
		assert.equal(shortBoxes[0].direction, 'borrow');
		assert.equal(shortBoxes[0].openPrice, 160);
	});

	it('computes mark, P/L, and holding-period yield from mid vs open', () => {
		const box = {
			direction: 'lend',
			root: 'SPX',
			expiration: '2027-02-19',
			lowerStrike: 7000,
			upperStrike: 8000,
			quantity: 1,
			symbols
		};
		const quotes = new Map([
			[symbols.lowerCall, { bid: 179, ask: 181, mid: 180 }],
			[symbols.upperCall, { bid: 39, ask: 41, mid: 40 }],
			[symbols.lowerPut, { bid: 9, ask: 11, mid: 10 }],
			[symbols.upperPut, { bid: 29, ask: 31, mid: 30 }]
		]);
		assert.equal(boxMarkPrice(box, quotes), 160);

		const lend = boxPositionPnl('lend', 158, 160, 1);
		assert.equal(lend.pnl, 200);
		assert.equal(Number(lend.yieldPct.toFixed(6)), Number((160 / 158 - 1).toFixed(6)));

		const borrow = boxPositionPnl('borrow', 162, 160, 2);
		assert.equal(borrow.pnl, 400);
		assert.equal(Number(borrow.yieldPct.toFixed(6)), Number(((162 - 160) / 162).toFixed(6)));
		assert.deepEqual(boxPositionPnl('lend', null, 160, 1), { pnl: null, yieldPct: null });
	});
});
