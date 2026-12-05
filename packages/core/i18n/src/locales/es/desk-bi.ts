export const deskBi = {
  title: 'Conector de BI',
  description: 'Lee los datos de tu servicio de asistencia en Power BI o Excel mediante un feed OData de solo lectura.',
  feed: {
    title: 'URL del feed',
    description: 'Pega esta dirección en Power BI o Excel. Enumera todas las tablas de abajo.',
    label: 'URL del feed OData',
    copy: 'Copiar',
    copied: 'Copiado',
    copyFailed: 'No se pudo copiar. Selecciona la dirección y cópiala a mano.',
  },
  key: {
    title: 'Clave de API',
    description: 'El feed se lee con una clave de API, enviada como contraseña. Crea una clave con el permiso Informes (conector de BI): puede leer los datos del servicio de asistencia y nada más.',
    action: 'Crear una clave de API',
  },
  tables: {
    title: 'Tablas',
    description: 'Cada tabla es de solo lectura. Nunca se incluyen el texto de los mensajes, los archivos adjuntos ni las grabaciones de llamadas.',
    name: 'Tabla',
    contains: 'Contiene',
    items: {
      Conversations: 'Conversaciones con su estado, canal, responsable, prioridad, SLA y tiempos',
      Messages: 'Cada mensaje, nota y evento de una conversación, sin el texto',
      SlaClocks: 'Los relojes de SLA de cada conversación: objetivo, tiempo transcurrido e incumplimientos',
      Calls: 'Llamadas telefónicas con dirección, resultado, tiempo en cola y duración',
      Teams: 'Equipos y cómo están configurados',
      TicketTypes: 'Tipos de ticket y sus valores predeterminados',
      Agents: 'Miembros del espacio de trabajo y si están activos',
      Problems: 'Problemas con causa raíz, solución provisional y resolución',
      CatalogItems: 'Elementos del catálogo de servicios',
      Articles: 'Artículos del centro de ayuda con visitas y votos, sin el texto',
    },
  },
  powerBi: {
    title: 'Conectar Power BI',
    steps: [
      'En Power BI Desktop, elige Obtener datos y después Fuente de OData.',
      'Pega la URL del feed y elige Aceptar.',
      'Elige Básica. Introduce cualquier nombre de usuario y la clave de API como contraseña.',
      'Elige las tablas que necesites y elige Cargar.',
    ],
  },
  excel: {
    title: 'Conectar Excel',
    steps: [
      'Abre la pestaña Datos y elige Obtener datos, Desde otras fuentes, Desde fuente de OData.',
      'Pega la URL del feed y elige Aceptar.',
      'Elige Básica. Introduce cualquier nombre de usuario y la clave de API como contraseña.',
      'Elige las tablas que necesites y elige Cargar.',
    ],
  },
  refresh: {
    title: 'Actualizar en el servicio de Power BI',
    body: 'Después de publicar un informe, abre la configuración del conjunto de datos en el servicio de Power BI, edita las credenciales del origen de datos y elige Básica con el mismo usuario y la misma clave de API. Sin esto, una actualización programada falla.',
  },
};
