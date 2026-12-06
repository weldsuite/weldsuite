// WeldMerge security scanning: API error messages (rust/modules/merge/src/security/, the
// providers' security fetches), merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "A dismissal needs a resolution": "Ignorer une alerte nécessite un motif",
  "A scan of this repository was started recently": "Une analyse de ce dépôt a été lancée récemment",
  "Security scanning is not available on this install": "L'analyse de sécurité n'est pas disponible sur cette installation",
  "Security scanning is not turned on for this repository": "L'analyse de sécurité n'est pas activée pour ce dépôt",
  "The resolution \"revoked\" is for secrets only": "Le motif « révoqué » est réservé aux secrets",
  "This workspace scans as many repositories as it may": "Cet espace de travail analyse déjà le nombre maximal de dépôts autorisé",
  "Turning security scanning on or off needs the merge_security:manage permission": "Activer ou désactiver l'analyse de sécurité nécessite l'autorisation merge_security:manage",
  "autoIssueTeamId: the team does not exist": "autoIssueTeamId : l'équipe n'existe pas",
  "Finding": "Alerte",
  "SBOM": "SBOM",
  "Scan": "Analyse",
  "The commit": "Le commit",
  "The commit's tree": "L'arborescence du commit",
  "The commits": "Les commits",
  "The tree": "L'arborescence",
};
