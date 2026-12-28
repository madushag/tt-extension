import { createSign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const configPath = resolve(root, 'webstore.local.json');
const SCOPE = 'https://www.googleapis.com/auth/chromewebstore';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API_HOST = 'https://chromewebstore.googleapis.com';
const UPLOAD_POLL_MS = 2000;
const UPLOAD_TIMEOUT_MS = 5 * 60 * 1000;

function fail(message) {
  throw new Error(message);
}

function readJson(path, label) {
  if (!existsSync(path)) {
    fail(`${label} is missing: ${path}`);
  }
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    fail(`${label} is not valid JSON: ${path}`);
  }
}

function resolveFromRoot(path) {
  return isAbsolute(path) ? path : resolve(root, path);
}

function loadConfig() {
  if (!existsSync(configPath)) {
    fail(
      'webstore.local.json is missing. Copy webstore.local.example.json to webstore.local.json and fill in publisherId plus the service account key path.'
    );
  }

  const config = readJson(configPath, 'webstore.local.json');
  const publisherId = String(config.publisherId || '').trim();
  const extensionId = String(config.extensionId || '').trim();
  const serviceAccountKeyPath = String(config.serviceAccountKeyPath || 'cws-service-account.json').trim();
  const publish = config.publish === true;

  if (!publisherId || publisherId.includes('PASTE_')) {
    fail('webstore.local.json needs your Chrome Web Store publisherId from Publisher > Settings.');
  }
  if (!/^[a-p]{32}$/.test(extensionId)) {
    fail('webstore.local.json needs a 32-character extensionId.');
  }

  const keyPath = resolveFromRoot(serviceAccountKeyPath);
  const serviceAccount = readJson(keyPath, 'Chrome Web Store service account key');
  if (!serviceAccount.client_email || !serviceAccount.private_key) {
    fail(`${keyPath} must be a Google service account JSON key.`);
  }

  return { publisherId, extensionId, serviceAccount, publish };
}

function zipPathForVersion(version) {
  const zipPath = resolve(root, `cash-manager-v${version}.zip`);
  if (!existsSync(zipPath)) {
    fail(`Package zip is missing: cash-manager-v${version}.zip. Run the zip step first.`);
  }
  return zipPath;
}

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

function createServiceAccountJwt(serviceAccount) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64url(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: SCOPE,
      aud: TOKEN_URL,
      iat: now,
      exp: now + 3600
    })
  );
  const unsigned = `${header}.${claim}`;
  const signer = createSign('RSA-SHA256');
  signer.update(unsigned);
  const signature = Buffer.from(signer.sign(serviceAccount.private_key)).toString('base64url');
  return `${unsigned}.${signature}`;
}

async function readResponse(response) {
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }
  if (!response.ok) {
    const detail = data?.error?.message || data?.raw || text || response.statusText;
    fail(`Chrome Web Store API ${response.status}: ${detail}`);
  }
  return data ?? {};
}

async function getAccessToken(serviceAccount) {
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion: createServiceAccountJwt(serviceAccount)
  });
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });
  const data = await readResponse(response);
  if (!data.access_token) {
    fail('Google token response did not include an access_token.');
  }
  return data.access_token;
}

function itemPath(publisherId, extensionId) {
  return `publishers/${publisherId}/items/${extensionId}`;
}

async function apiRequest(token, method, url, { body, contentType } = {}) {
  const headers = { Authorization: `Bearer ${token}` };
  if (contentType) {
    headers['Content-Type'] = contentType;
  }
  const response = await fetch(url, { method, headers, body });
  return readResponse(response);
}

function isUploadInProgress(state) {
  return state === 'IN_PROGRESS' || state === 'UPLOAD_IN_PROGRESS';
}

function isUploadFailed(state) {
  return state === 'FAILED' || state === 'UPLOAD_FAILED';
}

async function fetchStatus(token, publisherId, extensionId) {
  return apiRequest(token, 'GET', `${API_HOST}/v2/${itemPath(publisherId, extensionId)}:fetchStatus`);
}

async function waitForUpload(token, publisherId, extensionId) {
  const deadline = Date.now() + UPLOAD_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const status = await fetchStatus(token, publisherId, extensionId);
    const state = status.lastAsyncUploadState;
    if (state === 'SUCCEEDED') {
      return status;
    }
    if (isUploadFailed(state) || state === 'NOT_FOUND') {
      fail(`Chrome Web Store upload ${state || 'failed'}.`);
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, UPLOAD_POLL_MS));
  }
  fail('Timed out waiting for the Chrome Web Store upload to finish.');
}

async function uploadZip(token, publisherId, extensionId, zipPath) {
  const zip = readFileSync(zipPath);
  const result = await apiRequest(
    token,
    'POST',
    `${API_HOST}/upload/v2/${itemPath(publisherId, extensionId)}:upload`,
    { body: zip, contentType: 'application/zip' }
  );

  if (isUploadFailed(result.uploadState)) {
    fail(`Chrome Web Store rejected the upload of ${zipPath}.`);
  }
  if (isUploadInProgress(result.uploadState) || !result.uploadState) {
    await waitForUpload(token, publisherId, extensionId);
  }
  return result;
}

async function publishItem(token, publisherId, extensionId) {
  return apiRequest(token, 'POST', `${API_HOST}/v2/${itemPath(publisherId, extensionId)}:publish`, {
    body: JSON.stringify({ publishType: 'DEFAULT_PUBLISH' }),
    contentType: 'application/json'
  });
}

const publishRequested = process.argv.includes('--publish');
const { version } = readJson(resolve(root, 'dist/manifest.json'), 'dist/manifest.json');
const zipPath = zipPathForVersion(version);
const config = loadConfig();
const token = await getAccessToken(config.serviceAccount);

console.log(`Uploading cash-manager-v${version}.zip to the Chrome Web Store...`);
const upload = await uploadZip(token, config.publisherId, config.extensionId, zipPath);
console.log(`Upload finished for version ${upload.crxVersion || version}.`);

if (config.publish || publishRequested) {
  const published = await publishItem(token, config.publisherId, config.extensionId);
  console.log(`Submitted for review. State: ${published.state || 'PENDING_REVIEW'}.`);
} else {
  console.log('Upload only. Submit the draft from the Developer Dashboard, or rerun with --publish.');
}
