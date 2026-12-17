import 'dotenv/config';
import { createAndStartServer } from './server/app';

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  const server = await createAndStartServer({
    mountDevFrontend: isProd
      ? undefined
      : async (app) => {
          const { createServer: createViteServer } = await import('vite');
          const vite = await createViteServer({
            server: { middlewareMode: true },
            appType: 'spa',
          });
          app.use(vite.middlewares);
        },
  });

  console.log(
    `Smart Restaurant OS local server + WebSocket listening on http://${server.config.host}:${server.port} (SQLite WAL: ${server.config.dbFile})`
  );

  const handleSignal = () => {
    server
      .close()
      .then(() => process.exit(0))
      .catch(() => process.exit(1));
  };

  process.on('SIGINT', handleSignal);
  process.on('SIGTERM', handleSignal);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
