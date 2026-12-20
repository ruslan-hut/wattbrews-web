// Starts the mock backend and `ng serve` pointed at it. Ctrl+C stops both.
// The environment files are regenerated for the mock; the next `npm start`
// or `npm run build` regenerates them from .env.

import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const port = process.env.MOCK_PORT || '8787';
const env = {
  ...process.env,
  API_BASE_URL: `http://localhost:${port}/api/v1`,
  WS_BASE_URL: `ws://localhost:${port}/ws`,
};

const setEnv = spawnSync('node', ['scripts/set-env.js'], { cwd: root, env, stdio: 'inherit' });
if (setEnv.status !== 0) process.exit(setEnv.status ?? 1);

const children = [
  spawn('node', ['scripts/stand/mock-server.mjs'], { cwd: root, env, stdio: 'inherit' }),
  spawn('npx', ['ng', 'serve', '--port', process.env.STAND_PORT || '4200'], { cwd: root, env, stdio: 'inherit' }),
];

const stop = () => {
  for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const c of children) c.on('exit', code => {
  stop();
  process.exitCode = code ?? 0;
});
