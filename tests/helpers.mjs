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

/** An in-memory chrome.storage area backed by `data`. */
export function makeStore(data, touch = () => {}) {
	const list = (keys) => (Array.isArray(keys) ? keys : [keys]);
	return {
		async get(keys) {
			touch();
			const out = {};
			for (const key of list(keys)) if (key in data) out[key] = structuredClone(data[key]);
			return out;
		},
		async set(values) {
			touch();
			Object.assign(data, structuredClone(values));
		},
		async remove(keys) {
			touch();
			for (const key of list(keys)) delete data[key];
		},
		async clear() {
			touch();
			for (const key of Object.keys(data)) delete data[key];
		}
	};
}
