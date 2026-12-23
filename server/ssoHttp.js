import { createSsoRedirect } from './sso.js';

export function ssoLoginHandler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const result = createSsoRedirect({
      phone: req.body?.phone,
      session: req.body?.session,
    });
    return res.status(200).json(result);
  } catch (err) {
    const status = err.statusCode || 500;
    if (status >= 500) console.error('[sso]', err.message);
    return res.status(status).json({
      error: err.expose ? err.message : 'Could not open the website login.',
    });
  }
}
