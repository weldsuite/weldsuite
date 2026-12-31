/** Loader of `/ask`, the shop's assistant. */

import { notFound, redirect } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { t } from '@weldsuite/storefront-theme';
import { buyingClosed } from '../../access';
import { withQuery } from '../../paths';
import { makeHead, type PageHead } from '../../seo';
import { headContext } from '../head';
import { currentShopper, shopRequest } from '../shop';

export const getAskPage = createServerFn({ method: 'GET' }).handler(async (): Promise<{ head: PageHead }> => {
  const shop = await shopRequest();
  if (!shop.site.channel.assistant) throw notFound();
  // Its answers name prices, so whoever may not see them signs in first.
  if (buyingClosed(shop.doc.settings.access, Boolean(await currentShopper(shop)))) {
    throw redirect({ href: withQuery('/account', { next: '/ask' }) });
  }
  return { head: makeHead(headContext(shop), { title: t(shop.site.locale).ask.title, personal: true }) };
});
