---
title: Online store
description: Build an online store for a sales channel, edit its pages and menus, publish it, and give it an address or your own domain.
---

An online store sells the products of one storefront channel. Build it in WeldCommerce with a theme, sections, pages and menus and a live preview, or let your developer build it with their own code and upload it. WeldSuite hosts the store either way. {% .lead %}

{% callout title="Not live on weldsuite.eu yet" type="warning" %}
You can build, preview and publish an online store, but weldsuite.eu does not serve published stores to shoppers yet. Until it does, shoppers can't open the store's address or your own domain. Orders you book by hand and payment links work as usual.
{% /callout %}

---

## Before you start

An online store belongs to a **storefront channel**. Create one first:

1. Open **Settings** → **Apps** → **WeldCommerce** and go to the **Channels** tab.
2. Click **New channel**, choose the type **Storefront**, and set the audience, currency, selling countries and payment methods. See [Sales channels](/weldcommerce#sales-channels).
3. Open the channel and add its **Shipping rates**.
4. To take payments online, connect Mollie on the **Payments** tab. See [Take payments with Mollie](/weldcommerce/orders-and-payments#take-payments-with-mollie).

An active storefront channel needs at least one selling country and one payment method.

---

## Create the store

1. Open **WeldCommerce** and go to **Online store**. Each storefront channel has a card.
2. Click **Create online store** on the channel's card.
3. Choose the **Shop language**: English, Dutch, German or French. It sets the language of the shop's own texts, such as the cart, the checkout and the account pages.
4. Under **How is the shop built?**, choose:
   - **Built in WeldSuite**: design the shop here, with a theme, sections, pages and menus.
   - **Your own code**: your developer builds the shop and uploads it with a deploy key. See [Use your own code](#use-your-own-code).
5. Click **Create online store**.

The card then shows the status, the visibility, the address and the language of the store, with links to **Edit**, **Pages**, **Menus**, **Redirects** and **Publish**.

---

## Give the store an address

The preview and the published store need an address. Open **Settings** → **Apps** → **WeldCommerce** → **Online store**, or click **Domains and visibility** on the **Online store** page.

### Free address

Under **Free address**, enter the **Shop name in the address** (lowercase letters, numbers and hyphens) and click **Claim address**. The address works at once.

### Your own domain

1. Under **Custom domains**, enter the domain, such as `shop.example.com`, and click **Add domain**.
2. Create the DNS records shown under **DNS records to create** at your domain provider: a TXT record that proves the domain is yours, and a record that sends visitors to the shop. A domain without a subdomain (such as `example.com`) gets A records instead of a CNAME record.
3. Wait for the status to change from **Waiting for DNS** to **Active**. WeldSuite checks the records every few minutes; click **Check again** to check now. The HTTPS certificate follows by itself and shows **HTTPS ready**.

If the domain is in WeldHost, add the records on its **DNS Records** tab, see [Add DNS records](/weldhost/manage-dns-records).

A store with several addresses sends visitors to the **Primary** one. Use **Make primary** to change it, and **Remove** to take an address away.

If free addresses or custom domains are not set up on your installation yet, the tab says so.

---

## Change the store by saying it

Open **Online store** and type what you want to change under **Say what you want to change**, such as "a warmer welcome on the home page, and put the bowls first". WeldCommerce makes numbered changes and shows them in the preview.

- **Keep** or **Take out** each change.
- The changes are in your draft. Customers see them once you click **Put it live**.
- **Edit by hand** opens the editor described below.

This needs AI in your workspace, and a store with an address for the preview.

---

## The shop assistant

Shoppers can ask your store a question, such as "which mug keeps coffee warm?". The assistant answers from your own products and shows the ones that fit. It never makes up a price, and it does not know delivery times or your policies.

Turn it on under **Settings** → **Apps** → **WeldCommerce** → **What I may do** → **Let the shop assistant answer shoppers**. The store then shows a link to it in the header. Answers use your workspace's AI credits.

---

## Edit the store

Click **Edit** on the store's card to open the editor. It saves your changes by itself; the top bar shows **All changes saved**.

| Part | What it does |
| --- | --- |
| **Page to edit** (top bar) | Choose a template, such as **Home page**, **Product page**, **Category page**, **Search results**, **Cart** or **Page not found**, or one of your content pages |
| **Preview width** (top bar) | Preview the shop on **Phone**, **Tablet** or **Desktop** |
| **Undo** and **Redo** | Step back and forward through your changes (Ctrl+Z and Ctrl+Shift+Z) |
| **Sections** (left) | The sections of the page, with the **Header** and **Footer** above and below them |
| **Settings** (right) | The settings of the section you chose, on the left or by clicking it in the preview |

### Sections

Click **Add section** to add one. Move a section up or down, hide it, or remove it with the buttons next to its name. Each template has one main section that always stays on the page, such as the product on the product page. A page holds up to 40 sections.

| Section | What it shows |
| --- | --- |
| **Announcement bar** | A line of text at the top, such as a shipping offer |
| **Hero** and **Image banner** | A large image with a heading, text and a button |
| **Featured products** | The newest products, the products of a category, or products you choose |
| **Related products** | More products on the product page |
| **Category list** | Your categories |
| **Image with text** | An image beside a heading and text |
| **Text** | Paragraphs of text |
| **Columns** | Up to 12 columns, each with an image, a title, text and a link |
| **Testimonials** | Quotes from customers |
| **Questions and answers** | A list of questions with their answers |
| **Video** | A YouTube or Vimeo video, which loads only when the visitor clicks play |
| **Contact form** | A published [WeldForms](/weldforms) form |

Images are set by address: a full `https://` address of the image, or a path such as `/logo.png`.

### Theme settings

**Theme settings** sets the look of the whole shop:

- **Style**: Classic, Warm, Fresh or Editorial. Choosing a style replaces the colours, fonts and corners.
- **Colours**, **Fonts** for headings and body text, and **Corners**.
- **Logo and icon**: the logo, its description for screen readers, and the favicon.
- **Social media**: the addresses of your profiles, shown in the footer.

### Shop settings

**Shop settings** holds:

- **Search engines and sharing**: the title, description and sharing image of the shop.
- **Who sees what**: everyone sees the shop and its prices, prices only after signing in, or the whole shop only after signing in.
- **Analytics**: a [WeldPanel](/weldpanel) project key to count visits, and whether to show a cookie consent banner.

If someone else saves the store while you edit it, the editor asks whether to load their version or keep yours.

---

## Pages, menus and redirects

### Pages

Content pages are pages such as about us, contact and the legal pages.

1. On the store's card, click **Pages**, then **New page**.
2. Under **Start from**, choose **Blank page**, **About us**, **Contact**, **Terms and conditions**, **Privacy policy** or **Right of withdrawal**.
3. Enter the **Title** and the **Address**, such as `about-us`, and the texts for search engines.
4. Save, then use **Edit content** to fill in the page in the editor.

Turn off **Visible in the shop** to keep a page out of the published store.

{% callout title="Legal templates" type="warning" %}
The legal templates give the structure such a page usually has, with placeholders for your own details. They are not legal advice: have the text checked before you publish it.
{% /callout %}

### Menus

The **main** and **footer** menus always exist; the header and footer show the menu chosen in their settings. On the store's card, click **Menus**, choose a menu and click **Add link**. A link goes to the home page, all products, the cart, the account, search, a category, a product, a content page or an address. Links can have sub-links. Click **Save menu** when you are done. **New menu** adds a menu of your own.

### Redirects

When you move a shop from another platform, keep its old addresses working. On the store's card, click **Redirects**, enter the old path under **From** (such as `/old-page`) and the new path or address under **To**, and click **Add redirect**.

---

## Publish

Shoppers see nothing of your changes until you publish them.

1. Click **Publish** in the editor or on the store's card.
2. Add a note on what changed, if you like.
3. Click **Publish**.

Every publish is a version. **Version history** lists them: **Make live** puts an earlier version back online straight away, and **Copy to draft** loads it into the editor to continue from it. The store's card shows **Unpublished changes** when the draft differs from what is live.

### Visibility

Under **Visibility** in **Settings** → **Apps** → **WeldCommerce** → **Online store**, choose who can visit the store:

- **Live**: everyone can visit the shop.
- **Password**: visitors need a password of at least 6 characters that you share.
- **Coming soon**: visitors see a coming-soon page.

The preview in the editor always works.

---

## Use your own code

A store built with **Your own code** has no editor. Your developer builds the shop and uploads it:

1. In **Settings** → **Apps** → **WeldCommerce** → **Channels**, open the storefront channel and create a key of the kind **Deploy** under **Storefront keys**. Copy it: it is shown only once.
2. Your developer uploads the shop's output folder with the WeldSuite command line tool, using the command shown under **Deployments** on the **Online store** tab.

Each upload is a deployment. Visitors see the **Production** one. Use **Preview** to open an upload, **Make production** to put it live and **Delete** to remove it.

**Publishable** keys work in browser code, only from the origins you list. **Private** keys are for your own server. **Rotate** replaces a key at once; **Revoke** stops it for good.

---

## Next steps

- [Orders and payments](/weldcommerce/orders-and-payments)
- [Products and categories](/weldcommerce/products-and-categories)
- [WeldCommerce overview](/weldcommerce)
