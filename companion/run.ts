// `npm run companion`: runs companion/server.ts and starts it again if it stops by itself. A companion
// that died (it once exited with code 4 and no message) left the tablet waiting until someone noticed;
// now the tablet reconnects within seconds. Ctrl+C stops both. After 5 crashes in a minute it gives up,
// since something is wrong that a restart will not fix (see ~/.color-page/companion.log).
import { spawn, type ChildProcess } from 'node:child_process';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.ts');
const say = (s: string) => console.log(`${new Date().toLocaleTimeString()}  ${s}`);
let child: ChildProcess | null = null;
let stopping = false;
const crashes: number[] = [];

function start() {
  child = spawn(process.execPath, [SERVER], { stdio: 'inherit', env: process.env });
  child.on('exit', (code, signal) => {
    child = null;
    if (stopping) process.exit(0);
    if (code === 78) process.exit(1); // could not start (port in use): a restart will not help
    const now = Date.now();
    crashes.push(now);
    while (crashes.length && now - crashes[0] > 60_000) crashes.shift();
    if (crashes.length >= 5) { say('The companion stopped 5 times in a minute; not restarting. See ~/.color-page/companion.log'); process.exit(code ?? 1); }
    say(`The companion stopped (${signal ?? `code ${code}`}); starting it again`);
    setTimeout(start, 1000);
  });
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(sig, () => {
    stopping = true;
    if (!child) process.exit(0);
    child.kill(sig);
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
start();
