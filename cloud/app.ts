import http from 'node:http';
import express, { type Express } from 'express';
import { resolveCloudRuntimeConfig, type CloudRuntimeConfig } from './config/runtime';
import { openCloudSqliteDatabase } from './db/sqlite';
import { cloudError, type CloudServerContext } from './lib/security';
import { createCloudControlPlaneRouter } from './routes/authAndControlPlane';
import { createCloudBranchSyncRouter } from './routes/branchSync';

export interface CloudRouterBundle {
  router: express.Router;
  ctx: CloudServerContext;
  close: () => void;
}

export function createCloudApiBundle(configOverrides: Partial<CloudRuntimeConfig> = {}): CloudRouterBundle {
  const baseConfig = resolveCloudRuntimeConfig(process.cwd());
  const config: CloudRuntimeConfig = { ...baseConfig, ...configOverrides };
  const db = openCloudSqliteDatabase(config.dbFile);

  const ctx: CloudServerContext = {
    config,
    db,
    startedAtMs: Date.now(),
  };

  const router = express.Router();
  router.use(createCloudControlPlaneRouter(ctx));
  router.use(createCloudBranchSyncRouter(ctx));
  router.use((_req, res) => cloudError(res, 'NOT_FOUND', 'Cloud API endpoint not found.', 404));

  return {
    router,
    ctx,
    close: () => {
      try {
        db.close();
      } catch {
        // Ignore close error
      }
    },
  };
}

export interface RunningCloudServer {
  app: Express;
  httpServer: http.Server;
  port: number;
  ctx: CloudServerContext;
  close: () => Promise<void>;
}

export async function createAndStartCloudServer(
  configOverrides: Partial<CloudRuntimeConfig> = {}
): Promise<RunningCloudServer> {
  const bundle = createCloudApiBundle(configOverrides);
  const { config } = bundle.ctx;

  const app = express();
  app.set('trust proxy', config.trustProxy ? 1 : false);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(express.json({ limit: '6mb' }));
  app.use('/cloud-api/v1', bundle.router);
  app.use((_req, res) => cloudError(res, 'NOT_FOUND', 'Route not found on Cloud Control Plane.', 404));

  const httpServer = http.createServer(app);
  await new Promise<void>((resolve, reject) => {
    const onErr = (err: Error) => {
      httpServer.off('error', onErr);
      reject(err);
    };
    httpServer.once('error', onErr);
    httpServer.listen(config.port, config.host, () => {
      httpServer.off('error', onErr);
      resolve();
    });
  });

  const addr = httpServer.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : config.port;

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    bundle.close();
  };

  return {
    app,
    httpServer,
    port: actualPort,
    ctx: bundle.ctx,
    close,
  };
}
