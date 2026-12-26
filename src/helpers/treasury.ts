export interface TreasuryCurvePoint {
	days: number;
	yield: number;
}

export interface TreasuryCurve {
	date: string;
	points: TreasuryCurvePoint[];
}

const TREASURY_CURVE_URL =
	'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv';

const TENOR_DAYS: Record<string, number> = {
	'1 Mo': 30,
	'1.5 Month': 45,
	'2 Mo': 60,
	'3 Mo': 90,
	'4 Mo': 120,
	'6 Mo': 180,
	'1 Yr': 365,
	'2 Yr': 730,
	'3 Yr': 1095,
	'5 Yr': 1825,
	'7 Yr': 2555,
	'10 Yr': 3650,
	'20 Yr': 7300,
	'30 Yr': 10950
};

let cachedCurve: { year: number; curve: TreasuryCurve } | null = null;

function parseCsvLine(line: string): string[] {
	const cells: string[] = [];
	let current = '';
	let quoted = false;
	for (const ch of line) {
		if (ch === '"') {
			quoted = !quoted;
			continue;
		}
		if (ch === ',' && !quoted) {
			cells.push(current.trim());
			current = '';
			continue;
		}
		current += ch;
	}
	cells.push(current.trim());
	return cells;
}

function parseYield(value: string): number | null {
	if (!value) return null;
	const parsed = Number.parseFloat(value);
	return Number.isFinite(parsed) ? parsed / 100 : null;
}

export function parseTreasuryCurveCsv(csv: string): TreasuryCurve | null {
	const lines = csv
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
	if (lines.length < 2) return null;

	const headers = parseCsvLine(lines[0]);
	const tenorIndexes = headers
		.map((header, index) => ({ header, index, days: TENOR_DAYS[header] }))
		.filter((entry) => entry.days !== undefined);

	if (tenorIndexes.length === 0) return null;

	for (const line of lines.slice(1)) {
		const cells = parseCsvLine(line);
		const date = cells[0];
		if (!date) continue;

		const points: TreasuryCurvePoint[] = [];
		for (const tenor of tenorIndexes) {
			const yieldValue = parseYield(cells[tenor.index] ?? '');
			if (yieldValue === null) continue;
			points.push({ days: tenor.days, yield: yieldValue });
		}
		if (points.length === 0) continue;
		points.sort((a, b) => a.days - b.days);
		return { date, points };
	}

	return null;
}

export function treasuryYieldForDte(curve: TreasuryCurve, dte: number): number | null {
	if (!(dte > 0) || curve.points.length === 0) return null;

	const points = curve.points;
	if (dte <= points[0].days) return points[0].yield;

	const last = points[points.length - 1];
	if (dte >= last.days) return last.yield;

	for (let i = 1; i < points.length; i += 1) {
		const right = points[i];
		const left = points[i - 1];
		if (dte > right.days) continue;
		const span = right.days - left.days;
		if (!(span > 0)) return right.yield;
		const t = (dte - left.days) / span;
		return left.yield + (right.yield - left.yield) * t;
	}

	return last.yield;
}

async function fetchTreasuryCurveForYear(year: number): Promise<TreasuryCurve | null> {
	const url = `${TREASURY_CURVE_URL}/${year}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${year}&page&_format=csv`;
	const response = await fetch(url);
	if (!response.ok) return null;
	return parseTreasuryCurveCsv(await response.text());
}

export async function fetchTreasuryCurve(now = new Date()): Promise<TreasuryCurve | null> {
	const year = now.getFullYear();
	if (cachedCurve && cachedCurve.year === year) return cachedCurve.curve;

	const curve = (await fetchTreasuryCurveForYear(year)) ?? (await fetchTreasuryCurveForYear(year - 1));
	if (curve) cachedCurve = { year, curve };
	return curve;
}
