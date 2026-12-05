// Makes the Ed25519 key pair that signs kopi's updates. Run it once, on the maintainer's machine.
//
// It writes the private key to update-signing-key.pem in the current folder (git-ignored). Store that
// key as the repository secret UPDATE_SIGNING_KEY, then delete the file. It prints the public key as hex.
// Paste that into PUBLIC_KEY_HEX in windows/media/src/update.rs and into Release.publicKeyHex in
// Sources/LyricsCore/Release.swift. Until then, updates are not signature-checked.

import { generateKeyPairSync } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';

const file = 'update-signing-key.pem';
if (existsSync(file)) {
  console.error(`${file} already exists. Refusing to overwrite a key.`);
  process.exit(1);
}

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
// The last 32 bytes of the SubjectPublicKeyInfo are the raw Ed25519 public key.
const raw = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);

console.log(`Private key written to ${file}.`);
console.log('Store it as the repository secret UPDATE_SIGNING_KEY, then delete the file.');
console.log(`Public key (hex): ${raw.toString('hex')}`);
