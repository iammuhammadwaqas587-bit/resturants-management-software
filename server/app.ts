import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type Express } from 'express';
import { resolveRuntimeConfig, type RuntimeConfig } from './config/runtime';
import { LocalSqliteStore } from './db/store';
import { sendError, type ServerContext } from './lib/http';
import { setupWebSocketHub } from './lib/ws';
import { createAuthAndCompanyRouter } from './routes/authAndCompany';
import { createCloudSyncRouter } from './routes/cloudSync';
import { createInventoryAndDeploymentRouter } from './routes/inventoryAndDeployment';
import { createMenuAndTablesRouter } from './routes/menuAndTables';
import { createOrdersAndKdsRouter } from './routes/ordersAndKds';
import { createPosAndFinanceRouter } from './routes/posAndFinance';
import { createSystemRouter } from './routes/system';
import { startCloudSyncWorker, stopCloudSyncWorker } from './lib/syncEngine';

export interface StartServerOptions {
  appRootDir?: string;
  configOverrides?: Partial<RuntimeConfig>;
  mountDevFrontend?: (app: Express, httpServer: http.Server, config: RuntimeConfig) => Promise<void>;
}

export interface RunningServer {
  app: Express;
  httpServer: http.Server;
  store: LocalSqliteStore;
  config: RuntimeConfig;
  port: number;
  close: () => Promise<void>;
}

export async function createAndStartServer(options: StartServerOptions = {}): Promise<RunningServer> {
  const baseConfig = resolveRuntimeConfig(options.appRootDir ?? process.cwd());
  const config: RuntimeConfig = {
    ...baseConfig,
    ...options.configOverrides,
  };

  const startedAtMs = Date.now();
  const store = new LocalSqliteStore(config);
  const ws = setupWebSocketHub(store);
  startCloudSyncWorker(store);

  const app = express();
  app.set('trust proxy', config.trustProxy ? 1 : false);
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    } else {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, Idempotency-Key, X-Table-Session-Token, Accept'
    );
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '4mb' }));

  const ctx: ServerContext = {
    config,
    store,
    startedAtMs,
    ws,
  };

  const api = express.Router();
  api.use(createSystemRouter(ctx));
  api.use(createAuthAndCompanyRouter(ctx));
  api.use(createMenuAndTablesRouter(ctx));
  api.use(createOrdersAndKdsRouter(ctx));
  api.use(createPosAndFinanceRouter(ctx));
  api.use(createInventoryAndDeploymentRouter(ctx));
  api.use(createCloudSyncRouter(ctx));

  app.use('/api/v1', api);
  app.use('/api/*', (_req, res) => {
    return sendError(res, 'NOT_FOUND', 'API endpoint not found.', 404);
  });

  const httpServer = http.createServer(app);
  httpServer.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (pathname === '/ws/local') {
      ws.handleUpgrade(request, socket, head);
    } else {
      socket.destroy();
    }
  });

  if (options.mountDevFrontend && !config.isProduction) {
    await options.mountDevFrontend(app, httpServer, config);
  } else {
    if (fs.existsSync(config.distDir)) {
      app.use(express.static(config.distDir));
      app.get('*', (_req, res) => {
        const indexFile = path.join(config.distDir, 'index.html');
        if (fs.existsSync(indexFile)) {
          return res.sendFile(indexFile);
        }
        return res.status(404).send('Frontend build not found.');
      });
    }
  }

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      httpServer.off('error', onError);
      reject(err);
    };
    httpServer.once('error', onError);
    httpServer.listen(config.port, config.host, () => {
      httpServer.off('error', onError);
      resolve();
    });
  });

  const address = httpServer.address();
  const actualPort = typeof address === 'object' && address ? address.port : config.port;

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    stopCloudSyncWorker();
    await ws.close();
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
    store.close();
  };

  return {
    app,
    httpServer,
    store,
    config,
    port: actualPort,
    close,
  };
}
