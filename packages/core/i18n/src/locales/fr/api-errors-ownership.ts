// API error messages about who owns a domain or an address, and request sizes
// (rust/crates/host-domain/src/domain_fields.rs, rust/crates/kit/src/body.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "A domain's name can't be changed. Add the other domain instead.":
    "Le nom d'un domaine ne peut pas être modifié. Ajoutez plutôt l'autre domaine.",
  "The transfer's domain name doesn't match the selected domain":
    'Le nom de domaine du transfert ne correspond pas au domaine sélectionné',
  "Your workspace doesn't receive email on {0}. Add the domain under Settings › WeldMail › Domains first.":
    "Votre espace de travail ne reçoit pas d'e-mails sur {0}. Ajoutez d'abord le domaine dans Paramètres › WeldMail › Domaines.",
  'Another workspace already receives all mail for {0}':
    'Un autre espace de travail reçoit déjà tous les e-mails de {0}',
  'Request body too large': 'Corps de requête trop volumineux',
};
