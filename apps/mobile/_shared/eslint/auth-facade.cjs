// Shared by every mobile app's eslint.config.js (required by relative path,
// so new apps scaffolded from _template get it too).
//
// Sign-in state comes from the auth facade, which is the server's OIDC
// provider (WeldID on EU, any provider on a self-hosted server; ADR MOB-006,
// weldsuite-documentation/plans/mobile-server-choice.md). WeldSuite Global
// and Clerk are retired (ADR OPS-025): no app imports an identity SDK.

/**
 * @param {string[]} [ignores] Files of the app the rule skips, relative to it.
 */
module.exports = function authFacadeImports(ignores = []) {
  return {
    files: ['**/*.ts', '**/*.tsx'],
    ignores,
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@clerk/*'],
              message: 'Clerk is retired. Import sign-in state from @weldsuite/mobile-platform/auth (the auth facade).',
            },
          ],
        },
      ],
    },
  };
};
