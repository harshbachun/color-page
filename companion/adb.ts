// Keeps the tablet's USB route up: whenever an Android device with Color Page installed is attached
// to adb (USB, or wireless debugging), forward its 127.0.0.1:47620 to this companion with
// `adb reverse`. adb drops the forward each time the cable is replugged or the tablet sleeps its USB
// link, so this watches `adb devices` instead of relying on `npm run tablet` having been run once.
// Nothing happens if adb is not installed.

import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { COMPANION_PORT } from '../src/shared/protocol.ts';

const run = promisify(execFile);
const PACKAGE = 'local.dev.colorpage';
const EVERY_MS = 2500;

export function findAdb(): string | null {
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const roots = [
    process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT,
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk'),
  ].filter(Boolean) as string[];
  for (const r of roots) {
    const p = path.join(r, 'platform-tools', exe);
    if (fs.existsSync(p)) return p;
  }
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const p = path.join(dir, exe);
    if (dir && fs.existsSync(p)) return p;
  }
  return null;
}

interface Attached { transport: string; serial: string; model: string; usb: boolean }

function parseDevices(out: string): Attached[] {
  const list: Attached[] = [];
  for (const line of out.split(/\r?\n/)) {
    // Wireless-debugging serials contain spaces, so split on the state word, and address by transport id.
    const m = line.match(/^(.+?)\s+device\s(.*)$/);
    if (!m) continue;
    const transport = m[2].match(/transport_id:(\d+)/)?.[1];
    if (!transport) continue;
    const serial = m[1].trim();
    list.push({ transport, serial, model: m[2].match(/model:(\S+)/)?.[1] ?? 'Android', usb: !serial.includes('._adb-tls-connect') && !/:\d+$/.test(serial) });
  }
  return list;
}

const live = new Map<string, Attached>(); // transport id -> device whose route is set up

/** Which adb transports currently carry a Color Page route. */
export function adbRoutes(): { usb: boolean; wireless: boolean } {
  let usb = false, wireless = false;
  for (const d of live.values()) { if (d.usb) usb = true; else wireless = true; }
  return { usb, wireless };
}

/** Starts the watcher. `log` gets one line when a tablet's route is set up, and when it goes.
 *  Resolves after the first check, so connections can be labelled USB / wireless debugging from the start. */
export function watchAdb(port: number, log: (s: string) => void): Promise<void> {
  const adb = findAdb();
  if (!adb) return Promise.resolve();
  const ready = live;
  const skip = new Set<string>(); // transports without Color Page
  let busy = false;

  const adbRun = (args: string[]) => run(adb, args, { timeout: 8000, windowsHide: true });

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const { stdout } = await adbRun(['devices', '-l']);
      const now = parseDevices(stdout);
      const ids = new Set(now.map((d) => d.transport));
      for (const [id, d] of ready) {
        if (!ids.has(id)) { ready.delete(id); log(`Tablet ${d.usb ? 'unplugged from USB' : 'left wireless debugging'} (${d.model})`); }
      }
      for (const id of skip) if (!ids.has(id)) skip.delete(id);
      for (const d of now) {
        if (skip.has(d.transport)) continue;
        if (ready.has(d.transport)) {
          // Re-check now and then: the forward can vanish without the transport changing.
          const { stdout: rl } = await adbRun(['-t', d.transport, 'reverse', '--list']);
          if (rl.includes(`tcp:${COMPANION_PORT} tcp:${port}`)) continue;
        } else {
          const { stdout: pm } = await adbRun(['-t', d.transport, 'shell', 'pm', 'path', PACKAGE]).catch(() => ({ stdout: '' }));
          if (!pm.includes('package:')) { skip.add(d.transport); continue; }
        }
        await adbRun(['-t', d.transport, 'reverse', `tcp:${COMPANION_PORT}`, `tcp:${port}`]);
        if (!ready.has(d.transport)) log(`Tablet on ${d.usb ? 'USB' : 'wireless debugging'} (${d.model}): route ready`);
        ready.set(d.transport, d);
      }
    } catch {
      // adb busy, starting its server, or a device mid-authorisation: try again next tick
    } finally {
      busy = false;
    }
  }
  setInterval(() => void tick(), EVERY_MS).unref();
  return tick();
}
