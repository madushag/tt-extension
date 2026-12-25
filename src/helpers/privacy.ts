import { PRIVACY_CONSENT_STORAGE_KEY, PRIVACY_POLICY_VERSION } from './constants.js';

export interface PrivacyConsentRecord {
	granted: boolean;
	policyVersion: number;
	grantedAt: number;
}

export async function getPrivacyConsent(): Promise<PrivacyConsentRecord | null> {
	const result = await chrome.storage.local.get(PRIVACY_CONSENT_STORAGE_KEY);
	const raw = result[PRIVACY_CONSENT_STORAGE_KEY];
	if (!raw || typeof raw !== 'object') return null;
	const record = raw as Partial<PrivacyConsentRecord>;
	if (record.granted !== true) return null;
	if (record.policyVersion !== PRIVACY_POLICY_VERSION) return null;
	if (typeof record.grantedAt !== 'number' || !Number.isFinite(record.grantedAt)) return null;
	return {
		granted: true,
		policyVersion: record.policyVersion,
		grantedAt: record.grantedAt
	};
}

export async function hasPrivacyConsent(): Promise<boolean> {
	return (await getPrivacyConsent()) !== null;
}

export async function grantPrivacyConsent(): Promise<PrivacyConsentRecord> {
	const record: PrivacyConsentRecord = {
		granted: true,
		policyVersion: PRIVACY_POLICY_VERSION,
		grantedAt: Date.now()
	};
	await chrome.storage.local.set({ [PRIVACY_CONSENT_STORAGE_KEY]: record });
	return record;
}
