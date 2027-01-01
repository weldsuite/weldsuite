// The partner portal's API error messages (rust/modules/core-onboarding/src/partner/ and
// rust/modules/core-billing/src/resale.rs), merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  'A phone number has at most 40 characters.':
    'Een telefoonnummer heeft maximaal 40 tekens.',
  'A user costs at most {0} a month.':
    'Een gebruiker kost maximaal {0} per maand.',
  'Choose who collects the money from your customers first.':
    'Kies eerst wie het geld bij je klanten int.',
  'Choose who collects.':
    'Kies wie int.',
  'Enter a company name of at most 255 characters.':
    'Vul een bedrijfsnaam van maximaal 255 tekens in.',
  'Enter a name of at most 255 characters.':
    'Vul een naam van maximaal 255 tekens in.',
  'Enter at least 1 user.':
    'Vul minstens 1 gebruiker in.',
  "Payments aren't available right now.":
    'Betalingen zijn nu niet beschikbaar.',
  'The invitation was just sent. Try again in a minute.':
    'De uitnodiging is net verstuurd. Probeer het over een minuut opnieuw.',
  'The owner has already joined.':
    'De eigenaar doet al mee.',
  'The workspace is still being made. The invitation goes out once it is ready.':
    'De werkruimte wordt nog gemaakt. De uitnodiging gaat de deur uit zodra die klaar is.',
  'There is no owner to invite.':
    'Er is geen eigenaar om uit te nodigen.',
  "This isn't a valid IBAN.":
    'Dit is geen geldig IBAN.',
  "This isn't a valid email address.":
    'Dit is geen geldig e-mailadres.',
  'This partner account is suspended. Contact WeldSuite.':
    'Dit partneraccount is geblokkeerd. Neem contact op met WeldSuite.',
  "This plan can't be changed right now. Contact WeldSuite.":
    'Dit abonnement kan nu niet worden gewijzigd. Neem contact op met WeldSuite.',
  "This plan can't be sold. Pick another one.":
    'Dit abonnement kan niet worden verkocht. Kies een ander.',
  'This plan has at most {0} users, and your customer has more.':
    'Dit abonnement heeft maximaal {0} gebruikers en je klant heeft er meer.',
  'This request already has a workspace.':
    'Voor deze aanvraag is al een werkruimte gemaakt.',
  "This request can't be read: {0}":
    'Dit verzoek kan niet worden gelezen: {0}',
  "WeldSuite can't collect payments on this install.":
    'WeldSuite kan op deze installatie geen betalingen innen.',
  "WeldSuite collects from this customer, so you can't pause them. They can cancel in their own settings.":
    'WeldSuite int bij deze klant, dus je kunt die niet pauzeren. De klant kan zelf opzeggen in de eigen instellingen.',
  'X-Partner-Id is required':
    'X-Partner-Id is verplicht',
  'You already have customers. Ask WeldSuite to change who collects from them.':
    'Je hebt al klanten. Vraag WeldSuite om te wijzigen wie bij hen int.',
  "You don't belong to this partner.":
    'Je hoort niet bij deze partner.',
  'You just made a workspace for {0}.':
    'Je hebt net een werkruimte gemaakt voor {0}.',
  'Your customer adds and removes users in their own settings.':
    'Je klant voegt zelf gebruikers toe en verwijdert ze in de eigen instellingen.',
  'Your customer already changed their plan from the next payment. Try again after it.':
    'Je klant heeft het abonnement al gewijzigd vanaf de volgende betaling. Probeer het daarna opnieuw.',
  "Your customer cancelled their plan, so it can't be changed.":
    'Je klant heeft het abonnement opgezegd, dus het kan niet worden gewijzigd.',
  'Your customer has a payment outstanding. Change this once it is paid.':
    'Je klant heeft nog een openstaande betaling. Wijzig dit zodra die is betaald.',
  "Your role in this partner doesn't allow this. Ask an owner.":
    'Je rol bij deze partner staat dit niet toe. Vraag het aan een eigenaar.',
  '{0} arranges this plan for you, billed by the month. Contact them to change it.':
    '{0} regelt dit abonnement voor je, met betaling per maand. Neem contact met hen op om het te wijzigen.',
  '{0} costs at least {1} per user.':
    '{0} kost minstens {1} per gebruiker.',
  '{0} has at most {1} users.':
    '{0} heeft maximaal {1} gebruikers.',
  'Add credits by the thousand, at most 10,000 at a time.':
    'Voeg credits per duizend toe, maximaal 10.000 per keer.',
  'You added the most extra credits a partner can in 30 days. Contact WeldSuite for more.':
    'Je hebt het maximale aantal extra credits toegevoegd dat een partner in 30 dagen kan toevoegen. Neem contact op met WeldSuite voor meer.',
  "Your next payout doesn't cover these credits yet. Add them once your customers have paid.":
    'Je volgende uitbetaling dekt deze credits nog niet. Voeg ze toe zodra je klanten hebben betaald.',
  'Idempotency-Key is required':
    'Idempotency-Key is verplicht',
};
