import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const dist = resolve('dist');

export function distUrl(relativePath) {
	const file = resolve(dist, relativePath);
	if (!existsSync(file)) {
		throw new Error(`Missing ${relativePath}. Run npm run build first.`);
	}
	return pathToFileURL(file).href;
}

export async function importDist(relativePath) {
	return import(distUrl(relativePath));
}
