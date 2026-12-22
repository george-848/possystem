import express, { type Express, type NextFunction, type Response } from 'express';
import {
  adminDb,
  isAdminFirestorePermissionError,
  isAdminFirestoreUnavailable,
  withAdminTimeout,
} from './lib/firebaseAdmin.ts';
import { registerOtpFirestoreAdapter } from './lib/otpService.ts';
import {
  apiRateLimiter,
  attachRequestContext,
  type AuthenticatedRequest,
} from './middleware/auth.ts';
import { gzipCompression } from './middleware/gzipCompression.ts';
import { apiRouter } from './routes/api.ts';

export function createApiApp(): Express {
  registerOtpFirestoreAdapter({
    getDb: () => adminDb,
    isUnavailable: isAdminFirestoreUnavailable,
    isPermissionError: isAdminFirestorePermissionError,
    withTimeout: withAdminTimeout,
  });

  const app = express();
  app.set('trust proxy', 1);
  app.use(gzipCompression);
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  app.use(attachRequestContext);
  app.use('/api', apiRateLimiter, apiRouter);
  app.use('/api', (req, res) => {
    res.status(404).json({
      error: `API route not found: ${req.method} ${req.originalUrl}`,
    });
  });
  app.use(
    (
      err: unknown,
      req: AuthenticatedRequest,
      res: Response,
      _next: NextFunction
    ) => {
      const status =
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : 500;
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Unexpected server error.';
      res.status(status >= 400 && status < 600 ? status : 500).json({
        error: message,
        requestId: req.requestId,
      });
    }
  );
  return app;
}
