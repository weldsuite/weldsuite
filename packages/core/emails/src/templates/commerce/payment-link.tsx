/**
 * WeldCommerce: a payment of the customer's order did not go through, with a
 * new link to pay it.
 */

import { Actions, Button, EmailLayout, Heading, Kicker, LinkFallback, Paragraph } from '../../components';
import { accentOf } from '../../brand';
import { defineTemplate } from '../../define';
import { emailStrings, fill } from '../../i18n';

export interface CommercePaymentLinkEmailProps {
  shopName: string;
  orderNumber: string;
  currency: string;
  total: string;
  /** Absolute link to pay the order. */
  paymentUrl: string;
}

export default defineTemplate<CommercePaymentLinkEmailProps>({
  defaultBrand: { kind: 'weldsuite', module: 'WeldCommerce' },

  subject: (props, { locale }) => fill(emailStrings(locale).commerce.paymentLink.subject, { order: props.orderNumber }),

  Component: (props) => {
    const { locale, brand } = props;
    const accent = accentOf(brand);
    const t = emailStrings(locale).commerce.paymentLink;
    const values = { shop: props.shopName, order: props.orderNumber, currency: props.currency, total: props.total };
    return (
      <EmailLayout
        brand={brand}
        locale={locale}
        preview={fill(t.preview, values)}
        footer={fill(t.footer, { shop: props.shopName })}
      >
        <Kicker>{t.kicker}</Kicker>
        <Heading>{fill(t.heading, { order: props.orderNumber })}</Heading>
        <Paragraph>{fill(t.body, values)}</Paragraph>
        <Actions>
          <Button accent={accent} href={props.paymentUrl}>{t.pay}</Button>
        </Actions>
        <LinkFallback label={emailStrings(locale).layout.linkFallback} href={props.paymentUrl} />
      </EmailLayout>
    );
  },

  previews: {
    default: {
      brand: { kind: 'workspace', name: 'Acme Wholesale', accentColor: '#2563eb' },
      props: {
        shopName: 'Acme Wholesale',
        orderNumber: 'ORD-10043',
        currency: 'EUR',
        total: '1250.00',
        paymentUrl: 'https://shop.acme.example/pay/ORD-10043',
      },
    },
  },
});
