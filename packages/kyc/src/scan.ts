/**
 * Virus scanning. Production uses ClamAV (clamd, INSTREAM over TCP). The built-in signature scanner
 * only knows the industry test file (EICAR) and is for development and tests: the app refuses to start
 * in production without a real scanner.
 */
import { connect } from 'node:net';

export type ScanResult = { clean: true } | { clean: false; threat: string };
export interface Scanner {
  readonly id: string;
  scan(bytes: Buffer): Promise<ScanResult>;
}

const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

export class SignatureScanner implements Scanner {
  readonly id = 'signature';
  async scan(bytes: Buffer): Promise<ScanResult> {
    return bytes.includes(EICAR, 0, 'latin1') ? { clean: false, threat: 'EICAR-Test-File' } : { clean: true };
  }
}

/** ClamAV daemon client. Any error or unclear answer counts as NOT clean (fail closed). */
export class ClamdScanner implements Scanner {
  readonly id = 'clamav';
  constructor(private readonly host: string, private readonly port: number, private readonly timeoutMs = 15_000) {}

  scan(bytes: Buffer): Promise<ScanResult> {
    return new Promise((resolve) => {
      const sock = connect({ host: this.host, port: this.port });
      let reply = '';
      const done = (r: ScanResult) => { sock.destroy(); resolve(r); };
      sock.setTimeout(this.timeoutMs, () => done({ clean: false, threat: 'scanner-timeout' }));
      sock.on('error', () => done({ clean: false, threat: 'scanner-unavailable' }));
      sock.on('data', (d) => { reply += d.toString('utf8'); });
      sock.on('end', () => {
        const r = reply.replace(/\0/g, '').trim();
        if (/^stream: OK$/.test(r)) done({ clean: true });
        else if (/FOUND$/.test(r)) done({ clean: false, threat: r.replace(/^stream: /, '').replace(/ FOUND$/, '').slice(0, 100) });
        else done({ clean: false, threat: 'scanner-error' });
      });
      sock.on('connect', () => {
        sock.write('zINSTREAM\0');
        for (let i = 0; i < bytes.length; i += 64 * 1024) {
          const chunk = bytes.subarray(i, i + 64 * 1024);
          const len = Buffer.alloc(4); len.writeUInt32BE(chunk.length);
          sock.write(len); sock.write(chunk);
        }
        sock.write(Buffer.alloc(4)); // zero length = end of stream
      });
    });
  }
}
