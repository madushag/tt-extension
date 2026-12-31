import type { AccountExcessCash } from '../types/tw.js';
import type { TwGet } from './tw-api.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

// tastytrade assigns these in account-list order when no color has been chosen.
const ICON_COLORS = ['Red', 'Purple', 'Orange', 'Blue', 'Yellow'] as const;

const ICON_PATHS = {
	circle: 'M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20',
	square: 'M6 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3h12a3 3 0 0 0 3-3V6a3 3 0 0 0-3-3z',
	triangle:
		'M12 2c-.46 0-.91.12-1.31.347a2.7 2.7 0 0 0-.986.976L1.612 16.968l-.006.01a2.697 2.697 0 0 0 .954 3.65A2.65 2.65 0 0 0 3.884 21h16.232a2.65 2.65 0 0 0 1.323-.372c.401-.239.733-.579.962-.985a2.7 2.7 0 0 0-.007-2.663L14.282 3.299l-.002-.003a2.7 2.7 0 0 0-.97-.949A2.65 2.65 0 0 0 12 2',
	clubs:
		'M16.584 9a5 5 0 1 0-9.167 0 5 5 0 1 0 3.684 8.468c-.053.3-.126.619-.224.935-.386 1.248-1.032 2.097-2.127 2.097a.75.75 0 0 0 0 1.5h6.5a.75.75 0 0 0 0-1.5c-1.094 0-1.741-.85-2.127-2.097a8 8 0 0 1-.224-.935A5 5 0 1 0 16.584 9',
	diamond:
		'M10.055 2.634a2.75 2.75 0 0 1 3.889 0l7.42 7.421a2.75 2.75 0 0 1 0 3.889l-7.42 7.422a2.75 2.75 0 0 1-3.889 0l-7.422-7.422a2.75 2.75 0 0 1 0-3.889z',
	spade:
		'M11.353 2.24a.99.99 0 0 1 1.293 0l2.598 2.233a17.26 17.26 0 0 1 4.68 6.472l.208.498a4.82 4.82 0 0 1-.302 4.297c-1.528 2.574-4.942 3-7.032 1.017a9 9 0 0 0 .325 1.647c.386 1.247 1.033 2.097 2.127 2.097a.75.75 0 0 1 0 1.5h-6.5a.75.75 0 0 1 0-1.5c1.094 0 1.74-.85 2.127-2.097a9 9 0 0 0 .324-1.648c-2.09 1.983-5.503 1.558-7.031-1.016a4.82 4.82 0 0 1-.302-4.297c1.042-2.505 2.852-5.22 4.888-6.97z',
	education:
		'M8.275 1.901a.75.75 0 0 1 1.013-.314c1.05.55 1.856 1.25 2.431 2.135.413.638.692 1.35.866 2.132 2.824-.942 5.018-.437 6.48 1.081 1.536 1.595 2.072 4.126 1.905 6.548-.168 2.435-1.056 4.96-2.615 6.629-.786.842-1.758 1.48-2.901 1.749-1.064.25-2.227.169-3.456-.296-1.23.465-2.392.546-3.456.296-1.142-.27-2.113-.907-2.899-1.75-1.558-1.667-2.447-4.193-2.614-6.628-.167-2.422.368-4.953 1.905-6.548 1.39-1.444 3.442-1.97 6.068-1.209a4.6 4.6 0 0 0-.543-1.187c-.412-.637-1.009-1.173-1.87-1.625A.75.75 0 0 1 8.275 1.9'
} as const;

type AccountIconColor = (typeof ICON_COLORS)[number];
type AccountIconShape = keyof typeof ICON_PATHS;

export interface AccountIcon {
	shape: AccountIconShape;
	color: AccountIconColor;
}

const SHAPE_BY_ACCOUNT_TYPE = new Map<string, AccountIconShape>([
	['Individual', 'circle'],
	['Futures', 'circle'],
	['Joint Tenants with Rights of Survivorship', 'square'],
	['Joint Tenants in Common', 'square'],
	['Business', 'triangle'],
	['Trust', 'triangle'],
	['Investment Club', 'triangle'],
	['SEP', 'spade'],
	['Roth IRA', 'clubs'],
	['Beneficiary Roth IRA', 'clubs'],
	['Traditional IRA', 'diamond'],
	['Beneficiary Traditional IRA', 'diamond'],
	['Coverdell', 'education'],
	['UGMA/UTMA', 'education']
]);

/** Colors chosen in tastytrade, keyed by lowercase account number. Icons are cosmetic, so failures yield no colors. */
export async function fetchAccountIconColors(twGet: TwGet): Promise<Map<string, AccountIconColor>> {
	const colors = new Map<string, AccountIconColor>();
	try {
		const payload = await twGet<{
			data?: { account?: { 'individual-account'?: Record<string, { 'icon-color'?: unknown } | null> } };
		}>(`/preferences?${encodeURIComponent('namespaces[]')}=account`);
		for (const [accountNumber, prefs] of Object.entries(payload?.data?.account?.['individual-account'] ?? {})) {
			const color = ICON_COLORS.find((name) => name === prefs?.['icon-color']);
			if (color) colors.set(accountNumber.toLowerCase(), color);
		}
	} catch {
		// Fall back to tastytrade's default color sequence
	}
	return colors;
}

/** `accounts` must be in the order returned by tastytrade, which determines the default colors. */
export function resolveAccountIcons(
	accounts: AccountExcessCash[],
	colors: Map<string, AccountIconColor>
): Map<string, AccountIcon> {
	return new Map(
		accounts.map((account, index): [string, AccountIcon] => [
			account.accountNumber,
			{
				shape: SHAPE_BY_ACCOUNT_TYPE.get(account.accountType ?? '') ?? 'circle',
				color: colors.get(account.accountNumber.toLowerCase()) ?? ICON_COLORS[index % ICON_COLORS.length]
			}
		])
	);
}

export function createAccountIcon(icon: AccountIcon): HTMLSpanElement {
	const el = document.createElement('span');
	el.className = `account-icon account-icon-${icon.color.toLowerCase()}`;
	el.setAttribute('aria-hidden', 'true');

	const svg = document.createElementNS(SVG_NS, 'svg');
	svg.setAttribute('viewBox', '0 0 24 24');
	const path = document.createElementNS(SVG_NS, 'path');
	path.setAttribute('d', ICON_PATHS[icon.shape]);
	svg.appendChild(path);
	el.appendChild(svg);
	return el;
}
