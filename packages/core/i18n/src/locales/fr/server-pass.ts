/**
 * WeldPass's texts the Rust server writes: the notification about leaked
 * passwords (`rust/modules/pass/src/breach_sweep.rs`).
 */

export const serverStrings = {
  leaked: {
    title: 'Mots de passe divulgués dans WeldPass',
    bodyOne: '1 des identifiants que vous pouvez ouvrir a un mot de passe issu d’une fuite de données connue. Changez-le.',
    body: '{count} des identifiants que vous pouvez ouvrir ont un mot de passe issu d’une fuite de données connue. Changez-les.',
  },
} as const;
