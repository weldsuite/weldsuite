/**
 * El portal de firma de WeldSign (apps/web/sign-portal), en español.
 *
 * Todo lo que lee un firmante. Un valor va como `{sender}` (los nombres quedan
 * en inglés) y un número es un grupo de plurales cuyas formas conservan
 * `{count}`. Se tutea al firmante.
 */
import type { signPortal as en } from '../en/sign-portal';

export const signPortal: typeof en = {
  metaTitle: 'Firmar un documento',
  metaDescription: 'Revisa y firma el documento que te han enviado.',
  home: {
    title: 'Firmar un documento',
    body: 'Abre el enlace del correo electrónico que has recibido para revisar y firmar el documento.',
  },
  poweredBy: 'Firmas electrónicas con WeldSign',
  language: 'Idioma',
  loading: 'Cargando',

  opening: {
    title: 'Abriendo tu documento',
  },
  notFound: {
    title: 'Este enlace no funciona',
    body: 'El enlace no es válido o ya no está activo. Pide uno nuevo a la persona que te lo envió.',
  },
  error: {
    title: 'Algo ha salido mal',
    body: 'No hemos podido cargar tu documento. Comprueba tu conexión e inténtalo de nuevo.',
    retry: 'Intentarlo de nuevo',
    generic: 'Algo ha salido mal. Inténtalo de nuevo.',
    network: 'No hemos podido conectar con el servidor. Comprueba tu conexión e inténtalo de nuevo.',
  },

  code: {
    emailTitle: 'Introduce tu código',
    emailBody: 'Hemos enviado un código a {hint}. Introdúcelo para abrir el documento.',
    emailBodyNoHint: 'Hemos enviado un código a tu dirección de correo electrónico. Introdúcelo para abrir el documento.',
    accessTitle: 'Introduce el código de acceso',
    accessBody: 'El remitente ha compartido contigo un código de acceso. Introdúcelo para abrir el documento.',
    label: 'Código',
    submit: 'Continuar',
    verifying: 'Comprobando',
    resend: 'Enviar un código nuevo',
    resent: 'Te hemos enviado un código nuevo.',
    wrongCode: 'Ese código no es correcto.',
    wrongCodeAttemptsLeft: {
      one: 'Ese código no es correcto. Te queda {count} intento.',
      other: 'Ese código no es correcto. Te quedan {count} intentos.',
    },
    locked: 'Demasiados intentos fallidos. Pide al remitente que te envíe un enlace nuevo.',
    tooManyResends: 'Acabas de solicitar un código. Espera un minuto e inténtalo de nuevo.',
  },

  closed: {
    expired: {
      title: 'Esta solicitud ha caducado',
      body: 'Ha pasado el plazo para firmar este documento. Pide al remitente que lo envíe de nuevo.',
    },
    voided: {
      title: 'Esta solicitud se ha cancelado',
      body: 'El remitente ha cancelado esta solicitud, por lo que el documento ya no se puede firmar.',
    },
    declined: {
      title: 'Esta solicitud se ha rechazado',
      body: 'Un firmante se ha negado a firmar, por lo que el documento ya no se puede firmar.',
    },
    youDeclined: {
      title: 'Has rechazado firmar',
      body: 'Se lo hemos comunicado al remitente. Puedes cerrar esta página.',
    },
  },

  consent: {
    title: 'Antes de firmar',
    intro: '{sender} te ha pedido que revises y firmes "{title}".',
    introNoSender: 'Se te ha pedido que revises y firmes "{title}".',
    disclosureTitle: 'Registros y firmas electrónicos',
    disclosure: [
      'Al seleccionar "Estoy de acuerdo", aceptas revisar y firmar este documento de forma electrónica.',
      'Tu firma electrónica es tan vinculante como una firma manuscrita.',
      'Puedes descargar una copia del documento firmado cuando todos hayan firmado.',
      'Puedes pedir al remitente una copia en papel en cualquier momento.',
      'No tienes que aceptar. En su lugar, puedes rechazar firmar.',
    ],
    agree: 'Estoy de acuerdo',
    agreeing: 'Guardando',
    decline: 'Rechazar firmar',
    review: 'Revisar el documento',
  },

  /** Firmas electrónicas avanzadas y cualificadas (eIDAS): el firmante demuestra su identidad ante un prestador de servicios de confianza. */
  eidas: {
    levelTitle: {
      aes: 'Firma electrónica avanzada',
      qes: 'Firma electrónica cualificada',
    },
    levelBody: {
      aes: 'Este documento requiere una firma electrónica avanzada. Está vinculada únicamente a ti y muestra si el documento cambia después.',
      qes: 'Este documento requiere una firma electrónica cualificada. En la UE tiene la misma validez jurídica que una firma manuscrita.',
    },
    confirmWith:
      'Confirmarás tu identidad con {provider}. Ten a mano tu pasaporte o documento de identidad: puede que tengas que escanearlo con el teléfono.',
    confirmWithoutProvider:
      'Confirmarás tu identidad con un prestador de servicios de confianza. Ten a mano tu pasaporte o documento de identidad: puede que tengas que escanearlo con el teléfono.',
    finish: 'Continuar con {provider}',
    finishNoProvider: 'Continuar con la verificación de identidad',
    finishing: 'Abriendo',
    unavailable: 'Firmar con un certificado no está disponible en este momento. Inténtalo más tarde o consúltalo con el remitente.',
    returnedFailed: 'La firma con {provider} no ha funcionado. Puedes intentarlo de nuevo o rechazar firmar.',
    returnedFailedNoProvider: 'La firma no ha funcionado. Puedes intentarlo de nuevo o rechazar firmar.',
    returnedCancelled: 'Has parado antes de firmar. Puedes intentarlo de nuevo o rechazar firmar.',
    signedWith: {
      aes: 'Firmado con una firma electrónica avanzada',
      qes: 'Firmado con una firma electrónica cualificada',
    },
    evidence: 'Descargar informe de evidencias',
  },

  sign: {
    from: 'De {sender}',
    page: 'Página {page} de {total}',
    pdfLoading: 'Cargando documento',
    pdfFailed: 'No hemos podido mostrar este documento.',
    pdfRetry: 'Intentarlo de nuevo',
    fieldsLeft: {
      one: 'Falta {count} campo obligatorio',
      other: 'Faltan {count} campos obligatorios',
    },
    allDone: 'Todos los campos obligatorios están rellenados',
    next: 'Siguiente campo',
    start: 'Empezar',
    finish: 'Finalizar',
    finishing: 'Finalizando',
    menu: 'Más opciones',
    decline: 'Rechazar firmar',
    finishFailed: 'No hemos podido finalizar la firma. Revisa tus campos e inténtalo de nuevo.',
    finishPending: 'Tu firma se ha guardado, pero todavía no hemos podido completar la solicitud. Selecciona Finalizar de nuevo en un momento.',
    sessionExpired: 'Tu sesión ha caducado. Abre el enlace de nuevo si esto sigue ocurriendo.',
    signHere: 'Firma aquí',
    initialHere: 'Rubrica',
    signatureField: 'Campo de firma',
    initialsField: 'Campo de iniciales',
    changeSignature: 'Cambiar firma',
    changeInitials: 'Cambiar iniciales',
    textField: 'Campo de texto',
    checkboxField: 'Casilla de verificación',
    autoField: 'Se rellena automáticamente',
    required: 'obligatorio',
  },

  adopt: {
    signatureTitle: 'Adopta tu firma',
    initialsTitle: 'Adopta tus iniciales',
    description: 'Se usará en todos los campos de este tipo del documento.',
    tabDraw: 'Dibujar',
    tabType: 'Escribir',
    tabUpload: 'Subir',
    drawLabel: 'Dibuja aquí con el dedo o el ratón',
    drawArea: 'Área de dibujo',
    clear: 'Borrar',
    typeLabel: 'Tu nombre',
    typeLabelInitials: 'Tus iniciales',
    typePreview: 'Vista previa',
    uploadChoose: 'Elegir una imagen',
    uploadReplace: 'Elegir otra imagen',
    uploadHint: 'Usa una foto o un escaneo de tu firma sobre papel blanco. PNG o JPG.',
    uploadInvalid: 'Ese archivo no es una imagen que podamos leer.',
    uploadTooBig: 'Esa imagen es demasiado grande. Elige una de menos de 8 MB.',
    empty: 'Añade primero tu firma.',
    emptyInitials: 'Añade primero tus iniciales.',
    tooLarge: 'Esa firma es demasiado detallada. Bórrala e inténtalo con una más sencilla.',
    confirm: 'Adoptar y usar',
    cancel: 'Cancelar',
    close: 'Cerrar',
  },

  decline: {
    title: 'Rechazar firmar',
    body: 'Se informará al remitente de que has rechazado firmar y del motivo. Esto no se puede deshacer.',
    reasonLabel: 'Motivo',
    reasonPlaceholder: 'Cuéntale al remitente por qué no firmas',
    reasonRequired: 'Introduce un motivo.',
    submit: 'Rechazar',
    submitting: 'Rechazando',
    cancel: 'Volver',
    failed: 'No hemos podido enviar tu respuesta. Inténtalo de nuevo.',
  },

  result: {
    signedTitle: 'Has firmado',
    signedBody: 'Gracias. Te enviaremos por correo electrónico el documento firmado cuando todos hayan firmado.',
    notYetTitle: 'Todavía no es tu turno',
    notYetBody: 'Otras personas tienen que firmar primero. Te escribiremos por correo electrónico cuando sea tu turno.',
    completedTitle: 'Todos han firmado',
    completedBody: 'El documento está completo. Descarga tu copia firmada a continuación.',
    download: 'Descargar PDF firmado',
    sentBy: 'Enviado por {sender}',
  },
};
