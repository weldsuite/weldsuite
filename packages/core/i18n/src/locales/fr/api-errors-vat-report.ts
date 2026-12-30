// The VAT returns copied by hand (Belgium): rust/modules/books-tax and rust/crates/books-domain,
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "WeldBooks does not send this VAT return and has no file of it. Copy the amounts into the tax office's own site and mark the return as filed.":
    "WeldBooks n'envoie pas cette déclaration de TVA et n'en a pas de fichier. Recopiez les montants sur le site de votre administration fiscale et marquez la déclaration comme déposée.",
  "WeldBooks makes no VAT return for this entity's jurisdiction. Use the tax return for its own jurisdiction.":
    "WeldBooks n'établit pas de déclaration de TVA pour la juridiction de cette entité. Utilisez la déclaration fiscale de sa propre juridiction.",
  'The VAT return of this period has already been filed. Use "Check for corrections" on it to see what changed since.':
    'La déclaration de TVA de cette période a déjà été déposée. Choisissez-y « Vérifier les corrections » pour voir ce qui a changé depuis.',
  'The ledger matches the filed return, so there is nothing to correct.':
    "Le grand livre correspond à la déclaration déposée, il n'y a donc rien à corriger.",
  'Belgian VAT number must be BE and 10 digits, like BE0123456749':
    'Un numéro de TVA belge se compose de BE et de 10 chiffres, comme BE0123456749',
  'Belgian enterprise number must be 10 digits, like 0123.456.749':
    "Un numéro d'entreprise belge comporte 10 chiffres, comme 0123.456.749",
};
