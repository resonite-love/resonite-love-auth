import {Router, type Request} from 'express';

export function createBankBalanceRouter(options: {
  origin: string;
  bankOrigin?: string;
  getSession: (request: Request) => Promise<{id: string} | null>;
  request?: typeof fetch;
}) {
  const router = Router();
  const request = options.request ?? fetch;
  router.get('/apps/zoubank/balance', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    if (req.headers.origin && req.headers.origin !== new URL(options.origin).origin) {
      return res.status(403).json({success: false});
    }
    const user = await options.getSession(req);
    if (!user) return res.status(401).json({success: false});
    if (!options.bankOrigin) return res.json({success: true, status: 'disabled'});
    try {
      const url = new URL('/api/user/auth/' + encodeURIComponent(user.id), options.bankOrigin);
      const response = await request(url, {signal: AbortSignal.timeout(5000), redirect: 'error'});
      if (response.status === 404) return res.json({success: true, status: 'not_linked'});
      if (!response.ok) throw new Error('Bank unavailable');
      const wallet = await response.json();
      if (typeof wallet.id !== 'string' || !wallet.id || typeof wallet.balance !== 'string' ||
        wallet.balance.length > 256 || !/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(wallet.balance)) {
        throw new Error('Invalid bank balance');
      }
      return res.json({success: true, status: 'ready', balance: wallet.balance});
    } catch {
      return res.status(502).json({success: false, status: 'unavailable'});
    }
  });
  return router;
}
