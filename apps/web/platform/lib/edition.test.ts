import { afterEach, describe, expect, it } from 'vitest';
import { APP_CODE_ALIASES, PERMISSION_APPS } from '@weldsuite/permissions';
import { API_MODULE_IDS } from '@weldsuite/app-api-client/schemas/runtime-config';
import {
  billingProvider,
  EDITION_FEATURES,
  getAiConfig,
  hasAiSettings,
  isAppOffered,
  isFeatureAvailable,
  isModuleOffered,
  moduleForApp,
  offeredModules,
} from './edition';
import type { RuntimeAiConfig } from '@weldsuite/app-api-client/schemas/ai-settings';
import { setRuntimeConfig } from './runtime-config';

/** What the EU cluster's `/config.json` answers today. */
const EU_CONFIG = {
  backend: 'rust',
  edition: 'eu',
  modules: ['core', 'know', 'sign', 'pass', 'calendar'],
  unavailableFeatures: ['sso-connections', 'billing', 'reach-billing', 'credit-top-up', 'paid-apps', 'analytics', 'search-reindex', 'company-logos', 'mail-domains', 'mail-free-addresses', 'mail-ai', 'chat-calls', 'helpcenter-custom-domains', 'helpcenter-hosting', 'payroll-digipoort', 'books-ocr', 'phone-number-purchase', 'vat-digipoort', 'domain-purchase', 'meet-transcription', 'meet-recordings', 'weldconnect-ai', 'agent-ai', 'desk-ai', 'forms-ai', 'data-regions', 'collab-rooms', 'assistant-ai', 'agent-sandbox', 'panel-analytics', 'integration-sync', 'weldpass-sync', 'books-public-link', 'google-calendar-sync'],
};

afterEach(() => setRuntimeConfig(null));

describe('AI edition flags', () => {
  const ai: RuntimeAiConfig = {
    defaultProvider: 'mistral',
    providers: [{ id: 'mistral', region: 'eu', keySources: ['weldsuite'] }],
  };

  it('has no AI settings without a runtime config or on an install without a provider', () => {
    expect(hasAiSettings()).toBe(false);
    setRuntimeConfig(EU_CONFIG);
    expect(getAiConfig()).toBeNull();
    expect(hasAiSettings()).toBe(false);
  });

  it('reads the ai block of /config.json', () => {
    setRuntimeConfig({ ...EU_CONFIG, ai });
    expect(hasAiSettings()).toBe(true);
    expect(getAiConfig()?.providers[0]?.region).toBe('eu');
  });

  it('keeps the assistant on assistant-ai, sandbox and browsing on agent-sandbox', () => {
    setRuntimeConfig({ ...EU_CONFIG, ai, unavailableFeatures: ['agent-ai', 'agent-sandbox'] });
    expect(isFeatureAvailable('assistant-ai')).toBe(true);
    expect(isFeatureAvailable('agent-ai')).toBe(false);
    expect(isFeatureAvailable('agent-sandbox')).toBe(false);
  });
});

describe('WeldBooks annual reports', () => {
  it('offers annual reports on Rust, and the KvK deposit only with a Digipoort connection', () => {
    setRuntimeConfig({ backend: 'rust', unavailableFeatures: ['kvk-digipoort'] });
    expect(isFeatureAvailable('annual-reports')).toBe(true);
    expect(isFeatureAvailable('kvk-digipoort')).toBe(false);
    setRuntimeConfig({ backend: 'rust', unavailableFeatures: [] });
    expect(isFeatureAvailable('kvk-digipoort')).toBe(true);
    expect(isFeatureAvailable('vat-digipoort')).toBe(true);
  });
});

describe('billing provider', () => {
  it('is Stripe without a runtime config and when the config names none', () => {
    expect(billingProvider()).toBe('stripe');
    setRuntimeConfig(EU_CONFIG);
    expect(billingProvider()).toBe('stripe');
  });

  it('is Mollie when /config.json says so, with WeldReach inboxes on the plan', () => {
    setRuntimeConfig({ backend: 'rust', billingProvider: 'mollie', unavailableFeatures: [] });
    expect(billingProvider()).toBe('mollie');
    expect(isFeatureAvailable('billing')).toBe(true);
    expect(isFeatureAvailable('reach-billing')).toBe(true);
  });

  it('follows the server: no plan billing, no WeldReach billing', () => {
    setRuntimeConfig({ backend: 'rust', unavailableFeatures: ['billing', 'reach-billing'] });
    expect(billingProvider()).toBe('stripe');
    expect(isFeatureAvailable('reach-billing')).toBe(false);
  });
});

