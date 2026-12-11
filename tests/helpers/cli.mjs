// Run the CLI in-process and capture its output. Network use is trapped: any
// attempt to open a connection during the tests is recorded and refused.

import { mkdtemp, rm } from 'node:fs/promises';
import https from 'node:https';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { main } from '../../skills/scs-assessment/scripts/lib/cli.mjs';

export const networkAttempts = [];
const refuse = (what) => (...args) => {
  networkAttempts.push(`${what}: ${String(args[0]?.href ?? args[0]?.host ?? args[0])}`);
  throw new Error(`network access attempted during tests (${what})`);
};
https.get = refuse('https.get');
https.request = refuse('https.request');
http.get = refuse('http.get');
http.request = refuse('http.request');
net.Socket.prototype.connect = refuse('net.connect');
globalThis.fetch = refuse('fetch');

export async function scs(...args) {
  let out = '';
  let err = '';
  const code = await main(args.map(String), { stdout: { write: (s) => (out += s) }, stderr: { write: (s) => (err += s) } });
  let json = null;
  if (args.includes('--json')) {
    try {
      json = JSON.parse(out);
    } catch {
      json = null;
    }
  }
  return { code, out, err, json, text: out + err };
}

/** A temporary directory, removed when the test file ends. */
export async function tempDir(t, prefix = 'scs-test-') {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
