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
  const apiBase = baseUrl();
  return res.status(200).json({
    apiBase,
    apiKey,
    consentId,
    sdkUrl: `${apiBase}/sdk/consent-one.js`,
  });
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
