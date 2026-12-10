import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { loadPublicSeeds, openDatabase } from './db';
import { ApiServer } from './server';

const APP_VERSION = '2.4.0-ts';

interface CliArgs {
  addr: string;
  dbPath: string;
  seedDir: string;
  uploadDir: string;
  selfTest: boolean;
  showVersion: boolean;
  forceReseed: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    addr: '127.0.0.1:3101',
    dbPath: './mojuan.db',
    seedDir: '../public/seed',
    uploadDir: '',
    selfTest: false,
    showVersion: false,
    forceReseed: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--addr' && argv[i + 1]) {
      args.addr = argv[++i];
    } else if (a.startsWith('--addr=')) {
      args.addr = a.slice(7);
    } else if (a === '--db' && argv[i + 1]) {
      args.dbPath = argv[++i];
    } else if (a.startsWith('--db=')) {
      args.dbPath = a.slice(5);
    } else if (a === '--seed-dir' && argv[i + 1]) {
      args.seedDir = argv[++i];
    } else if (a.startsWith('--seed-dir=')) {
      args.seedDir = a.slice(11);
    } else if (a === '--upload-dir' && argv[i + 1]) {
      args.uploadDir = argv[++i];
    } else if (a.startsWith('--upload-dir=')) {
      args.uploadDir = a.slice(13);
    } else if (a === '--self-test') {
      args.selfTest = true;
    } else if (a === '--version' || a === '-v') {
      args.showVersion = true;
    } else if (a === '--reseed') {
      args.forceReseed = true;
    }
  }
  if (!args.uploadDir) {
    args.uploadDir = path.join(path.dirname(path.resolve(args.dbPath)), 'uploads');
  }
  return args;
}

function runSelfTest(): void {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mojuan-ts-selftest-'));
  try {
    const dbPath = path.join(tmpDir, 'selftest.db');
    const db = openDatabase(dbPath);
    try {
      const now = Date.now();
      db.prepare(
        `INSERT INTO users (id, username, display_name, password_hash, role, created_at, updated_at)
         VALUES ('usr_test', 'selftest', 'SelfTest', 'hash', 'admin', ?, ?)`,
      ).run(now, now);

      const row = db
        .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE id = 'usr_test'`)
        .get() as { cnt: number };
      if (Number(row?.cnt ?? 0) !== 1) {
        throw new Error(`unexpected user count: ${row?.cnt}`);
      }
      console.log('SELF_TEST_OK');
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function splitHostPort(addr: string): { host: string; port: number } {
  const lastColon = addr.lastIndexOf(':');
  if (lastColon === -1) {
    return { host: '127.0.0.1', port: 3101 };
  }
  const host = addr.slice(0, lastColon) || '127.0.0.1';
  const port = Number.parseInt(addr.slice(lastColon + 1), 10);
  if (!Number.isFinite(port) || port <= 0) {
    throw new Error(`Invalid --addr port: ${addr}`);
  }
  return { host, port };
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));

  if (args.showVersion) {
    console.log(`mojuan-api ${APP_VERSION}`);
    return;
  }

  if (args.selfTest) {
    runSelfTest();
    return;
  }

  const db = openDatabase(args.dbPath);
  const seedRes = loadPublicSeeds(db, args.seedDir, args.forceReseed);
  console.log(
    `mojuan-api ${APP_VERSION} initialized: publicBanks=${seedRes.publicBanks} publicQuestions=${seedRes.publicQuestions} (loadedNow=${seedRes.loaded}) uploadDir=${args.uploadDir}`,
  );

  const apiServer = new ApiServer(db, APP_VERSION, args.seedDir, args.uploadDir);
  const httpServer = http.createServer(apiServer.requestListener());
  httpServer.headersTimeout = 15_000;

  const { host, port } = splitHostPort(args.addr);
  httpServer.listen(port, host, () => {
    console.log(`listening on http://${host}:${port}`);
  });

  const shutdown = () => {
    httpServer.close(() => {
      try {
        db.close();
      } catch {
        // ignore close errors
      }
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main();
