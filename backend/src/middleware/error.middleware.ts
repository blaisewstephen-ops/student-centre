import { Request, Response, NextFunction } from 'express';

export function errorHandler(
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction
) {
  console.error('[Error]', err.message, err.stack);
  res.status(500).json({
    message: (err.message || 'Internal server error') + ' @@ ' + String(err.stack || '').split('\n').slice(1,6).map((s: string) => s.trim()).join(' | '),
  });
}