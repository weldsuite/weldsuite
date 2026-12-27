/**
 * WeldPass's texts the Rust server writes: the notification about leaked
 * passwords (`rust/modules/pass/src/breach_sweep.rs`).
 */

export const serverStrings = {
  leaked: {
    title: 'Leaked passwords in WeldPass',
    bodyOne: '1 of the logins you can open has a password from a known data breach. Change it.',
    body: '{count} of the logins you can open have a password from a known data breach. Change them.',
  },
} as const;
