// Copies resolve/Color Page Link.py into Resolve's per-user Scripts menu (Workspace > Scripts).
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const appdata = process.env.APPDATA;
if (!appdata) { console.error('APPDATA is not set (Windows only).'); process.exit(1); }
const dir = join(appdata, 'Blackmagic Design', 'DaVinci Resolve', 'Support', 'Fusion', 'Scripts', 'Utility');
mkdirSync(dir, { recursive: true });
copyFileSync(new URL('../resolve/Color Page Link.py', import.meta.url), join(dir, 'Color Page Link.py'));
console.log(`Installed: ${join(dir, 'Color Page Link.py')}`);
console.log('In Resolve: Workspace > Scripts > Color Page Link (Resolve needs Python 3 installed).');
