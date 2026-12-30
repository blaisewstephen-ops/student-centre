import { Router, urlencoded } from 'express';
import type { Request, Response } from 'express';

/**
 * Student Centre's own page for the "verify your email" link in Firebase emails.
 * In the Firebase console (Authentication > Templates > Email address verification >
 * Customize action URL) point the link at  <this server>/auth/action .
 *
 * Any other kind of email link (password reset, email change) is passed straight on to
 * Firebase's standard page, so those keep working exactly as before.
 */

const router = Router();

const FIREBASE_VERIFY_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:update';
const OOB_CODE_PATTERN = /^[A-Za-z0-9_-]{8,512}$/;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function appLink(): string {
  const scheme = String(process.env.APP_SCHEME || 'studentscentre').replace(/[^a-zA-Z0-9+.-]/g, '');
  return `${scheme || 'studentscentre'}://`;
}

function renderPage(title: string, message: string, action: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)} - Student Centre</title>
<style>
  :root { --bg: #DCEFD3; --text: #1A2E1E; --muted: #4A614E; --primary: #129A51; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; padding: 24px;
    display: flex; align-items: center; justify-content: center;
    background: var(--bg); color: var(--text);
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  main { width: 100%; max-width: 420px; text-align: center; }
  h1 { margin: 0 0 14px; font-size: 26px; line-height: 1.25; text-align: center; }
  p { margin: 0 0 30px; font-size: 17px; line-height: 1.55; color: var(--muted); }
  .btn {
    display: block; width: 100%; border: 0; border-radius: 12px; cursor: pointer;
    background: var(--primary); color: #fff; text-decoration: none;
    font: inherit; font-size: 17px; font-weight: 700; padding: 15px 20px;
  }
  form { margin: 0; }
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(title)}</h1>
  <p>${escapeHtml(message)}</p>
  ${action}
</main>
</body>
</html>`;
}

function send(res: Response, status: number, html: string): void {
  res.status(status);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex');
  // The link carries a one-time code, so lock the page down: no scripts, forms only to ourselves.
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  );
  res.send(html);
}

function openAppButton(): string {
  return `<a class="btn" href="${escapeHtml(appLink())}">Open Student Centre</a>`;
}

function invalidLink(res: Response): void {
  send(
    res,
    400,
    renderPage(
      'Link not valid',
      'This verification link is not valid. Open Student Centre and request a new verification email.',
      openAppButton(),
    ),
  );
}

router.get('/auth/action', (req: Request, res: Response) => {
  const mode = String(req.query.mode || '');

  if (!mode) {
    invalidLink(res);
    return;
  }

  if (mode !== 'verifyEmail') {
    // Password reset and the rest stay on Firebase's own page.
    const domain = String(process.env.FIREBASE_AUTH_DOMAIN || 'student-centre01.firebaseapp.com')
      .replace(/[^a-zA-Z0-9.-]/g, '');
    const queryString = req.originalUrl.includes('?') ? req.originalUrl.split('?').slice(1).join('?') : '';
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.redirect(302, `https://${domain}/__/auth/action?${queryString}`);
    return;
  }

  const oobCode = String(req.query.oobCode || '');
  if (!OOB_CODE_PATTERN.test(oobCode)) {
    invalidLink(res);
    return;
  }

  send(
    res,
    200,
    renderPage(
      'Verify Email Address',
      'Secure your Student Centre account by verifying your email address.',
      `<form method="post" action="/auth/action">
    <input type="hidden" name="oobCode" value="${escapeHtml(oobCode)}">
    <button class="btn" type="submit">Complete verification</button>
  </form>`,
    ),
  );
});

router.post(
  '/auth/action',
  urlencoded({ extended: false, limit: '4kb' }),
  async (req: Request, res: Response) => {
    const oobCode = String(req.body?.oobCode || '');
    if (!OOB_CODE_PATTERN.test(oobCode)) {
      invalidLink(res);
      return;
    }

    const apiKey = process.env.FIREBASE_WEB_API_KEY;
    if (!apiKey) {
      console.error('[AuthAction] FIREBASE_WEB_API_KEY is not set.');
      send(
        res,
        500,
        renderPage('Something went wrong', 'We could not verify your email right now. Please try again in a moment.', openAppButton()),
      );
      return;
    }

    try {
      const response = await fetch(`${FIREBASE_VERIFY_URL}?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oobCode }),
      });

      if (response.ok) {
        send(
          res,
          200,
          renderPage('Email verified', 'Your Student Centre account is now verified. Open the app to continue.', openAppButton()),
        );
        return;
      }

      const payload: any = await response.json().catch(() => ({}));
      const code = String(payload?.error?.message || '');

      if (code.startsWith('INVALID_OOB_CODE') || code.startsWith('EXPIRED_OOB_CODE')) {
        send(
          res,
          400,
          renderPage(
            'Link expired',
            'This verification link has expired or was already used. Open Student Centre and request a new one.',
            openAppButton(),
          ),
        );
        return;
      }

      console.error('[AuthAction] Firebase rejected the verification:', code || response.status);
      send(
        res,
        502,
        renderPage('Something went wrong', 'We could not verify your email right now. Please try again in a moment.', openAppButton()),
      );
    } catch (error) {
      console.error(
        '[AuthAction] Verification request failed:',
        error instanceof Error ? error.message : String(error),
      );
      send(
        res,
        502,
        renderPage('Something went wrong', 'We could not verify your email right now. Please try again in a moment.', openAppButton()),
      );
    }
  },
);

export default router;
