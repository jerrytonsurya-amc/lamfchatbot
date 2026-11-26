import crypto from 'crypto';
import { isValidIndianPhone, normalizePhone } from '../shared/phone.js';
import { savePhoneThreadFields } from './phoneChatStore.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const TICKET_MS = 45 * 60 * 1000;
const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const MFC_IV = Buffer.from(process.env.MFC_IV || 'globalaesvectors', 'utf8');

let tokenCache = null;

function mfcError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.expose = true;
  return err;
}

function parseJwk(raw, label) {
  if (!raw || !String(raw).trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    const jwk = Array.isArray(parsed.keys) ? parsed.keys[0] : parsed;
    if (!jwk || jwk.kty !== 'RSA' || !jwk.n) throw new Error('not an RSA jwk');
    return jwk;
  } catch {
    throw mfcError(500, `${label} is not a valid RSA key.`);
  }
}

function mfcConfig() {
  const environment = (process.env.MFC_ENV || 'uat').trim().toLowerCase() === 'prod' ? 'prod' : 'uat';
  const clientId = (process.env.MFC_CLIENT_ID || '').trim();
  const clientSecret = process.env.MFC_CLIENT_SECRET || '';
  const username = (process.env.MFC_USERNAME || '').trim();
  const password = process.env.MFC_PASSWORD || '';
  const encryptionKey = process.env.MFC_ENCRYPTION_KEY || '';
  const redirectKey = process.env.MFC_REDIRECT_KEY || '';
  const privateJwk = parseJwk(process.env.MFC_PRIVATE_KEY, 'MFC_PRIVATE_KEY');
  const publicJwk = parseJwk(process.env.MFC_PUBLIC_KEY, 'MFC_PUBLIC_KEY');
  if (!clientId || !clientSecret || !username || !password || !encryptionKey || !privateJwk) {
    throw mfcError(500, 'MF Central is not configured yet.');
  }
  const apiBase = (process.env.MFC_API_BASE || '').trim()
    || (environment === 'prod' ? 'https://services.mfcentral.com' : 'https://uatservices.mfcentral.com');
  const portalBase = (process.env.MFC_PORTAL_URL || '').trim()
    || (environment === 'prod' ? 'https://lamf-sdk.mfcentral.com' : 'https://lamf-sdk-uat.mfcentral.com');
  return {
    environment,
    clientId,
    clientSecret,
    username,
    password,
    encryptionKey,
    redirectKey,
    privateJwk,
    publicJwk,
    apiBase: apiBase.replace(/\/$/, ''),
    portalBase: portalBase.replace(/\/$/, ''),
  };
}

function b64url(value) {
  return Buffer.from(value).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function formatMfcDate(date) {
  const day = String(date.getDate()).padStart(2, '0');
  return `${day}-${MONTHS[date.getMonth()]}-${date.getFullYear()}`;
}

/** MF Central's key is the first 32 hex characters of SHA-256(encryptDecryptKey), used as raw bytes. */
function aesKey(secret) {
  if (!secret) throw mfcError(500, 'MFC_ENCRYPTION_KEY is missing.');
  const hex = crypto.createHash('sha256').update(String(secret), 'utf8').digest('hex').slice(0, 32);
  return Buffer.from(hex, 'utf8');
}

/** AES/CBC/PKCS5Padding with MF Central's fixed IV; ciphertext travels as base64url. */
export function encryptMfc(plain, secret) {
  const cipher = crypto.createCipheriv('aes-256-cbc', aesKey(secret), MFC_IV);
  return b64url(Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]));
}

