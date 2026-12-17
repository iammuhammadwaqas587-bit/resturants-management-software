import { createAndStartServer } from './app';

async function main() {
  const server = await createAndStartServer({
    configOverrides: {
      isProduction: true,
    },
  });

  console.log(
    `Smart Restaurant OS production server listening on http://${server.config.host}:${server.port} (SQLite WAL: ${server.config.dbFile})`
  );

  const handleSignal = () => {
    server
      .close()
      .then(() => process.exit(0))
      .catch((err) => {
        console.error('Error during server shutdown:', err);
        process.exit(1);
      });
  };

  process.on('SIGINT', handleSignal);
  process.on('SIGTERM', handleSignal);
}

main().catch((err) => {
  console.error('Failed to start Smart Restaurant OS production server:', err);
  process.exit(1);
});
