/**
 * Where a run goes: the host of the environment, and which hosts are
 * production. Plain functions over an env object, so the k6 scripts
 * (`__ENV`) and the Node runner (`run.mjs`, `.env` + process.env) apply the
 * same rules. No k6 or Node imports here.
 *
 * The target is the EU install: one Rust server on Kubernetes serves every
 * module on api.<domain> (api.test.weldsuite.eu, api.weldsuite.eu), with
 * WeldID sign-in, and the public API at /v1 on that same host.
 */

/**
 * Fixed refusal text when a setting or option still names another target, or
 * null when there is nothing to refuse. WeldSuite Global is retired, so the
 * EU install is the only target; "eu" is still accepted because old command
 * lines pass it.
 */
export function retiredTargetRefusal(value) {
  if (value === undefined || value === '' || String(value).toLowerCase() === 'eu') return null;
  return 'WeldSuite Global is retired: the EU install is the only target. Drop --target / WELD_TARGET (only "eu" is still accepted).';
}

export function envOf(env) {
  return String(env.WELD_ENV || 'test').toLowerCase();
}

export function truthy(value) {
  return value === '1' || value === 'true' || value === 'yes';
}

/** A URL without its trailing slashes. */
export function trimSlash(url) {
  let text = String(url);
  while (text.endsWith('/')) text = text.slice(0, -1);
  return text;
}

/** The EU install's domain: `<env>.weldsuite.eu`, `weldsuite.eu` for production, or EU_DOMAIN. */
export function euDomain(env) {
  if (env.EU_DOMAIN) return trimSlash(String(env.EU_DOMAIN).toLowerCase().replace(/^https?:\/\//, ''));
  const weldEnv = envOf(env);
  return weldEnv === 'production' ? 'weldsuite.eu' : `${weldEnv}.weldsuite.eu`;
}

/**
 * Base URL of the first-party API: the one server, whatever the module.
 * BASE_URL pins a single host (a local Rust server, for instance).
 */
export function platformBase(env) {
  if (env.BASE_URL) return trimSlash(env.BASE_URL);
  return `https://api.${euDomain(env)}`;
}

/** Base URL of the public API; the scenarios add `/v1/…`. By default the platform's host. */
export function publicBase(env) {
  if (env.PUBLIC_API_URL) return trimSlash(env.PUBLIC_API_URL);
  return platformBase(env);
}

/** Every base URL a run of this env can reach (for the production check). */
export function allBases(env) {
  return [...new Set([platformBase(env), publicBase(env)])];
}

function hostOf(url) {
  const match = /^[a-z]+:\/\/([^/:?#]+)/i.exec(String(url));
  return match ? match[1].toLowerCase() : '';
}

/**
 * Whether a URL is a production host: `<name>.weldsuite.eu` (api., app.;
 * the test cluster is one level down, `api.test.weldsuite.eu`), or
 * `<name>.weldsuite.org` without `-test`. The .org hosts are Global's old
 * names (crm-api.weldsuite.org, api.weldsuite.org, …); they now answer as
 * aliases of the EU install, so they reach EU production, while
 * crm-api-test.weldsuite.org and the like are the test side.
 */
export function isProductionUrl(url) {
  const host = hostOf(url);
  const eu = /^([^.]+)\.weldsuite\.eu$/.exec(host);
  if (eu || host === 'weldsuite.eu' || host === 'weldsuite.org') return true;
  const alias = /^([^.]+)\.weldsuite\.org$/.exec(host);
  return Boolean(alias && !alias[1].endsWith('-test'));
}

/**
 * Refuse production unless both flags say so: WELD_ENV=production (`--env
 * production`) and ALLOW_PRODUCTION=yes. A BASE_URL, PUBLIC_API_URL or
 * EU_DOMAIN that points at a production host counts as production too.
 * Returns an error message (fixed text), or null when the target is safe.
 */
export function productionRefusal(env) {
  const namesProductionHost = allBases(env).some(isProductionUrl);
  const isProduction = envOf(env) === 'production' || namesProductionHost;
  if (!isProduction) return null;
  if (envOf(env) !== 'production') {
    return 'BASE_URL, PUBLIC_API_URL or EU_DOMAIN points at a production host. Pass --env production (and ALLOW_PRODUCTION=yes) if you really mean it.';
  }
  if (env.ALLOW_PRODUCTION !== 'yes') {
    return 'Refusing to pressure-test production. Set ALLOW_PRODUCTION=yes if you really mean it.';
  }
  return null;
}

/**
 * The target as fixed text, for the runner's own output: "EU test
 * (api.test.weldsuite.eu)". Only constants, never a setting's value (the
 * runner's environment also holds keys and tokens).
 */
export function targetName(env) {
  const weldEnv = envOf(env);
  if (env.BASE_URL || env.PUBLIC_API_URL || env.EU_DOMAIN) return 'EU (custom host)';
  if (weldEnv === 'production') return 'EU production (api.weldsuite.eu)';
  if (weldEnv === 'test') return 'EU test (api.test.weldsuite.eu)';
  return 'EU (another environment)';
}

/** "EU test (https://api.test.weldsuite.eu)", for the k6 reports. */
export function describeTarget(env) {
  return `EU ${envOf(env)} (${platformBase(env)})`;
}