export function decryptMfc(encoded, secret) {
  const data = Buffer.from(String(encoded).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const decipher = crypto.createDecipheriv('aes-256-cbc', aesKey(secret), MFC_IV);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

/** Detached JWS (RS256, b64=false). MF Central signs its responses in this form. */
function signRequest(encrypted) {
  const { privateJwk } = mfcConfig();
  let key;
  try {
    key = crypto.createPrivateKey({ key: privateJwk, format: 'jwk' });
  } catch {
    throw mfcError(500, 'MFC_PRIVATE_KEY could not be read.');
  }
  const header = b64url(JSON.stringify({ alg: 'RS256', kid: privateJwk.kid, b64: false }));
  const input = Buffer.concat([Buffer.from(`${header}.`), Buffer.from(encrypted)]);
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(input);
  signer.end();
  return `${header}..${b64url(signer.sign(key))}`;
}

function signatureChecksOut(jws, payload) {
  const [header, middle, sig] = String(jws || '').split('.');
  if (!header || middle !== '' || !sig) return false;
  const input = Buffer.concat([Buffer.from(`${header}.`), Buffer.from(payload)]);
  const signature = Buffer.from(sig.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const { privateJwk, publicJwk } = mfcConfig();
  const keys = [];
  if (publicJwk) {
    try { keys.push(crypto.createPublicKey({ key: publicJwk, format: 'jwk' })); } catch { /* ignore */ }
  }
  try { keys.push(crypto.createPublicKey(crypto.createPrivateKey({ key: privateJwk, format: 'jwk' }))); } catch { /* ignore */ }
  return keys.some((key) => {
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(input);
    verifier.end();
    try { return verifier.verify(key, signature); } catch { return false; }
  });
}

/** MF Central appends "?status=…&reqId=…" to this URL as plain text, so it must not carry a query. */
function returnUrl(origin) {
  const configured = (process.env.MFC_RETURN_URL || '').trim();
  if (configured) {
    if (configured.includes('?')) throw mfcError(500, 'MFC_RETURN_URL must not contain a query string.');
    return configured;
  }
  if (typeof origin === 'string' && /^https?:\/\/[^/]+$/i.test(origin)) {
    return `${origin.replace(/\/$/, '')}/embed`;
  }
  throw mfcError(500, 'Set MFC_RETURN_URL to the page MF Central should send the user back to.');
}

function clientRefNo() {
  return `sccl${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
}

async function accessToken() {
  if (tokenCache && tokenCache.expiresAt > Date.now() + 60_000) return tokenCache.token;
  const { apiBase, clientId, clientSecret, username, password } = mfcConfig();
  let res;
  try {
    res = await fetch(`${apiBase}/oauth/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ username, password, grant_type: 'password' }),
    });
  } catch {
    throw mfcError(502, 'Could not reach MF Central. Try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw mfcError(502, 'MF Central rejected the login. Check the client id, secret, username, and password.');
  }
  const expiresIn = Number(data.expires_in) || 300;
  tokenCache = { token: data.access_token, expiresAt: Date.now() + expiresIn * 1000 };
  return data.access_token;
}

