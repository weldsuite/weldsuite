/**
 * Las páginas de WeldBound para destinatarios (apps/web/bound-portal): darse de baja, las preferencias de
 * correo y la confirmación del doble opt-in.
 */
import type { boundPortal as en } from '../en/bound-portal';

export const boundPortal: typeof en = {
  meta: {
    title: 'Preferencias de correo',
    unsubscribeTitle: 'Darse de baja · {workspace}',
    preferencesTitle: 'Preferencias de correo · {workspace}',
    confirmTitle: 'Confirma tu suscripción',
  },

  notFound: {
    title: 'Página no encontrada',
    body: 'Aquí no hay nada. Abre el enlace del correo electrónico que has recibido.',
  },

  invalid: {
    title: 'Este enlace ya no funciona',
    body: 'Abre el enlace de un correo más reciente del remitente.',
  },

  error: {
    title: 'Algo ha salido mal',
    body: 'No hemos podido cargar esta página. Comprueba tu conexión e inténtalo de nuevo.',
    retry: 'Intentarlo de nuevo',
  },

  rateLimited: 'Demasiados intentos. Espera un minuto e inténtalo de nuevo.',

  unsubscribe: {
    title: 'Darse de baja',
    intro: 'Recibes correos de {workspace} en {email}.',
    topicIntro: 'Este correo se te ha enviado como parte de {topic}.',
    topicButton: 'Darme de baja de {topic}',
    allButton: 'Darme de baja de todo',
    reasonLegend: '¿Por qué te das de baja? (opcional)',
    reasons: {
      tooMany: 'Recibo demasiados correos',
      notRelevant: 'Los correos no me interesan',
      neverSignedUp: 'Nunca me suscribí a estos correos',
      other: 'Otro motivo',
    },
    detailsLabel: '¿Quieres añadir algo? (opcional)',
    working: 'Dándote de baja…',
    failed: 'No hemos podido darte de baja. Inténtalo de nuevo.',
    doneTopicTitle: 'Te has dado de baja de {topic}',
    doneTopicBody: '{workspace} ya no enviará correos de {topic} a {email}. Es posible que aún llegue un correo que ya estaba en camino.',
    doneAllTitle: 'Te has dado de baja',
    doneAllBody: '{workspace} ya no enviará correos de marketing a {email}. Es posible que aún llegue un correo que ya estaba en camino.',
    preferencesLink: 'Gestionar tus preferencias de correo',
  },

  preferences: {
    title: 'Preferencias de correo',
    intro: 'Elige qué correos envía {workspace} a {email}.',
    legend: 'Temas',
    empty: 'No hay temas entre los que elegir.',
    save: 'Guardar preferencias',
    saving: 'Guardando…',
    saved: 'Tus preferencias se han guardado.',
    failed: 'No hemos podido guardar tus preferencias. Inténtalo de nuevo.',
    unsubscribeAll: 'Darme de baja de todo',
    unsubscribedAll: 'Te has dado de baja de todo. Vuelve a activar un tema y guarda para recibirlo de nuevo.',
  },

  confirm: {
    working: 'Confirmando tu suscripción…',
    noScript: 'Selecciona el botón para confirmar tu suscripción.',
    submit: 'Confirmar mi suscripción',
    confirmedTitle: 'Tu suscripción está confirmada',
    confirmedBody: 'Gracias. Recibirás correos de {workspace} en esta dirección.',
    confirmedGeneric: 'Gracias. Recibirás los correos a los que te has suscrito.',
    topicsLabel: 'Te has suscrito a:',
    expiredTitle: 'Este enlace ha caducado',
    expiredBody: 'Los enlaces de confirmación funcionan durante 7 días. Vuelve a suscribirte para recibir uno nuevo.',
    invalidTitle: 'Este enlace no funciona',
    invalidBody: 'Este enlace de confirmación no es válido. Comprueba que has abierto el enlace completo del correo.',
    failed: 'No hemos podido confirmar tu suscripción. Inténtalo de nuevo.',
  },
};
