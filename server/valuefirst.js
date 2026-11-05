const TOKEN_URL = 'https://api.myvfirst.com/psms/api/messages/token?action=generate';
const SEND_URL = 'https://api.myvfirst.com/psms/servlet/psms.JsonEservice';

const ERROR_TEXT = {
  28673: 'Destination number not numeric',
  28674: 'Destination number empty',
  28675: 'Sender address empty',
  28676: 'Template mismatch',
  28677: 'UDH is invalid or the message was marked as spam',
  28678: 'Coding is invalid',
  28679: 'SMS text is empty',
  28680: 'Invalid sender ID',
  28681: 'Invalid message, duplicate message, or submit failed',
  28682: 'Invalid receiver',
  28694: 'Invalid template info',
  28702: 'Invalid DLT parameters',
  28703: 'Invalid DLT content type',
  28704: 'Invalid authorization',
  52992: 'Username or password incorrect',
  52995: 'Daily credit limit reached',
  57089: 'Contract expired',
  57090: 'User credit expired',
  57091: 'User disabled',
  65280: 'Service temporarily unavailable',
};

let cachedToken = null;

function requireConfig() {
  const username = (process.env.VF_USER_ID || '').trim();
  const password = process.env.VF_PASSWORD || '';
  const sender = (process.env.VF_SENDER_ID || '').trim();
  const templateId = (process.env.VF_TEMPLATE_ID || '').trim();
  const templateText = (process.env.VF_TEMPLATE_TEXT || '').trim();
  const entityId = (process.env.VF_PRINCIPAL_ENTITY_ID || '').trim();

  if (!username || !password || !sender || !templateId || !templateText) {
    throw new Error('ValueFirst SMS is not configured');
  }
  if (templateText.split('{#numeric#}').length !== 2) {
    throw new Error('VF_TEMPLATE_TEXT must contain one {#numeric#} placeholder');
  }

  return { username, password, sender, templateId, templateText, entityId };
}

function clearToken() {
  cachedToken = null;
}

function tokenStillValid(entry) {
  if (!entry?.token || !entry.expiresAt) return false;
  return Date.now() < entry.expiresAt - 5 * 60 * 1000;
}

function parseExpiry(expiryDate) {
  if (!expiryDate) return Date.now() + 6 * 24 * 60 * 60 * 1000;
  const parsed = Date.parse(String(expiryDate).replace(' ', 'T'));
  if (Number.isNaN(parsed)) return Date.now() + 6 * 24 * 60 * 60 * 1000;
  return parsed;
}

async function fetchToken(username, password) {
  const authorization = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { Authorization: authorization },
    signal: AbortSignal.timeout(15000),
  });
  const raw = await res.text();
  let data = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    data = null;
  }
  if (!res.ok || !data?.token) {
    const detail = res.status === 403
      ? 'ValueFirst 403 Forbidden. Whitelist this server IP to send the OTP.'
      : `ValueFirst token request failed (${res.status}).`;
    throw new Error(detail);
  }
  return {
    token: data.token,
    expiresAt: parseExpiry(data.expiryDate),
  };
}

async function getToken() {
  const { username, password } = requireConfig();
  if (tokenStillValid(cachedToken)) return cachedToken.token;
  cachedToken = await fetchToken(username, password);
  return cachedToken.token;
}

export function buildOtpPayload(phone10, otp) {
  const { sender, templateId, templateText, entityId } = requireConfig();
  const [before, after] = templateText.split('{#numeric#}');
  const text = `${before}${otp}${after}`;
  const sms = {
    '@UDH': '0',
    '@CODING': '1',
    '@TEXT': text,
    '@TEMPLATEINFO': `${templateId}~${otp}`,
    '@PROPERTY': '0',
    '@ID': '1',
    ADDRESS: [
      {
        '@FROM': sender,
        '@TO': `91${phone10}`,
        '@SEQ': '1',
        '@TAG': 'lamf-otp',
      },
    ],
  };
  if (entityId) sms['@ENTITYID'] = entityId;

  return {
    '@VER': '1.2',
    USER: {},
    DLR: { '@URL': '' },
    SMS: [sms],
  };
}

function errorCode(node) {
  if (!node || typeof node !== 'object') return '';
  return String(node.CODE ?? node.Code ?? node.code ?? '');
}

function describe(code) {
  const known = ERROR_TEXT[Number(code)];
  return known ? `${code} ${known}` : String(code || 'unknown');
}

function extractResult(data) {
  const ack = data?.MESSAGEACK || data?.messageack;
  if (!ack) {
    throw new Error('ValueFirst returned an unexpected response');
  }

  const topErr = ack.Err || ack.ERR || ack.Error;
  if (topErr) {
    throw new Error(`ValueFirst rejected the message (${describe(errorCode(topErr))})`);
  }

  const guidNode = Array.isArray(ack.GUID) ? ack.GUID[0] : ack.GUID;
  const errNode = guidNode?.ERROR || guidNode?.Error;
  const code = errorCode(errNode);
  if (errNode && code && code !== '0') {
    throw new Error(`ValueFirst rejected the message (${describe(code)})`);
  }

  const guid = guidNode?.GUID || guidNode?.Guid;
  if (!guid) throw new Error('ValueFirst did not return a message id');
  return { guid: String(guid) };
}

async function postMessage(payload, allowRetry) {
  const token = await getToken();
  const res = await fetch(SEND_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });
  const raw = await res.text();

  if ((res.status === 401 || res.status === 403) && allowRetry) {
    clearToken();
    return postMessage(payload, false);
  }

  let data = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    data = null;
  }

  if (!res.ok || !data) {
    const snippet = raw.replace(/\s+/g, ' ').slice(0, 240);
    throw new Error(`ValueFirst send failed (${res.status}) ${snippet}`);
  }

  return extractResult(data);
}

/** Send the approved OTP template to a 10-digit Indian mobile. */
export async function sendOtpSms(phone10, otp) {
  if (!/^[6-9]\d{9}$/.test(phone10)) {
    throw new Error('Invalid phone number');
  }
  if (!/^\d{4,8}$/.test(otp)) {
    throw new Error('Invalid OTP');
  }
  const payload = buildOtpPayload(phone10, otp);
  return postMessage(payload, true);
}
