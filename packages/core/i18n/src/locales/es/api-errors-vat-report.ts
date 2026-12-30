// The VAT returns copied by hand (Belgium): rust/modules/books-tax and rust/crates/books-domain,
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "WeldBooks does not send this VAT return and has no file of it. Copy the amounts into the tax office's own site and mark the return as filed.":
    'WeldBooks no envía esta declaración de IVA ni tiene un archivo de ella. Copia los importes en la web de tu administración fiscal y marca la declaración como presentada.',
  "WeldBooks makes no VAT return for this entity's jurisdiction. Use the tax return for its own jurisdiction.":
    'WeldBooks no hace una declaración de IVA para la jurisdicción de esta entidad. Usa la declaración de impuestos de su propia jurisdicción.',
  'The VAT return of this period has already been filed. Use "Check for corrections" on it to see what changed since.':
    'La declaración de IVA de este período ya se ha presentado. Elige en ella "Comprobar correcciones" para ver qué ha cambiado desde entonces.',
  'The ledger matches the filed return, so there is nothing to correct.':
    'El libro mayor coincide con la declaración presentada, así que no hay nada que corregir.',
  'Belgian VAT number must be BE and 10 digits, like BE0123456749':
    'Un número de IVA belga se compone de BE y 10 dígitos, como BE0123456749',
  'Belgian enterprise number must be 10 digits, like 0123.456.749':
    'Un número de empresa belga tiene 10 dígitos, como 0123.456.749',
};
