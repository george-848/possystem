import type { IncomingMessage, ServerResponse } from 'http';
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
import { apiRouter } from './routes/api.ts';

function createVercelApiApp(): Express {
  registerOtpFirestoreAdapter({
    getDb: () => adminDb,
    isUnavailable: isAdminFirestoreUnavailable,
    isPermissionError: isAdminFirestorePermissionError,
    withTimeout: withAdminTimeout,
  });

  const app = express();
  app.set('trust proxy', 1);

  const jsonParser = express.json({
    limit: '1mb',
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
    },
  });
  app.use((req, res, next) => {
    const hasPreParsedBody =
      (req.body !== undefined &&
        req.body !== null &&
        typeof req.body === 'object' &&
        !Buffer.isBuffer(req.body)) ||
      Boolean((req as { readableEnded?: boolean }).readableEnded);
    if (hasPreParsedBody) {
      next();
      return;
    }
    jsonParser(req, res, next);
  });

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

let cachedApp: Express | null = null;

function getVercelApp(): Express {
  if (!cachedApp) {
    cachedApp = createVercelApiApp();
  }
  return cachedApp;
}

export default async function vercelHandler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  try {
    const app = getVercelApp();
    await new Promise<void>((resolve, reject) => {
      res.once('finish', resolve);
      res.once('close', resolve);
      app(req as express.Request, res as express.Response, (err?: unknown) => {
        if (err) {
          reject(err);
          return;
        }
        if (!res.writableEnded && !res.headersSent) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'API route not found.' }));
        }
        resolve();
      });
    });
  } catch (err) {
    console.error('Vercel API handler error:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          error:
            err instanceof Error && err.message
              ? err.message
              : 'Unexpected serverless handler error.',
          code: 'vercel_handler_error',
        })
      );
    }
  }
}
