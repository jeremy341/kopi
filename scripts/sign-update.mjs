// Signs each file named on the command line with the private key in UPDATE_SIGNING_KEY, writing
// FILE.sig beside it. The signature is the raw 64-byte Ed25519 signature.
//
// With no key set it signs nothing and says so. The release still goes out, unsigned, and an updated
// app with a public key will refuse it. That is the fail-closed state the update check is built for.

import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const pem = process.env.UPDATE_SIGNING_KEY ?? '';
if (!pem.trim()) {
  console.log('UPDATE_SIGNING_KEY is not set, so nothing was signed.');
  process.exit(0);
}

const key = createPrivateKey(pem);
for (const file of process.argv.slice(2)) {
  writeFileSync(`${file}.sig`, sign(null, readFileSync(file), key));
  console.log(`Signed ${file}`);
}
