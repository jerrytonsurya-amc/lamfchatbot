import { isValidIndianPhone, normalizePhone } from '../shared/phone.js';

function baseUrl() {
  return (process.env.CONSENT_ONE_BASE || 'http://65.1.207.159').replace(/\/$/, '');
}

export function consentConfigHandler(_req, res) {
  const apiKey = process.env.CONSENT_ONE_WEB_KEY || '';
  const consentId = process.env.CONSENT_ONE_ID || 'C000125';
  if (!apiKey) {
    return res.status(500).json({ error: 'Consent is not configured.' });
  }
  return res.status(200).json({
    apiKey,
    consentId,
    sdkPath: '/api/consent/sdk',
    apiBasePath: '/api/consent/proxy',
  });
}

const FORWARDED_HEADERS = ['authorization', 'content-type', 'x-customer-token', 'x-api-key', 'idempotency-key'];

export async function consentSdkHandler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).send('Method not allowed');
  }
  try {
    const upstream = await fetch(`${baseUrl()}/sdk/consent-one.js`);
    const body = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.status(upstream.status).send(body);
  } catch {
    return res.status(502).send('Could not load the terms notice.');
  }
}

function restPath(req) {
  const raw = req.originalUrl || req.url || '';
  const marker = '/api/consent/proxy';
  const idx = raw.indexOf(marker);
  if (idx !== -1) {
    const direct = raw.slice(idx + marker.length);
    if (direct.split('?')[0].startsWith('/v1/')) return direct;
  }
  const upstream = req.query?.upstream;
  const joined = Array.isArray(upstream) ? upstream.join('/') : String(upstream || '');
  if (!joined.startsWith('v1/') && !joined.startsWith('/v1/')) return '';
  const path = `/${joined.replace(/^\/+/, '')}`;
  const params = new URL(raw, 'http://localhost').searchParams;
  params.delete('upstream');
  params.delete('path');
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

/** Browser calls stay on this HTTPS site. The server talks to Consent One. */
export async function consentProxyHandler(req, res) {
  const rest = restPath(req);
  const pathOnly = rest.split('?')[0];
  if (!pathOnly.startsWith('/v1/')) return res.status(404).send('Not found');

  const headers = {};
  for (const name of FORWARDED_HEADERS) {
    const value = req.headers[name];
    if (typeof value === 'string' && value) headers[name] = value;
  }
  const init = { method: req.method, headers };
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    init.body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
    if (!headers['content-type']) headers['content-type'] = 'application/json';
  }
  try {
    const upstream = await fetch(`${baseUrl()}${rest}`, init);
    const body = Buffer.from(await upstream.arrayBuffer());
    const type = upstream.headers.get('content-type');
    if (type) res.setHeader('Content-Type', type);
    return res.status(upstream.status).send(body);
  } catch {
    return res.status(502).send('Could not reach consent.');
  }
}

export async function consentTokenHandler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).send('Method not allowed');
  }
  const appKey = process.env.CONSENT_ONE_APP_KEY || '';
  if (!appKey) return res.status(500).send('Consent is not configured.');

  const rawMobile = req.query?.mobile || req.body?.mobile || '';
  const mobile = normalizePhone(String(rawMobile));
  if (!isValidIndianPhone(mobile)) {
    return res.status(400).send('Enter a valid mobile number.');
  }
  const otpRef = String(req.query?.otp_ref || req.body?.otp_ref || `aira-${mobile}`).slice(0, 120);

  let upstream;
  try {
    upstream = await fetch(`${baseUrl()}/v1/customer-sessions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${appKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ customer_id: mobile, otp_ref: otpRef }),
    });
  } catch {
    return res.status(502).send('Could not start consent.');
  }
  const data = await upstream.json().catch(() => ({}));
  if (!upstream.ok || typeof data.token !== 'string' || !data.token) {
    return res.status(502).send('Could not start consent.');
  }
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).send(data.token);
}
