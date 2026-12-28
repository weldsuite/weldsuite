// The company lookup's API error messages (KvK and VIES, rust/modules/crm/src/company_lookup.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Failed to check the VAT number": "No se pudo comprobar el número de IVA",
  "Failed to look up the KvK registration": "No se pudo consultar el registro en la KvK",
  "Failed to search the KvK register": "No se pudo buscar en el registro de la KvK",
  "Give a 12-digit branch number.": "Indica un número de establecimiento de 12 dígitos.",
  "Give a VAT number.": "Indica un número de IVA.",
  "Give an 8-digit KvK number.": "Indica un número KvK de 8 dígitos.",
  "KvK registration": "Registro en la KvK",
  "The KvK lookup is not set up on this install.": "La consulta a la KvK no está configurada en esta instalación.",
  "The register can't be reached right now. Fill in the details by hand.":
    "Ahora no se puede acceder al registro. Rellena los datos a mano.",
  "KvK company details are switched off. Fill them in by hand.":
    "Los datos de empresas del KvK están desactivados. Rellénalos a mano.",
  "This workspace has used today's company lookups. Fill in the details by hand, or try again tomorrow.":
    "Este espacio de trabajo ya ha usado las consultas de empresas de hoy. Rellena los datos a mano o vuelve a intentarlo mañana.",
};
