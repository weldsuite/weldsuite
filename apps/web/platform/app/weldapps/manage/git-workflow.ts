import { getAppApiUrl } from '@/lib/api/public-env';
import { publicEnv } from '@/lib/runtime-config';

/**
 * Where `weld app deploy` uploads from GitHub Actions: the public API's own
 * address when the deployment states one (as the API keys page shows it),
 * else the API origin this app talks to, which serves `/v1` beside `/api`.
 * The CLI asks it which audience the run's OIDC token must name.
 */
export function externalApiOrigin(): string {
  const address = publicEnv('VITE_EXTERNAL_API_URL') ?? getAppApiUrl();
  let end = address.length;
  while (end > 0 && address[end - 1] === '/') end--;
  return address.slice(0, end);
}

/**
 * The GitHub Actions workflow that deploys an app from its connected
 * repository: each push to `branch` builds the app and uploads it with the
 * run's OIDC token (`id-token: write`), no API key. Values are JSON-quoted,
 * which YAML reads as plain strings.
 */
export function deployWorkflowYaml({ branch, apiUrl }: Readonly<{ branch: string; apiUrl: string }>): string {
  return [
    'name: Deploy WeldApp',
    '',
    'on:',
    '  push:',
    `    branches: [${JSON.stringify(branch)}]`,
    '  workflow_dispatch:',
    '',
    'jobs:',
    '  deploy:',
    '    runs-on: ubuntu-latest',
    '    permissions:',
    '      contents: read',
    '      id-token: write',
    '    env:',
    `      WELD_API_URL: ${JSON.stringify(apiUrl)}`,
    '    steps:',
    '      - uses: actions/checkout@v4',
    '      - uses: actions/setup-node@v4',
    '        with:',
    "          node-version: '22'",
    '      - run: npm install',
    '      - run: npm install -g @weldsuite/cli@^0.3.0',
    '      - run: weld app deploy --github',
    '',
  ].join('\n');
}
