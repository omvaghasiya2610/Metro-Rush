import { createMetroRushServer } from './app.js';

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';

const { server, db } = createMetroRushServer();

server.listen(PORT, HOST, () => {
  console.log(`[metro-rush-api] Listening on http://${HOST}:${PORT}`);
});

function shutdown() {
  server.close(() => {
    try {
      db.close();
    } catch {
      // Ignore close error
    }
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
