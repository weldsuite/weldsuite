// The local stack's session key and tokens (README.md). Nothing here is a real
// credential: the key only exists on this machine, under .local/ (git-ignored).
//
//   node mint-token.mjs [days]
//
// - .local/keys/private.pem, jwks.json and openid-configuration: an RSA key
//   pair, made on the first run and kept, so tokens stay valid across
//   restarts, and the discovery document and keys the stand-in issuer
//   (`oidc-issuer` in compose.yaml) serves to the server.
// - .local/weldsuite-local.postman_environment.json: baseUrl, and
//   Zitadel-shaped access tokens from that issuer for the seeded admin and
//   member (seed/tenant.sql), valid for [days] (default 30). Import it into
//   Postman next to the collection.
// - .local/admin-token.txt and .local/member-token.txt: the same two tokens.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const keys = path.join(here, '.local', 'keys');
const privatePath = path.join(keys, 'private.pem');
const days = Number(process.argv[2] ?? 30);
if (!Number.isFinite(days) || days <= 0) {
  console.error('usage: node mint-token.mjs [days]');
  process.exit(2);
}

const KID = 'weldsuite-local';
const ORG = 'org_local';
// `OIDC_ISSUER` and `OIDC_AUDIENCE` in oidc-stand-in.env.
const ISSUER = 'http://oidc-issuer';
const AUDIENCE = 'weldsuite-local';

mkdirSync(keys, { recursive: true });
if (!existsSync(privatePath)) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  writeFileSync(privatePath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
}
const privateKey = createPrivateKey(readFileSync(privatePath));
const jwk = { ...createPublicKey(privateKey).export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' };
writeFileSync(path.join(keys, 'jwks.json'), JSON.stringify({ keys: [jwk] }, null, 2));
writeFileSync(
  path.join(keys, 'openid-configuration'),
  JSON.stringify({
    issuer: ISSUER,
    jwks_uri: `${ISSUER}/oauth/v2/keys`,
    id_token_signing_alg_values_supported: ['RS256'],
  }),
);

const now = Math.floor(Date.now() / 1000);
const exp = now + Math.round(days * 86400);
function token(userId) {
  const header = { alg: 'RS256', typ: 'JWT', kid: KID };
  const payload = {
    iss: ISSUER,
    sub: userId,
    aud: [AUDIENCE],
    sid: `sess_${userId}`,
    auth_time: now - 5,
    amr: ['pwd', 'mfa'],
    'urn:zitadel:iam:org:id': ORG,
    iat: now,
    nbf: now - 5,
    exp,
  };
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode(header)}.${encode(payload)}`;
  return `${unsigned}.${sign('sha256', Buffer.from(unsigned), privateKey).toString('base64url')}`;
}

// The role comes from the seeded membership (seed/tenant.sql), not the token.
const admin = token('user_admin');
const member = token('user_member');
const environment = {
  name: 'WeldSuite local',
  values: [
    { key: 'baseUrl', value: 'http://localhost:8080', type: 'default', enabled: true },
    { key: 'token', value: admin, type: 'secret', enabled: true },
    { key: 'adminToken', value: admin, type: 'secret', enabled: true },
    { key: 'memberToken', value: member, type: 'secret', enabled: true },
  ],
  _postman_variable_scope: 'environment',
};
const envPath = path.join(here, '.local', 'weldsuite-local.postman_environment.json');
writeFileSync(envPath, JSON.stringify(environment, null, 2));
// The same tokens as plain text, to paste into Postman's Bearer Token field.
const adminPath = path.join(here, '.local', 'admin-token.txt');
const memberPath = path.join(here, '.local', 'member-token.txt');
writeFileSync(adminPath, admin);
writeFileSync(memberPath, member);

console.log(`keys:        ${keys} (the stand-in issuer serves these)`);
console.log(`environment: ${envPath}`);
console.log(`admin token: ${adminPath}`);
console.log(`member token: ${memberPath}`);
console.log(`valid until ${new Date(exp * 1000).toISOString()}`);
