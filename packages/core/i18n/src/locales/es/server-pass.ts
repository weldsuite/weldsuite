/**
 * WeldPass's texts the Rust server writes: the notification about leaked
 * passwords (`rust/modules/pass/src/breach_sweep.rs`).
 */

export const serverStrings = {
  leaked: {
    title: 'Contraseñas filtradas en WeldPass',
    bodyOne: '1 de los inicios de sesión que puedes abrir tiene una contraseña de una filtración de datos conocida. Cámbiala.',
    body: '{count} de los inicios de sesión que puedes abrir tienen una contraseña de una filtración de datos conocida. Cámbialas.',
  },
} as const;
