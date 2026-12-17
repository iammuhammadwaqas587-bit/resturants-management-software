import { createAndStartCloudServer } from './app';

async function main() {
  const running = await createAndStartCloudServer();
  console.log(
    `[Cloud Control Plane] Listening on http://127.0.0.1:${running.port} (DB: ${running.ctx.config.dbFile})`
  );

  const shutdown = async () => {
    await running.close();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('Failed to start Smart Restaurant OS Cloud Control Plane:', err);
  process.exit(1);
});
