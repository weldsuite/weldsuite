// API error messages about who owns a domain or an address, and request sizes
// (rust/crates/host-domain/src/domain_fields.rs, rust/crates/kit/src/body.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "A domain's name can't be changed. Add the other domain instead.":
    'De naam van een domein kan niet worden gewijzigd. Voeg in plaats daarvan het andere domein toe.',
  "The transfer's domain name doesn't match the selected domain":
    'De domeinnaam van de verhuizing komt niet overeen met het gekozen domein',
  "Your workspace doesn't receive email on {0}. Add the domain under Settings › WeldMail › Domains first.":
    'Je werkruimte ontvangt geen e-mail op {0}. Voeg het domein eerst toe onder Instellingen › WeldMail › Domeinen.',
  'Another workspace already receives all mail for {0}': 'Een andere werkruimte ontvangt al alle e-mail voor {0}',
  'Request body too large': 'Request-body te groot',
};
