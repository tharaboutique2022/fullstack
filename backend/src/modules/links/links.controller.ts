import type { Request, Response } from 'express';
import { env } from '../../config/env';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCHEME = 'tharaboutique';

/** iOS universal links: which app may open which paths. Empty until IOS_APP_ID is set. */
export function appleAppSiteAssociation(_req: Request, res: Response): void {
  const appID = env.links.iosAppId;
  res.type('application/json').json({
    applinks: {
      apps: [],
      details: appID ? [{ appID, paths: ['/p/*', '/s/*'] }] : [],
    },
  });
}

/** Android app links verification. Empty until ANDROID_SHA256_FINGERPRINTS is set. */
export function assetLinks(_req: Request, res: Response): void {
  const fingerprints = env.links.androidSha256Fingerprints;
  res.type('application/json').json(
    fingerprints.length
      ? [
          {
            relation: ['delegate_permission/common.handle_all_urls'],
            target: {
              namespace: 'android_app',
              package_name: env.links.androidPackage,
              sha256_cert_fingerprints: fingerprints,
            },
          },
        ]
      : []
  );
}

/** Small landing page for a shared link opened without the app. It never reads the database. */
export function sharePage(kind: 'product' | 'provider') {
  return (req: Request, res: Response): void => {
    const id = String(req.params.id ?? '');
    if (!UUID.test(id)) {
      res.status(404).type('text/plain').send('Not found');
      return;
    }
    const path = kind === 'product' ? 'p' : 's';
    const appUrl = `${SCHEME}://${path}/${id}`;
    const label = kind === 'product' ? 'product' : 'service provider';
    res
      .status(200)
      .type('text/html')
      .send(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
          `<title>${env.appName}</title></head><body style="font-family:sans-serif;text-align:center;padding:48px 16px">` +
          `<h1>${env.appName}</h1><p>Open this ${label} in the app.</p>` +
          `<p><a href="${appUrl}" style="display:inline-block;padding:12px 24px;background:#AD1457;color:#fff;border-radius:8px;text-decoration:none">Open in app</a></p>` +
          `</body></html>`
      );
  };
}
