import { Router, type Request, type Response } from 'express';
import { AppRelease } from '../models/AppRelease';
import {
  createDownloadUrl,
  findActiveRelease,
  publicView,
} from '../services/app-release.service';

const router = Router();

function originOf(req: Request): string {
  return `https://${req.get('host') || ''}`;
}

router.get('/api/app-release/latest', async (req: Request, res: Response): Promise<void> => {
  res.set('Cache-Control', 'no-store');
  const release = await findActiveRelease();
  res.json({ release: release ? publicView(release, originOf(req)) : null });
});

router.get('/download/latest', async (_req: Request, res: Response): Promise<void> => {
  res.set('Cache-Control', 'no-store');
  const release = await findActiveRelease();
  if (!release) {
    res.status(404).type('text/plain').send('No release is available yet.');
    return;
  }
  res.redirect(302, await createDownloadUrl(release));
});

router.get('/download/release/:versionCode', async (req: Request, res: Response): Promise<void> => {
  res.set('Cache-Control', 'no-store');
  const code = Number(req.params.versionCode);
  const release = Number.isInteger(code)
    ? await AppRelease.findOne({
        versionCode: code,
        status: { $in: ['published', 'superseded'] },
      }).lean()
    : null;
  if (!release) {
    res.status(404).type('text/plain').send('That release is not available.');
    return;
  }
  res.redirect(302, await createDownloadUrl(release));
});

export default router;