function decodeCipher(encoded, secret) {
  if (!encoded || !secret) return null;
  try {
    const plain = decryptMfc(encoded, secret);
    return /^\s*[[{]/.test(plain) ? plain : null;
  } catch {
    return null;
  }
}

function decodeBody(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return {};
  let parsed = null;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    parsed = null;
  }
  if (typeof parsed === 'string') {
    try { return JSON.parse(parsed); } catch { return { message: parsed }; }
  }
  if (!parsed || typeof parsed !== 'object') {
    throw mfcError(502, 'MF Central returned a response that could not be read.');
  }
  if (parsed.reqId != null || parsed.errors || parsed.pan || parsed.data) return parsed;
  const encrypted = typeof parsed.response === 'string' ? parsed.response : '';
  if (encrypted.trim().startsWith('{')) {
    try { return JSON.parse(encrypted); } catch { /* decrypt below */ }
  }
  if (!encrypted) return parsed;
  const { encryptionKey } = mfcConfig();
  if (parsed.signature && !signatureChecksOut(parsed.signature, encrypted)) {
    console.error('[mfc] response signature did not match the MF Central key');
  }
  const plain = decodeCipher(encrypted, encryptionKey);
  if (!plain) throw mfcError(502, 'MF Central returned a response that could not be read.');
  return JSON.parse(plain);
}

function errorText(decoded, fallback) {
  const first = Array.isArray(decoded?.errors) ? decoded.errors[0] : null;
  const message = first?.message || decoded?.message || decoded?.error;
  if (typeof message !== 'string' || !message.trim() || message.length >= 240) return fallback;
  if (/PAN\/PEKRN, Mobile\/Email combination/i.test(message)) {
    return 'MF Central could not find mutual funds for this PAN and mobile number. Use the mobile number registered with your mutual funds.';
  }
  return message.trim();
}

async function encryptedPost(path, payload) {
  const { apiBase, clientId, encryptionKey } = mfcConfig();
  const plain = JSON.stringify(payload);
  const request = encryptMfc(plain, encryptionKey);
  const signature = signRequest(request);
  const token = await accessToken();
  let res;
  try {
    res = await fetch(`${apiBase}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        ClientId: clientId,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ request, signature }),
    });
  } catch {
    throw mfcError(502, 'Could not reach MF Central. Try again.');
  }
  const text = await res.text();
  const decoded = decodeBody(text);
  if (!res.ok || decoded?.errors) {
    throw mfcError(res.status === 422 ? 422 : 502, errorText(decoded, 'MF Central could not complete this request.'));
  }
  return decoded;
}

/**
 * The LAMF portal opens at /api/auth/start?data=<iv hex>:<ciphertext hex>, AES-256-CBC with the
 * raw redirectionEncryptionKey and a random IV. The packet carries our access token, so build it server-side only.
 */
function portalUrl(packet) {
  const { portalBase, redirectKey } = mfcConfig();
  const key = Buffer.from(redirectKey, 'utf8');
  if (key.length !== 32) throw mfcError(500, 'MFC_REDIRECT_KEY must be 32 characters.');
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
  const sealed = Buffer.concat([cipher.update(JSON.stringify(packet), 'utf8'), cipher.final()]);
  const data = `${iv.toString('hex')}:${sealed.toString('hex')}`;
  return `${portalBase}/api/auth/start?data=${encodeURIComponent(data)}`;
}

function signTicket(data) {
  const { clientSecret } = mfcConfig();
  const body = Buffer.from(JSON.stringify(data)).toString('base64url');
  const sig = crypto.createHmac('sha256', clientSecret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function readTicket(ticket) {
  const { clientSecret } = mfcConfig();
  const [body, sig] = String(ticket || '').split('.');
  if (!body || !sig) throw mfcError(400, 'Start the MF Central request again.');
  const expected = crypto.createHmac('sha256', clientSecret).update(body).digest('base64url');
  const left = Buffer.from(sig);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) {
    throw mfcError(400, 'Start the MF Central request again.');
  }
  let data;
  try {
    data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw mfcError(400, 'Start the MF Central request again.');
  }
  if (!data?.exp || Date.now() > data.exp) {
    throw mfcError(400, 'This MF Central request has expired. Verify your PAN again.');
  }
  return data;
}

function amount(value) {
  const number = Number(String(value ?? '').replace(/,/g, ''));
  return Number.isFinite(number) ? number : 0;
}

export function summarizeCas(decoded) {
  const groups = Array.isArray(decoded?.data) ? decoded.data : [];
  const schemes = [];
  for (const group of groups) {
    const rows = Array.isArray(group?.schemes) ? group.schemes : [];
    for (const row of rows) {
      schemes.push({
        amcName: String(row.amcName || '').slice(0, 120),
        schemeName: String(row.schemeName || '').slice(0, 180),
        assetType: String(row.assetType || '').slice(0, 40),
        isin: String(row.isin || '').slice(0, 20),
        folio: String(row.folio || '').slice(0, 40),
        isDemat: row.isDemat === 'Y' ? 'Y' : 'N',
        currentMktValue: amount(row.currentMktValue),
        lienEligibleUnits: String(row.lienEligibleUnits || '').slice(0, 40),
        nav: String(row.nav || '').slice(0, 40),
      });
    }
  }
  const portfolio = Array.isArray(decoded?.portfolio) ? decoded.portfolio : [];
  const marketValue = portfolio.length
    ? portfolio.reduce((sum, row) => sum + amount(row.currentMktValue), 0)
    : schemes.reduce((sum, row) => sum + row.currentMktValue, 0);
  const kept = schemes.filter((row) => row.schemeName || row.currentMktValue > 0).slice(0, 100);
  return {
    investorName: String(decoded?.investorDetails?.investorName || '').slice(0, 120),
    schemeCount: kept.length,
    marketValue: Math.round(marketValue * 100) / 100,
    schemes: kept,
  };
}

/**
 * Start MF Central's LAMF OTP flow and hand back the portal link to open.
 * The portal returns the investor to our URL with ?status=success|error&reqId=….
 */
export async function createCasRequest({ phone, pan, origin }) {
  const normalized = normalizePhone(phone);
  const panValue = String(pan || '').toUpperCase().replace(/\s/g, '');
  if (!isValidIndianPhone(normalized)) throw mfcError(400, 'Enter a valid mobile number first.');
  if (!PAN_PATTERN.test(panValue)) throw mfcError(400, 'PAN verification did not return a valid PAN.');

  const ref = clientRefNo();
  const today = new Date();
  const payload = {
    clientRefNo: ref,
    reqId: '',
    pan: panValue,
    pekrn: '',
    email: '',
    mobile: `+91${normalized}`,
    fromDate: '01-Jan-2000',
    toDate: formatMfcDate(today),
    redirectUrl: returnUrl(origin),
  };
  const result = await encryptedPost('/api/client/V1/casLamfRequest', payload);
  const reqId = result?.reqId;
  if (reqId == null || reqId === '') {
    throw mfcError(502, 'MF Central did not start the holdings request.');
  }
  const ticket = signTicket({
    phone: normalized,
    clientRefNo: String(result.clientRefNo || ref),
    reqId: String(reqId),
    exp: Date.now() + TICKET_MS,
  });
  try {
    await savePhoneThreadFields(normalized, {
      mfcClientRefNo: String(result.clientRefNo || ref),
      mfcReqId: String(reqId),
      mfcStatus: 'pending',
      mfcRequestedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[mfc] could not store the CAS request', err?.message || err);
  }
  const redirectUrl = portalUrl({
    redirectUrl: payload.redirectUrl,
    mobile: payload.mobile,
    pan: payload.pan,
    pekrn: '',
    email: '',
    clientRefNo: String(result.clientRefNo || ref),
    reqId: result.reqId,
    otpRef: result.otpRef || '',
    userSubjectReference: result.userSubjectReference || '',
    token: await accessToken(),
  });
  return { redirectUrl, ticket };
}

/**
 * Record how the investor came back from the portal. This status comes from the browser's
 * return URL, so it marks the flow as completed, not the holdings as verified.
 */
export async function recordCasResult({ phone, ticket, status, reqId }) {
  const normalized = normalizePhone(phone);
  if (!isValidIndianPhone(normalized)) throw mfcError(400, 'Enter a valid mobile number first.');
  const pending = readTicket(ticket);
  if (pending.phone !== normalized) throw mfcError(400, 'Start the MF Central request again.');
  const passed = status === 'success' && String(reqId || '') === pending.reqId;
  try {
    await savePhoneThreadFields(normalized, {
      mfcClientRefNo: pending.clientRefNo,
      mfcReqId: pending.reqId,
      mfcStatus: passed ? 'completed' : 'failed',
      mfcReturnedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[mfc] could not store the MF Central result', err?.message || err);
  }
  return { passed };
}
