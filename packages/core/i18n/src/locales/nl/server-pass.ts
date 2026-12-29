/**
 * WeldPass's texts the Rust server writes: the notification about leaked
 * passwords (`rust/modules/pass/src/breach_sweep.rs`).
 */

export const serverStrings = {
  leaked: {
    title: 'Gelekte wachtwoorden in WeldPass',
    bodyOne: '1 van de logins die je kunt openen heeft een wachtwoord uit een bekend datalek. Wijzig het.',
    body: '{count} van de logins die je kunt openen hebben een wachtwoord uit een bekend datalek. Wijzig ze.',
  },
} as const;
