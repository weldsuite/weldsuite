/** WeldBound text the server writes. Exported by `pnpm rust:i18n`. */
export const serverStrings = {
  confirmEmail: {
    subject: 'Confirma tu suscripción',
    intro: 'Confirma que quieres recibir correos de {sender}.',
    topics: 'Te suscribes a:',
    button: 'Confirmar suscripción',
    ignore: 'Si no lo has solicitado, ignora este mensaje. No quedarás suscrito.',
    expires: 'Este enlace funciona durante 7 días.',
  },
  checks: {
    topicMissing: 'Elige el tema del que trata esta campaña',
    topicGone: 'El tema ya no existe',
    topicArchived: 'El tema está archivado: elige otro',
    audienceNoTopic: 'Elige un tema para ver quién recibe la campaña',
    audienceEmpty: 'Nadie recibiría esta campaña',
    subjectMissing: 'Escribe un asunto',
    senderMissing: 'Indica la dirección del remitente en la campaña o en los ajustes',
    senderInvalid: 'La dirección del remitente no es una dirección de correo válida',
    domainMissing:
      'El dominio del remitente no está configurado: añádelo y verifícalo en los ajustes de envío',
    domainUnverified: 'El dominio del remitente aún no está verificado: publica sus registros DNS',
    domainNoDkim: 'El dominio del remitente aún no tiene registro DKIM',
    domainNotEnabled:
      'El dominio del remitente no está habilitado para campañas: habilítalo en los ajustes de envío',
    dmarcMissing:
      'El dominio del remitente necesita un registro DMARC: Gmail y Yahoo lo exigen para el correo masivo',
    addressMissing:
      'Añade tu dirección postal en los ajustes: todas las campañas la muestran en el pie',
    contentMissing: 'La campaña aún no tiene contenido',
    contentNotDocument: 'El contenido no es un documento válido',
    contentInvalid: 'El contenido no es válido: {detail}',
    contentRender: 'No se puede generar el contenido: {detail}',
    contentPlaceholder: 'El mensaje aún tiene una imagen de relleno: sustitúyela por la tuya',
    mergeNoContent: 'No hay contenido que comprobar',
    sizeNoContent: 'No hay contenido que medir',
    sizeTooBig: 'El mensaje pesa {size} KB; Gmail recorta los mensajes de más de 102 KB',
    poolNotSetUp: 'El envío no está configurado en esta instalación',
    poolOff: 'El envío está desactivado por ahora',
    linkDomainMissing: 'El dominio de los enlaces no está configurado en esta instalación',
    policySuspended: 'El envío está suspendido para este espacio de trabajo: contacta con soporte',
    policyPaused: 'El envío está en pausa para este espacio de trabajo: contacta con soporte',
    policyRestricted:
      'El envío se limita a {limit} destinatarios mientras el espacio de trabajo está en revisión',
    quotaLow: 'A la cuota de este mes le quedan {left} correos, menos que la audiencia',
    quotaUsedUp: 'La cuota de este mes está agotada',
    creditsLow:
      'La cuota de este mes y tus créditos alcanzan para {left} correos más, menos que la audiencia: recarga créditos para enviar',
    mergeSubject: 'Asunto: {problem}',
    mergePreheader: 'Texto de vista previa: {problem}',
    mergeBody: 'Contenido: {problem}',
    mergeEmpty: 'Etiqueta de combinación vacía: {{ }}',
    mergeOnlyTags:
      "Solo se admiten {{ etiquetas de combinación }}; quita el '{%' o el '{#' del texto",
    mergeNotClosed: "Una etiqueta de combinación no está cerrada: cada '{{' necesita su '}}'",
    mergeTemplate: 'Plantilla no válida: {kind}',
    mergeInvalidTag: 'Etiqueta de combinación no válida {tag}: {kind}',
    mergeUnsupportedTag:
      'Etiqueta de combinación no admitida {tag}: usa una variable como contact.first_name, con filtros si quieres',
    mergeUnknownTag: 'Etiqueta de combinación desconocida {tag}',
    mergeUnsupportedFilter: 'Filtro no admitido en {tag}: {filter}',
    mergeUnknownFilter: "Filtro desconocido '{name}' en {tag}",
    mergeFilterArgs:
      'Argumento de filtro no admitido en {tag}: solo se permiten texto, números y true/false',
    mergeRender: 'No se pudo personalizar el mensaje: {detail}',
  },
  pause: {
    manual: 'Pausada por un miembro del equipo',
    quota: 'La cuota de envío de este mes está agotada',
    credits:
      'La cuota de envío de este mes está agotada y no quedan créditos para más: recarga créditos y reanuda la campaña',
    sender:
      'El dominio del remitente ya no está listo para campañas: revísalo en los ajustes de envío y luego reanúdala',
    autoHardBounce: 'Demasiados rebotes duros: el {rate}% de los correos rebotó de forma definitiva',
    autoComplaint: 'Demasiadas quejas: el {rate}% de los correos entregados se marcó como spam',
  },
  failure: {
    noMessage: 'La campaña no tiene un mensaje generado',
    noSender: 'La campaña no tiene dirección de remitente',
    personalize: 'No se pudo personalizar el mensaje: {detail}',
    audience: 'No se pudo determinar la audiencia: {detail}',
  },
};
