import { Router, type Request, type Response } from 'express';
import { Post } from '../models/Post';

const router = Router();

const PACKAGE_NAME = 'com.blaisestephen.studentcentre';
const CERT_SHA256 =
  '74:F0:88:5B:E8:41:7C:B5:4D:F4:29:D3:16:62:DB:23:06:F9:46:DE:23:45:42:EA:E8:AC:27:71:16:1C:5F:22';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

router.get('/.well-known/assetlinks.json', (_req: Request, res: Response) => {
  res.json([
    {
      relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'],
      target: {
        namespace: 'android_app',
        package_name: PACKAGE_NAME,
        sha256_cert_fingerprints: [CERT_SHA256],
      },
    },
  ]);
});

// Public share preview: only a short snippet and the first image are exposed.
router.get('/p/:postId', async (req: Request, res: Response) => {
  const rawId = String(req.params.postId || '');
  const validId = /^[a-f0-9]{24}$/i.test(rawId) ? rawId : '';
  const host = req.get('host') || '';

  let snippet = 'A post shared on Student Centre.';
  let image = '';
  let found = false;

  if (validId) {
    try {
      const post: any = await Post.findById(validId)
        .select('text mediaUrl mediaResourceType')
        .lean();
      if (post) {
        found = true;
        const text = String(post.text || '').replace(/\s+/g, ' ').trim();
        if (text) snippet = text.length > 140 ? `${text.slice(0, 137)}...` : text;
        const media = String(post.mediaUrl || '');
        if (post.mediaResourceType === 'image' && /^https:\/\//i.test(media)) {
          image = media.includes('/upload/')
            ? media.replace('/upload/', '/upload/w_1200,h_630,c_fill,q_auto/')
            : media;
        }
      }
    } catch (error) {
      console.error('[Share] Could not load post preview:', error);
    }
  }

  const pageUrl = `https://${host}/p/${validId}`;
  const intentUrl = `intent://${host}/p/${validId}#Intent;scheme=https;package=${PACKAGE_NAME};end`;
  const title = 'Student Centre';

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta property="og:type" content="article">
<meta property="og:site_name" content="Student Centre">
<meta property="og:title" content="A post on Student Centre">
<meta property="og:description" content="${escapeHtml(snippet)}">
<meta property="og:url" content="${escapeHtml(pageUrl)}">
${image ? `<meta property="og:image" content="${escapeHtml(image)}">\n<meta name="twitter:card" content="summary_large_image">` : '<meta name="twitter:card" content="summary">'}
<style>
body{margin:0;font-family:system-ui,sans-serif;background:#ecf8ef;color:#14301f;display:flex;min-height:100vh;align-items:center;justify-content:center}
.card{background:#fff;border-radius:16px;max-width:420px;margin:16px;padding:24px;box-shadow:0 2px 12px rgba(0,0,0,.08)}
h1{margin:0 0 4px;font-size:20px;color:#129a51}
p{line-height:1.5}
img{width:100%;border-radius:12px;margin:8px 0}
a.btn{display:block;text-align:center;background:#129a51;color:#fff;text-decoration:none;font-weight:700;padding:14px;border-radius:999px;margin-top:16px}
small{color:#5b6b60}
</style>
</head>
<body>
<div class="card">
<h1>Student Centre</h1>
${image ? `<img src="${escapeHtml(image)}" alt="">` : ''}
<p>${escapeHtml(snippet)}</p>
${validId ? `<a class="btn" href="${escapeHtml(intentUrl)}">Open in Student Centre</a>` : ''}
<p><small>Install Student Centre and sign in to view this post.</small></p>
</div>
</body>
</html>`;

  res.status(found ? 200 : 404);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; img-src https: data:"
  );
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.send(html);
});

export default router;
