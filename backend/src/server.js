import http from 'node:http';
import { env, getMissingConfigWarnings } from './config/env.js';
import { getPool } from './db/pool.js';
import { createApp } from './app.js';
import { attachSocketServer } from './services/socketService.js';

let io = null;
const app = createApp({ getIo: () => io });
const httpServer = http.createServer(app);
io = attachSocketServer({ httpServer, getDb: getPool, config: env });

const missing = getMissingConfigWarnings(env);
if (missing.length > 0) {
  console.warn(
    `[BookBridge] Configuration warning — missing in backend/.env: ${missing.join(', ')}`
  );
}

httpServer.listen(env.port, () => {
  console.log(
    `[BookBridge] Backend API & Socket.IO listening on http://localhost:${env.port} (${env.nodeEnv})`
  );
  console.log(`[BookBridge] Restricted college domain: @${env.allowedEmailDomain}`);
});

function shutdown() {
  io?.close();
  httpServer.close(() => {
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
