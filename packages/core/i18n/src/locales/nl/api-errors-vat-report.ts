// The VAT returns copied by hand (Belgium): rust/modules/books-tax and rust/crates/books-domain,
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "WeldBooks does not send this VAT return and has no file of it. Copy the amounts into the tax office's own site and mark the return as filed.":
    'WeldBooks verstuurt deze btw-aangifte niet en heeft er geen bestand van. Neem de bedragen over op de site van je belastingdienst en markeer de aangifte als ingediend.',
  "WeldBooks makes no VAT return for this entity's jurisdiction. Use the tax return for its own jurisdiction.":
    'WeldBooks maakt geen btw-aangifte voor het rechtsgebied van deze entiteit. Gebruik de belastingaangifte van het eigen rechtsgebied.',
  'The VAT return of this period has already been filed. Use "Check for corrections" on it to see what changed since.':
    'De btw-aangifte van deze periode is al ingediend. Kies daarbij "Controleren op correcties" om te zien wat er sindsdien is veranderd.',
  'The ledger matches the filed return, so there is nothing to correct.':
    'Het grootboek komt overeen met de ingediende aangifte, dus er is niets te corrigeren.',
  'Belgian VAT number must be BE and 10 digits, like BE0123456749':
    'Een Belgisch btw-nummer bestaat uit BE en 10 cijfers, zoals BE0123456749',
  'Belgian enterprise number must be 10 digits, like 0123.456.749':
    'Een Belgisch ondernemingsnummer heeft 10 cijfers, zoals 0123.456.749',
};
