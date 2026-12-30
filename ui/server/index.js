const { createRepository, resolveDbPath } = require('./db');
const { RunManager } = require('./runner');
const { createApp } = require('./app');

const PORT = Number(process.env.UI_PORT || process.env.PORT || 4310);
const HOST = '127.0.0.1';

let repo;
let manager;
let server;

try {
  repo = createRepository(resolveDbPath());
  manager = new RunManager({ repo });
  const app = createApp({ repo, manager });

  server = app.listen(PORT, HOST, () => {
    console.log(`Test Runner UI: http://${HOST}:${PORT}`);
    console.log(`Database: ${repo.dbPath}`);
  });
  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is already in use. Set UI_PORT to another port.`);
    } else {
      console.error(error);
    }
    process.exit(1);
  });
} catch (error) {
  console.error(`Could not start Test Runner UI: ${error.message}`);
  process.exit(1);
}

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  manager?.shutdown();
  const finish = () => {
    try {
      repo?.close();
    } catch {
      // Ignore close errors during shutdown.
    }
    process.exit(0);
  };
  if (server) {
    server.close(finish);
    setTimeout(finish, 1500).unref();
  } else {
    finish();
  }
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