describe('edition flags', () => {
  it('offers everything without a runtime config', () => {
    expect(offeredModules()).toBeNull();
    expect(isModuleOffered('crm')).toBe(true);
    expect(isAppOffered('welddesk')).toBe(true);
    for (const feature of EDITION_FEATURES) expect(isFeatureAvailable(feature), feature).toBe(true);
  });

  it('offers everything when the config has no module list', () => {
    setRuntimeConfig({ backend: 'rust' });
    expect(offeredModules()).toBeNull();
    expect(isAppOffered('weldmail')).toBe(true);
    expect(isModuleOffered('agent')).toBe(true);
    expect(isFeatureAvailable('billing')).toBe(true);
  });

  it('hides the apps of modules the backend does not serve', () => {
    setRuntimeConfig({ backend: 'rust', modules: ['core', 'know', 'sign'] });
    expect(isAppOffered('weldknow')).toBe(true);
    expect(isAppOffered('weldsign')).toBe(true);
    expect(isAppOffered('weldcrm')).toBe(false);
    expect(isAppOffered('welddesk')).toBe(false);
    expect(isModuleOffered('agent')).toBe(false);
  });

  it('always offers the core platform, its apps and workspace-made apps', () => {
    setRuntimeConfig({ backend: 'rust', modules: [] });
    expect(isModuleOffered('core')).toBe(true);
    expect(isAppOffered('welddrive')).toBe(true);
    expect(isAppOffered('weldsuite')).toBe(true);
    expect(isAppOffered('my-custom-object')).toBe(true);
  });

  it('offers the EU modules and nothing else', () => {
    setRuntimeConfig(EU_CONFIG);
    for (const app of ['weldknow', 'weldsign', 'weldpass', 'weldcalendar', 'welddrive']) {
      expect(isAppOffered(app)).toBe(true);
    }
    for (const app of ['weldcrm', 'weldmail', 'weldflow', 'weldchat', 'weldagent', 'weldmeet', 'social']) {
      expect(isAppOffered(app)).toBe(false);
    }
  });

  it("maps an app to the module whose own app it is, not to modules that merely serve it", () => {
    // welddesk is listed by crm too, but it is desk's own app.
    expect(moduleForApp('welddesk')).toBe('desk');
    expect(moduleForApp('weldcrm')).toBe('crm');
    expect(moduleForApp('weldcalendar')).toBe('calendar');
  });

  it('resolves WeldAgent to the agent module', () => {
    expect(moduleForApp('weldagent')).toBe('agent');
    expect(moduleForApp('agent')).toBe('agent');
  });

  it('resolves legacy app codes through the permission shim', () => {
    expect(moduleForApp('task')).toBe('connect');
    expect(moduleForApp('accounting')).toBe('books');
    expect(moduleForApp('wms')).toBe('stash');
    expect(moduleForApp('host')).toBe('host');
    expect(moduleForApp('helpdesk')).toBe('desk');
    expect(moduleForApp('projects')).toBe('flow');
    expect(moduleForApp('social')).toBe('social');
    expect(moduleForApp('knowledge')).toBe('know');
    expect(moduleForApp('WeldCRM')).toBe('crm');
    setRuntimeConfig(EU_CONFIG);
    expect(isAppOffered('accounting')).toBe(false);
    expect(isAppOffered('knowledge')).toBe(true);
  });

  it('maps no first-party app code to core by accident', () => {
    // WeldInsights has no backend of its own: it calls each app's analytics routes.
    const core = new Set(['welddrive', 'drive', 'weldsuite', 'weldinsights']);
    const codes = new Set([
      ...PERMISSION_APPS.map((app) => app.code),
      ...Object.keys(APP_CODE_ALIASES),
      'weldagent',
    ]);
    for (const code of codes) {
      if (core.has(code)) expect(moduleForApp(code), code).toBe('core');
      else expect(moduleForApp(code), code).not.toBe('core');
    }
    for (const id of API_MODULE_IDS) {
      if (id !== 'core') expect(moduleForApp(`weld${id}`), id).toBe(id);
    }
  });

  it('hides the features the backend lists as unavailable', () => {
    setRuntimeConfig(EU_CONFIG);
    for (const feature of EDITION_FEATURES) {
      expect(isFeatureAvailable(feature), feature).toBe(!EU_CONFIG.unavailableFeatures.includes(feature));
    }
    setRuntimeConfig({ backend: 'rust', modules: ['core'], unavailableFeatures: ['billing', 'a-future-feature'] });
    expect(isFeatureAvailable('billing')).toBe(false);
    expect(isFeatureAvailable('credit-top-up')).toBe(true);
  });

  it('hides WeldDocs and WeldSheets without live editing, and offers them with it', () => {
    const modules = ['core', 'docs', 'sheets', 'flow'];
    setRuntimeConfig({ backend: 'rust', modules, unavailableFeatures: ['collab-rooms'] });
    for (const app of ['welddocs', 'weldsheets']) expect(isAppOffered(app)).toBe(false);
    expect(isModuleOffered('sheets')).toBe(false);
    expect(isModuleOffered('docs')).toBe(false);
    expect(isAppOffered('weldflow')).toBe(true);
    setRuntimeConfig({ backend: 'rust', modules, unavailableFeatures: ['billing'] });
    for (const app of ['welddocs', 'weldsheets']) expect(isAppOffered(app)).toBe(true);
    // Without a runtime config nothing is hidden: both stay.
    setRuntimeConfig(null);
    expect(isModuleOffered('sheets')).toBe(true);
    expect(isAppOffered('welddocs')).toBe(true);
  });
});

describe('stash-replenishment', () => {
  it('is offered by a Rust backend that does not list it as unavailable', () => {
    setRuntimeConfig(EU_CONFIG);
    expect(isFeatureAvailable('stash-replenishment')).toBe(true);
    setRuntimeConfig({ backend: 'rust', modules: ['core', 'stash'], unavailableFeatures: ['billing'] });
    expect(isFeatureAvailable('stash-replenishment')).toBe(true);
  });
});

describe('stash-shipping', () => {
  it('is offered by a Rust backend that does not list it as unavailable', () => {
    setRuntimeConfig(EU_CONFIG);
    expect(isFeatureAvailable('stash-shipping')).toBe(true);
    setRuntimeConfig({ backend: 'rust', modules: ['core', 'stash'], unavailableFeatures: ['billing'] });
    expect(isFeatureAvailable('stash-shipping')).toBe(true);
  });

  it('is hidden by a Rust backend that lists it as unavailable', () => {
    setRuntimeConfig({ backend: 'rust', modules: ['core', 'stash'], unavailableFeatures: ['stash-shipping'] });
    expect(isFeatureAvailable('stash-shipping')).toBe(false);
  });
});
