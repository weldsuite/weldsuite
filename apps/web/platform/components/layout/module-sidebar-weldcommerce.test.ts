import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import { nl } from '@weldsuite/i18n/locales/nl';
import { getModuleKey, MODULE_CONFIGS } from './module-sidebar-configs';
import { menuPermissionAllows } from './menu-permission';

describe('WeldCommerce module menu', () => {
  const config = MODULE_CONFIGS.weldcommerce!;
  const items = (language: typeof en) => config.getMenuItems(language).flatMap((group) => group.items);

  it('is recognised from its URLs', () => {
    expect(getModuleKey('/weldcommerce/products')).toBe('weldcommerce');
    expect(getModuleKey('/weldcommerce/categories')).toBe('weldcommerce');
    expect(getModuleKey('/weldcommerce/orders')).toBe('weldcommerce');
    expect(getModuleKey('/weldcommerce/orders/new')).toBe('weldcommerce');
    expect(getModuleKey('/weldcommerce/discounts')).toBe('weldcommerce');
    expect(getModuleKey('/weldcommerce/online-store')).toBe('weldcommerce');
  });

  it('lists Today, orders, products, offers, the online store, analytics and what was done, each behind its read permission', () => {
    expect(items(en).map((item) => [item.href, item.permission])).toEqual([
      ['/weldcommerce', undefined],
      ['/weldcommerce/orders', 'orders:read'],
      ['/weldcommerce/products', 'products:read'],
      ['/weldcommerce/discounts', 'discounts:read'],
      ['/weldcommerce/online-store', 'websites:read'],
      ['/weldcommerce/analytics', 'weldcommerce:analytics:read'],
      ['/weldcommerce/done', 'orders:read'],
    ]);
  });

  it('keeps no settings page in the menu: its settings live in Settings → Apps', () => {
    expect(items(en).some((item) => item.href.includes('/settings'))).toBe(false);
  });

  it('shows Orders and Offers only to a member who may read them', () => {
    const orders = items(en).find((item) => item.href === '/weldcommerce/orders')!;
    const discounts = items(en).find((item) => item.href === '/weldcommerce/discounts')!;
    expect(menuPermissionAllows(orders.permission, (permission) => permission === 'orders:read')).toBe(true);
    expect(menuPermissionAllows(orders.permission, (permission) => permission === 'discounts:read')).toBe(false);
    expect(menuPermissionAllows(discounts.permission, (permission) => permission === 'discounts:read')).toBe(true);
    expect(menuPermissionAllows(discounts.permission, (permission) => permission === 'orders:read')).toBe(false);
  });

  it('shows the online store only to a member who may read websites', () => {
    const store = items(en).find((item) => item.href === '/weldcommerce/online-store')!;
    expect(menuPermissionAllows(store.permission, (permission) => permission === 'websites:read')).toBe(true);
    expect(menuPermissionAllows(store.permission, (permission) => permission === 'products:read')).toBe(false);
  });

  it('translates the section names', () => {
    expect(items(en).map((item) => item.title)).toEqual(['Today', 'Orders', 'Products', 'Offers', 'Online store', 'Analytics', 'Done for you']);
    expect(items(nl as unknown as typeof en).map((item) => item.title)).toEqual([
      'Vandaag',
      'Orders',
      'Producten',
      'Acties',
      'Webwinkel',
      'Analyse',
      'Voor je gedaan',
    ]);
  });
});
