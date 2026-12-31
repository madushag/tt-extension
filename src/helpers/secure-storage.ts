import {
	ACCOUNT_ORDER_STORAGE_KEY,
	ACCOUNT_TICKER_STORAGE_KEY,
	AUTO_INVEST_ACCOUNTS_STORAGE_KEY,
	AUTO_TRADE_LOCKS_STORAGE_KEY,
	AUTO_ORDER_WATCHES_STORAGE_KEY,
	IN_FLIGHT_ORDERS_STORAGE_KEY,
	NOTIFIED_ACCOUNTS_STORAGE_KEY,
	SENSITIVE_LOCAL_STORAGE_KEYS,
	UNCERTAIN_ORDERS_STORAGE_KEY
} from './constants.js';
import type { UncertainOrderRecord } from '../types/tw.js';

const DB_NAME = 'tw-cash-secure-storage';
const STORE_NAME = 'keys';
const KEY_ID = 'local-aes-gcm';
const ENVELOPE_MARK = 1;

interface EncryptedEnvelope {
	__enc: typeof ENVELOPE_MARK;
	iv: string;
	data: string;
}

const SENSITIVE_KEYS = new Set<string>(SENSITIVE_LOCAL_STORAGE_KEYS);

function isEnvelope(value: unknown): value is EncryptedEnvelope {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
	const rec = value as Record<string, unknown>;
	return rec.__enc === ENVELOPE_MARK && typeof rec.iv === 'string' && typeof rec.data === 'string';
}

function bytesToBase64(bytes: Uint8Array): string {
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
	const binary = atob(value);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

function canUseWebCrypto(): boolean {
	return typeof crypto !== 'undefined' && Boolean(crypto.subtle) && typeof indexedDB !== 'undefined';
}

function openKeyDb(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, 1);
		request.onupgradeneeded = () => {
			const db = request.result;
			if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error ?? new Error('Failed to open secure storage'));
	});
}

function idbGetKey(db: IDBDatabase): Promise<CryptoKey | undefined> {
	return new Promise((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, 'readonly');
		const request = tx.objectStore(STORE_NAME).get(KEY_ID);
		request.onsuccess = () => resolve(request.result as CryptoKey | undefined);
		request.onerror = () => reject(request.error ?? new Error('Failed to read encryption key'));
	});
}

function idbSetKey(db: IDBDatabase, key: CryptoKey): Promise<void> {
	return new Promise((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, 'readwrite');
		tx.objectStore(STORE_NAME).put(key, KEY_ID);
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error ?? new Error('Failed to store encryption key'));
	});
}

function idbDeleteKey(db: IDBDatabase): Promise<void> {
	return new Promise((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, 'readwrite');
		tx.objectStore(STORE_NAME).delete(KEY_ID);
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error ?? new Error('Failed to delete encryption key'));
	});
}

let keyPromise: Promise<CryptoKey> | null = null;

async function getOrCreateKey(): Promise<CryptoKey> {
	if (!keyPromise) {
		keyPromise = (async () => {
			const db = await openKeyDb();
			try {
				const existing = await idbGetKey(db);
				if (existing) return existing;
				const created = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
					'encrypt',
					'decrypt'
				]);
				await idbSetKey(db, created);
				return created;
			} finally {
				db.close();
			}
		})().catch((error) => {
			keyPromise = null;
			throw error;
		});
	}
	return keyPromise;
}

async function encryptValue(value: unknown): Promise<EncryptedEnvelope> {
	const key = await getOrCreateKey();
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const encoded = new TextEncoder().encode(JSON.stringify(value ?? null));
	const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
	return {
		__enc: ENVELOPE_MARK,
		iv: bytesToBase64(iv),
		data: bytesToBase64(new Uint8Array(cipher))
	};
}

async function decryptValue(envelope: EncryptedEnvelope): Promise<unknown> {
	const key = await getOrCreateKey();
	const iv = base64ToBytes(envelope.iv);
	const data = base64ToBytes(envelope.data);
	const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
	return JSON.parse(new TextDecoder().decode(plain));
}

export function isSensitiveStorageKey(key: string): boolean {
	return SENSITIVE_KEYS.has(key);
}

export async function decodeStorageValue(value: unknown): Promise<unknown> {
	if (!isEnvelope(value)) return value;
	if (!canUseWebCrypto()) throw new Error('Encrypted local data cannot be read in this environment');
	return decryptValue(value);
}

export async function localGet<T>(key: string, fallback: T): Promise<T> {
	const result = await chrome.storage.local.get(key);
	if (!(key in result)) return fallback;
	const decoded = await decodeStorageValue(result[key]);
	if (decoded === undefined || decoded === null) return fallback;
	if (canUseWebCrypto() && isSensitiveStorageKey(key) && !isEnvelope(result[key])) {
		await localSet(key, decoded);
	}
	return decoded as T;
}

export async function localSet(key: string, value: unknown): Promise<void> {
	if (isSensitiveStorageKey(key) && canUseWebCrypto()) {
		await chrome.storage.local.set({ [key]: await encryptValue(value) });
		return;
	}
	await chrome.storage.local.set({ [key]: value });
}

export async function localRemove(keys: string | string[]): Promise<void> {
	await chrome.storage.local.remove(keys);
}

export async function clearSecureStorage(): Promise<void> {
	keyPromise = null;
	if (typeof indexedDB === 'undefined') return;
	try {
		const db = await openKeyDb();
		try {
			await idbDeleteKey(db);
		} finally {
			db.close();
		}
	} catch {
		// Ignore missing or unavailable key store
	}
}

export async function getAccountOrder(): Promise<string[]> {
	const stored = await localGet<unknown>(ACCOUNT_ORDER_STORAGE_KEY, []);
	return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];
}

export async function getAccountTickers(): Promise<Record<string, string>> {
	return localGet<Record<string, string>>(ACCOUNT_TICKER_STORAGE_KEY, {});
}

export async function getAutoInvestAccounts(): Promise<Record<string, boolean>> {
	return localGet<Record<string, boolean>>(AUTO_INVEST_ACCOUNTS_STORAGE_KEY, {});
}

export async function getNotifiedAccounts(): Promise<Record<string, number>> {
	return localGet<Record<string, number>>(NOTIFIED_ACCOUNTS_STORAGE_KEY, {});
}

export async function getAutoTradeLocks(): Promise<Record<string, number>> {
	return localGet<Record<string, number>>(AUTO_TRADE_LOCKS_STORAGE_KEY, {});
}

export async function getUncertainOrders<T>(): Promise<Record<string, T>> {
	return localGet<Record<string, T>>(UNCERTAIN_ORDERS_STORAGE_KEY, {});
}

export async function setUncertainOrder(record: UncertainOrderRecord): Promise<void> {
	const current = await getUncertainOrders<UncertainOrderRecord>();
	await localSet(UNCERTAIN_ORDERS_STORAGE_KEY, { ...current, [record.accountNumber]: record });
}

export async function getInFlightOrders(): Promise<Record<string, { startedAt: number; dispatched: boolean }>> {
	return localGet(IN_FLIGHT_ORDERS_STORAGE_KEY, {});
}

export async function getAutoOrderWatches<T>(): Promise<Record<string, T>> {
	return localGet<Record<string, T>>(AUTO_ORDER_WATCHES_STORAGE_KEY, {});
}
