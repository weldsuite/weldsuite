import { describe, expect, it } from 'vitest';
import { deployWorkflowYaml } from './git-workflow';

describe('deployWorkflowYaml', () => {
  it('deploys pushes to the connected branch with the run’s OIDC token', () => {
    const yaml = deployWorkflowYaml({ branch: 'release/1.2', apiUrl: 'https://api.test.weldsuite.eu' });

    expect(yaml).toContain('    branches: ["release/1.2"]');
    expect(yaml).toContain('      id-token: write');
    expect(yaml).toContain('      WELD_API_URL: "https://api.test.weldsuite.eu"');
    expect(yaml).toContain('weld app deploy --github');
    // No key: the token is the credential.
    expect(yaml).not.toContain('WELD_API_KEY');
  });

  it('quotes a branch name YAML would otherwise read as something else', () => {
    expect(deployWorkflowYaml({ branch: 'yes', apiUrl: 'https://x' })).toContain('branches: ["yes"]');
  });
});
