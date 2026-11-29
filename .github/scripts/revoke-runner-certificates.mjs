// Revokes the Apple Development certificates whose private keys are on this
// macOS runner, through the App Store Connect API ("Mobile native release").
//
// Automatic signing makes a new development certificate on every runner to
// sign the archive, and Apple caps how many a team may have. The runner and
// its keychain are thrown away after the job, so the certificate is useless
// afterwards; without this, iOS releases stop at "Your account has reached
// the maximum number of certificates".
//
// Env: KEY (the .p8's contents), KEY_ID, ISSUER_ID, and HASHES, the SHA-1
// fingerprints of this runner's development identities (`security
// find-identity`). Only a certificate with one of those fingerprints is
// revoked, so a person's own certificate and another run's stay.
import crypto from 'node:crypto';

const { KEY, KEY_ID, ISSUER_ID, HASHES } = process.env;
const onRunner = new Set((HASHES ?? '').split(/\s+/).filter(Boolean).map((hash) => hash.toUpperCase()));
if (onRunner.size === 0) {
  console.log('No development certificate on this runner.');
  process.exit(0);
}

const base64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const unsigned = `${base64url({ alg: 'ES256', kid: KEY_ID, typ: 'JWT' })}.${base64url({
  iss: ISSUER_ID,
  iat: now,
  exp: now + 600,
  aud: 'appstoreconnect-v1',
})}`;
const signature = crypto.sign('sha256', Buffer.from(unsigned), { key: KEY, dsaEncoding: 'ieee-p1363' });
const headers = { authorization: `Bearer ${unsigned}.${signature.toString('base64url')}` };

const api = 'https://api.appstoreconnect.apple.com/v1/certificates';
const list = await fetch(
  `${api}?filter[certificateType]=DEVELOPMENT,IOS_DEVELOPMENT&fields[certificates]=name,certificateContent&limit=200`,
  { headers },
);
if (!list.ok) throw new Error(`Listing the certificates: ${list.status} ${await list.text()}`);

let revoked = 0;
for (const certificate of (await list.json()).data) {
  // The certificate's SHA-1 fingerprint, the identifier `find-identity`
  // prints: it only names the certificate, nothing is hashed for security.
  const der = Buffer.from(certificate.attributes.certificateContent, 'base64');
  const fingerprint = new crypto.X509Certificate(der).fingerprint.replaceAll(':', '');
  if (!onRunner.has(fingerprint)) continue;
  const response = await fetch(`${api}/${certificate.id}`, { method: 'DELETE', headers });
  if (!response.ok) throw new Error(`Revoking ${certificate.id}: ${response.status} ${await response.text()}`);
  console.log(`Revoked "${certificate.attributes.name}" (${fingerprint.slice(0, 8)}…).`);
  revoked += 1;
}
console.log(`${revoked} of this runner's ${onRunner.size} development certificate(s) revoked.`);
