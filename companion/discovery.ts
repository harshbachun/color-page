// Wi-Fi discovery: the Android shell broadcasts DISCOVERY_PROBE over UDP to the companion's port, and
// this answers the sender directly with the same JSON as /api/health. The tablet then uses the address
// the answer came from, so it finds the PC on Wi-Fi with nothing typed and nothing remembered (a PC whose
// DHCP address changed is found again). Same port number as the HTTP server, on UDP.
import * as dgram from 'node:dgram';
import { DISCOVERY_PROBE } from '../src/shared/protocol.ts';

export function startDiscovery(port: number, health: () => unknown, log: (s: string) => void): dgram.Socket {
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  let answered = 0, lastNote = 0;
  sock.on('message', (msg, from) => {
    if (msg.length > 64 || msg.toString('utf8').trim() !== DISCOVERY_PROBE) return;
    const reply = Buffer.from(JSON.stringify(health()));
    sock.send(reply, from.port, from.address);
    answered++;
    if (Date.now() - lastNote > 60_000) { lastNote = Date.now(); log(`Wi-Fi discovery: answered a tablet at ${from.address}`); }
  });
  sock.on('error', (e) => log(`Wi-Fi discovery is off (${e.message}); the tablet can still use a typed or remembered address`));
  sock.bind(port, '0.0.0.0');
  void answered;
  return sock;
}
