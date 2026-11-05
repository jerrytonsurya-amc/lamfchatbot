import { getEmbedApiBase } from './embedApi.js';

function apiUrl(path) {
  return `${getEmbedApiBase().replace(/\/$/, '')}${path}`;
}

async function postJson(path, body, fallback) {
  let res;
  try {
    res = await fetch(apiUrl(path), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(fallback);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || fallback);
  return data;
}

export async function loadDigioClient() {
  const res = await fetch(apiUrl('/api/digio/config'));
  const config = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(config.error || 'Could not load DigiLocker.');
  const sdkUrl = config.environment === 'production'
    ? 'https://app.digio.in/sdk/v11/digio.js'
    : 'https://ext.digio.in/sdk/v11/digio.js';
  await loadScript(sdkUrl);
  return config;
}

const scriptLoads = new Map();

function loadScript(src) {
  if (typeof window !== 'undefined' && window.Digio) return Promise.resolve();
  if (scriptLoads.has(src)) return scriptLoads.get(src);
  const pending = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Could not load DigiLocker.'));
    document.head.appendChild(script);
  });
  scriptLoads.set(src, pending);
  return pending;
}

function describeDigioFailure(response) {
  const message = String(response?.message || '').trim();
  const code = String(response?.error_code || '').trim();
  const stateMessage = String(
    response?.last_state?.error?.message
    || response?.last_state?.message
    || response?.last_state?.result?.message
    || ''
  ).trim();
  const parts = [];
  if (message && !/^kyc process cancelled$/i.test(message)) parts.push(message);
  if (stateMessage && !parts.includes(stateMessage)) parts.push(stateMessage);
  if (code && code !== 'CANCELLED' && !parts.some((part) => part.includes(code))) {
    parts.push(`Digio ${code}`);
  }
  if (parts.length) return parts.join('. ');
  if (code === 'CANCELLED') return 'DigiLocker was closed before PAN verification finished.';
  return 'DigiLocker verification was not completed.';
}

let activeVerification = null;

/**
 * Open DigiLocker in its own window. An embedded frame makes DigiLocker drop
 * the session and ask for Aadhaar, PIN, and OTP a second time.
 * Call this directly from the button click so the browser allows the window.
 */
export function verifyPanWithDigio(phone, environment) {
  if (activeVerification) return activeVerification;
  if (typeof window.Digio !== 'function') {
    throw new Error('DigiLocker is still loading. Please try again.');
  }

  activeVerification = new Promise((resolve, reject) => {
    let digio;
    const fail = (err) => {
      try {
        digio?.cancel();
      } catch {
        /* window may already be closed */
      }
      reject(err instanceof Error ? err : new Error('Could not verify PAN.'));
    };

    const finishFromServer = (requestId, fallback) => {
      postJson('/api/digio/result', { requestId }, fallback || 'Could not read the verified PAN.')
        .then(resolve)
        .catch((err) => {
          const server = err.message || '';
          if (fallback && /not complete yet/i.test(server)) {
            reject(new Error(fallback));
            return;
          }
          reject(new Error(server || fallback));
        });
    };

    digio = new window.Digio({
      environment: environment === 'production' ? 'production' : 'sandbox',
      is_iframe: false,
      theme: {
        primaryColor: '#1c1c1c',
        secondaryColor: '#1c1c1c',
      },
      callback(response) {
        const requestId = response?.digio_doc_id;
        if (response?.error_code) {
          const fallback = describeDigioFailure(response);
          if (!requestId) {
            reject(new Error(fallback));
            return;
          }
          finishFromServer(requestId, fallback);
          return;
        }
        finishFromServer(requestId, 'Could not read the verified PAN.');
      },
    });

    try {
      digio.init();
    } catch {
      reject(new Error('Could not open DigiLocker. Allow pop-ups for this site and try again.'));
      return;
    }
    if (!digio.popup) {
      reject(new Error('Allow pop-ups for this site so DigiLocker can open. The verification window was blocked.'));
      return;
    }

    postJson('/api/digio/session', { phone }, 'Could not start DigiLocker verification.')
      .then((session) => {
        digio.submit(session.requestId, session.identifier, session.accessToken);
      })
      .catch(fail);
  }).finally(() => {
    activeVerification = null;
  });

  return activeVerification;
}
