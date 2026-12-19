import { Request, Response, NextFunction } from 'express';

export function errorHandler(
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction
) {
  console.error('[Error]', err.message, err.stack);
  res.status(500).json({
    message: err.message || 'Internal server error',
  });
}