import express, { type Express } from 'express';
import { apiRateLimiter, attachRequestContext } from './middleware/auth.ts';
import { apiRouter } from './routes/api.ts';

export function createApiApp(): Express {
  const app = express();
  app.set('trust proxy', 1);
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
  return app;
}
