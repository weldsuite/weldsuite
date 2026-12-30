/** `/ask`: a question for the shop's assistant. */

import { createServerFn } from '@tanstack/react-start';
import { isStorefrontError, type AssistantReply } from '@weldsuite/commerce-sdk';
import { errorMessage } from '@weldsuite/storefront-theme';
import { z } from 'zod';
import { buyingClosed } from '../../access';
import { MAX_CHARS, MAX_MESSAGES } from '../../conversation';
import { currentShopper, shopRequest } from '../shop';
import { stringsFor } from './respond';

const conversation = z.object({
  messages: z
    .array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().trim().min(1).max(MAX_CHARS) }))
    .min(1)
    .max(MAX_MESSAGES),
});

export type AskResult = { ok: true; answer: AssistantReply } | { ok: false; message: string };

export const askShop = createServerFn({ method: 'POST' })
  .validator(conversation)
  .handler(async ({ data }): Promise<AskResult> => {
    const shop = await shopRequest();
    const s = stringsFor(shop.site.locale);
    if (buyingClosed(shop.doc.settings.access, Boolean(await currentShopper(shop)))) {
      return { ok: false, message: s.errors.codes.SESSION_REQUIRED };
    }
    try {
      return { ok: true, answer: await shop.client.assistant.ask({ messages: data.messages, locale: shop.site.locale }, shop.options) };
    } catch (error) {
      if (isStorefrontError(error)) return { ok: false, message: errorMessage(s, error.code) };
      console.error('[storefront] the assistant failed:', error instanceof Error ? error.message : 'unknown error');
      return { ok: false, message: s.errors.generic };
    }
  });
