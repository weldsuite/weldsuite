// WeldMerge security scanning: API error messages (rust/modules/merge/src/security/, the
// providers' security fetches), merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "A dismissal needs a resolution": "Descartar un hallazgo requiere un motivo",
  "A scan of this repository was started recently": "Se inició un análisis de este repositorio hace poco",
  "Security scanning is not available on this install": "El análisis de seguridad no está disponible en esta instalación",
  "Security scanning is not turned on for this repository": "El análisis de seguridad no está activado para este repositorio",
  "The resolution \"revoked\" is for secrets only": "El motivo \"revocado\" es solo para secretos",
  "This workspace scans as many repositories as it may": "Este espacio de trabajo ya analiza el máximo de repositorios permitido",
  "Turning security scanning on or off needs the merge_security:manage permission": "Activar o desactivar el análisis de seguridad requiere el permiso merge_security:manage",
  "autoIssueTeamId: the team does not exist": "autoIssueTeamId: el equipo no existe",
  "Finding": "Hallazgo",
  "SBOM": "SBOM",
  "Scan": "Análisis",
  "The commit": "El commit",
  "The commit's tree": "El árbol del commit",
  "The commits": "Los commits",
  "The tree": "El árbol",
};
