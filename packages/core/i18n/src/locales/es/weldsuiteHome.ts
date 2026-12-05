export const weldsuiteHome = {
  settingsPage: {
    title: 'WeldSuite home',
    description: 'Elige los dos widgets que aparecen en tu panel de inicio y configúralos.',
    slot1: 'Widget 1',
    slot2: 'Widget 2',
    pickWidget: 'Elige un widget',
    pickWidgetPlaceholder: 'Buscar widgets...',
    comingSoon: 'Próximamente',
    preview: 'Vista previa',
    settings: 'Configuración',
    save: 'Guardar',
    cancel: 'Cancelar',
    unsavedChanges: 'Tienes cambios sin guardar.',
    saved: 'Widgets de inicio guardados',
    saveError: 'No se pudo guardar',
    noConfigurableSettings: 'No hay configuración para este widget.',
    leavePagePrompt: 'Tienes cambios sin guardar. ¿Salir de todas formas?',
    delete: 'Eliminar',
    pickAWidget: 'Elige un widget...',
  },
  empty: {
    title: 'Tu inicio está vacío',
    description: 'Elige hasta dos widgets para mostrar aquí.',
    cta: 'Configurar widgets de inicio',
  },
  runtime: {
    demoBadge: 'Demo',
    loading: 'Cargando…',
    loadFailed: 'No se pudo cargar',
    noItems: 'Aún no hay elementos',
    empty: {
      mail: 'Bandeja vacía — no hay correos recientes',
      tasks: 'Sin tareas',
      projects: 'Aún no hay proyectos',
      tickets: 'Sin tickets abiertos',
      'desk-emails': 'Sin correos de soporte',
      'desk-livechat': 'Sin conversaciones de chat en vivo',
      'desk-ai-active': 'Sin conversaciones de IA activas',
      'desk-ai-resolved': 'Sin conversaciones de IA resueltas',
      reviews: 'Aún no hay reseñas',
      'crm-tasks': 'Sin seguimientos de CRM',
      pipeline: 'Sin tratos activos',
      sequences: 'Aún no hay secuencias',
      executions: 'Sin ejecuciones recientes',
      workflows: 'Sin flujos de trabajo configurados',
      meetings: 'Sin reuniones',
      'meet-history': 'Sin reuniones pasadas',
      'chat-activity': 'Sin actividad reciente',
      'chat-dms': 'Sin mensajes directos',
      'chat-channels': 'Aún no hay canales',
      calendar: 'Sin eventos',
      calls: 'Aún no hay llamadas',
      files: 'Aún no hay archivos',
      domains: 'Sin dominios',
    },
    emptyDescription: {
      mail: 'Los nuevos correos aparecerán aquí cuando lleguen.',
      tasks: 'Las tareas asignadas a ti aparecerán aquí.',
      projects: 'Crea tu primer proyecto para comenzar a hacer seguimiento.',
      tickets: 'Los nuevos tickets de soporte aparecerán aquí.',
      'desk-emails': 'Los correos de soporte entrantes llegarán aquí.',
      'desk-livechat': 'Las conversaciones de chat en vivo activas aparecen aquí.',
      'desk-ai-active': 'Las conversaciones gestionadas por tu agente de IA aparecen aquí.',
      'desk-ai-resolved': 'Las conversaciones de IA resueltas aparecerán aquí.',
      reviews: 'Las reseñas de clientes de todo WeldSuite aparecen aquí.',
      'crm-tasks': 'Tus seguimientos de CRM aparecerán aquí.',
      pipeline: 'Añade un trato para comenzar a hacer seguimiento de tu pipeline.',
      sequences: 'Crea una secuencia para comenzar a inscribir contactos.',
      executions: 'Las ejecuciones recientes de flujos de trabajo aparecerán aquí.',
      workflows: 'Configura un flujo de trabajo para automatizar tareas.',
      meetings: 'Las próximas reuniones aparecerán aquí.',
      'meet-history': 'Las reuniones pasadas aparecerán aquí.',
      'chat-activity': 'Las menciones, respuestas y mensajes directos aparecen aquí.',
      'chat-dms': 'Tus mensajes directos aparecerán aquí.',
      'chat-channels': 'Los canales a los que te unas aparecerán aquí.',
      calendar: 'Los eventos de los calendarios conectados aparecen aquí.',
      calls: 'Las llamadas entrantes y salientes recientes aparecen aquí.',
      files: 'Los archivos que subas o recibas aparecerán aquí.',
      domains: 'Los dominios que registres aparecerán aquí.',
    },
  },
  groups: {
    analytics: 'Analytics',
    weldmail: 'WeldMail',
    weldflow: 'WeldFlow',
    welddesk: 'WeldDesk',
    weldcrm: 'WeldCRM',
    weldconnect: 'WeldConnect',
    weldmeet: 'WeldMeet',
    weldchat: 'WeldChat',
    weldcalendar: 'WeldCalendar',
    weldcall: 'WeldCall',
    welddrive: 'WeldDrive',
    weldhost: 'WeldHost',
    weldmerge: 'WeldMerge',
  },
  widgets: {
    'analytics-activity': {
      title: 'Actividad en WeldSuite',
      description: 'Gráfico multiserie de pedidos, ingresos, tickets, leads y más.',
    },
    'weldmail-inbox': {
      title: 'Bandeja de entrada de WeldMail',
      description: 'Lista filtrada de correos recientes con etiquetas y vista previa.',
    },
    'weldflow-my-tasks': {
      title: 'Mis tareas',
      description: 'Tus tareas asignadas en WeldFlow, filtradas por estado y prioridad.',
    },
    'weldflow-projects': {
      title: 'Proyectos',
      description: 'Proyectos activos de WeldFlow con estado, progreso y fecha de vencimiento.',
    },
    'weldflow-workload': {
      title: 'Carga de trabajo',
      description: 'Disponibilidad y utilización del equipo en una ventana progresiva.',
    },
    'welddesk-tickets': {
      title: 'Tickets abiertos',
      description: 'Tickets de WeldDesk filtrados por departamento, prioridad y responsable.',
    },
    'welddesk-emails': {
      title: 'Correos de WeldDesk',
      description: 'Correos recientes recibidos en los buzones de WeldDesk.',
    },
    'welddesk-live-chat': {
      title: 'Chat en vivo',
      description: 'Conversaciones de chat en vivo activas y en espera.',
    },
    'welddesk-slack': {
      title: 'Soporte por Slack',
      description: 'Mensajes recientes del canal de soporte en Slack.',
    },
    'welddesk-discord': {
      title: 'Soporte por Discord',
      description: 'Mensajes recientes del canal de soporte en Discord.',
    },
    'welddesk-ai-active': {
      title: 'Agente de IA — activo',
      description: 'Conversaciones gestionadas actualmente por tus agentes de IA.',
    },
    'welddesk-ai-resolved': {
      title: 'Agente de IA — resuelto',
      description: 'Conversaciones resueltas recientemente con CSAT.',
    },
    'welddesk-reviews': {
      title: 'Reseñas de clientes',
      description: 'Reseñas recientes recibidas en la app, por correo y por widget.',
    },
    'weldcrm-my-tasks': {
      title: 'Tareas de WeldCRM',
      description: 'Tus seguimientos de CRM con prioridad y fecha de vencimiento.',
    },
    'weldcrm-pipeline': {
      title: 'Pipeline de ventas',
      description: 'Tratos activos agrupados por etapa con totales.',
    },
    'weldcrm-sequences': {
      title: 'Secuencias',
      description: 'Secuencias de salida con estado de inscripción y ejecución.',
    },
    'weldconnect-executions': {
      title: 'Ejecuciones de flujos de trabajo',
      description: 'Ejecuciones recientes de tus flujos de trabajo de WeldConnect.',
    },
    'weldconnect-workflows': {
      title: 'Flujos de trabajo',
      description: 'Flujos de trabajo configurados con disparador y conteos de ejecución.',
    },
    'weldmeet-upcoming': {
      title: 'Próximas reuniones',
      description: 'Tus reuniones programadas en WeldMeet.',
    },
    'weldmeet-history': {
      title: 'Reuniones pasadas',
      description: 'Reuniones recientes con participantes y duración.',
    },
    'weldchat-activity': {
      title: 'Actividad del chat de equipo',
      description: 'Menciones, mensajes directos y mensajes de canal recientes.',
    },
    'weldchat-dms': {
      title: 'Mensajes directos',
      description: 'Mensajes directos más recientes de WeldChat.',
    },
    'weldchat-channels': {
      title: 'Canales',
      description: 'Canales de WeldChat con el último mensaje y conteos de no leídos.',
    },
    'weldcalendar-week': {
      title: 'Calendario — semana',
      description: 'Vista semanal del calendario.',
    },
    'weldcalendar-schedule': {
      title: 'Calendario — agenda',
      description: 'Lista de agenda en una ventana progresiva.',
    },
    'weldcalendar-4day': {
      title: 'Calendario — 4 días',
      description: 'Cuadrícula de cuatro días de eventos.',
    },
    'weldcalendar-day': {
      title: 'Calendario — día',
      description: 'Agenda detallada de un día.',
    },
    'weldcall-history': {
      title: 'Historial de llamadas',
      description: 'Llamadas entrantes y salientes con grabaciones.',
    },
    'welddrive-recent': {
      title: 'Archivos recientes',
      description: 'Archivos modificados recientemente en WeldDrive.',
    },
    'weldhost-domains': {
      title: 'Dominios',
      description: 'Estado del dominio, fechas de vencimiento y registrador.',
    },
    'weldmerge-inbox': {
      title: 'Bandeja de WeldMerge',
      description: 'Las pull requests e incidencias que te necesitan.',
    },
  },
  fields: {
    maxRows: 'Máx. filas',
    window: 'Ventana de tiempo',
    days7: 'Últimos 7 días',
    days14: 'Últimos 14 días',
    days30: 'Últimos 30 días',
    days90: 'Últimos 90 días',
    series: 'Series',
    chartType: 'Tipo de gráfico',
    bar: 'Barras',
    line: 'Líneas',
    stacked: 'Apilado',
    status: 'Estado',
    priority: 'Prioridad',
    assigneeMe: 'Solo los míos',
    owner: 'Propietario',
    pipeline: 'Pipeline',
    department: 'Departamento',
    accounts: 'Cuentas',
    folder: 'Carpeta',
    folderInbox: 'Bandeja de entrada',
    folderSent: 'Enviados',
    folderDrafts: 'Borradores',
    folderArchive: 'Archivo',
    folderAll: 'Todos',
    labelsInclude: 'Incluir etiquetas',
    labelsExclude: 'Excluir etiquetas',
    unreadOnly: 'Solo no leídos',
    importantOnly: 'Solo importantes',
    starredOnly: 'Solo destacados',
    hasAttachment: 'Tiene adjunto',
    fromContains: 'De contiene',
    subjectContains: 'Asunto contiene',
    sort: 'Ordenar',
    sortNewest: 'Más recientes primero',
    sortOldest: 'Más antiguos primero',
    sortUnreadFirst: 'No leídos primero',
    showPreview: 'Mostrar vista previa',
    showAvatar: 'Mostrar avatar',
    metricOrders: 'Pedidos',
    metricRevenue: 'Ingresos',
    metricTickets: 'Tickets',
    metricLeads: 'Leads',
    metricMail: 'Correo',
    metricMeetings: 'Reuniones',
    metricCalls: 'Llamadas',
  },
  sidebar: {
    general: 'General',
    home: 'Inicio',
    newChat: 'Nuevo chat',
    pinned: 'Anclados',
    recent: 'Recientes',
    pin: 'Anclar',
    unpin: 'Desanclar',
    rename: 'Renombrar',
    delete: 'Eliminar',
    renameChatTitle: 'Renombrar chat',
    deleteChatTitle: '¿Eliminar el chat?',
    deleteChatDescription: '"{name}" y sus mensajes se eliminarán definitivamente.',
  },
  page: {
    greetingMorning: 'Buenos días',
    greetingAfternoon: 'Buenas tardes',
    greetingEvening: 'Buenas noches',
    fallbackName: 'equipo',
    breadcrumbHome: 'Inicio',
    breadcrumbNewChat: 'Nuevo chat',
    customizeWidgets: 'Personalizar widgets',
    openApp: 'Abrir {app}',
  },
  time: {
    now: 'ahora',
    justNow: 'ahora mismo',
    minutesShort: '{count}m',
    hoursShort: '{count}h',
    daysShort: '{count}d',
    minutesAgo: 'hace {count} min',
    hoursAgo: 'hace {count} h',
    daysAgo: 'hace {count} d',
    yesterdayShort: 'Ayer',
    today: 'Hoy',
    todayAt: 'Hoy, {time}',
    tomorrowAt: 'Mañana {time}',
    anonymousVisitor: 'Visitante anónimo',
    noSubject: '(sin asunto)',
  },
  cards: {
    headers: {
      task: 'Tarea',
      project: 'Proyecto',
      status: 'Estado',
      priority: 'Prioridad',
      progress: 'Progreso',
      dueDate: 'Fecha de vencimiento',
      due: 'Vencimiento',
      members: 'Miembros',
      availability: 'Disponibilidad',
      utilizationLast14Days: 'Utilización · últimos 14 días',
      from: 'De',
      to: 'Para',
      when: 'Cuándo',
      visitor: 'Visitante',
      channel: 'Canal',
      conversation: 'Conversación',
      state: 'Estado',
      turns: 'Turnos',
      started: 'Inicio',
      resolution: 'Resolución',
      time: 'Hora',
      customer: 'Cliente',
      rating: 'Valoración',
      source: 'Origen',
      company: 'Empresa',
      sequence: 'Secuencia',
      enrolled: 'Inscritos',
      lastRun: 'Última ejecución',
      workflow: 'Flujo de trabajo',
      steps: 'Pasos',
      duration: 'Duración',
      trigger: 'Disparador',
      runs: 'Ejecuciones',
      title: 'Título',
      attendeesShort: 'Asist.',
      meeting: 'Reunión',
      date: 'Fecha',
      participants: 'Participantes',
      activity: 'Actividad',
      person: 'Persona',
      domain: 'Dominio',
      expires: 'Caduca',
      registrar: 'Registrador',
      name: 'Nombre',
      size: 'Tamaño',
      modifiedBy: 'Modificado por',
      direction: 'Dirección',
      recording: 'Grabación',
      event: 'Evento',
    },
    analytics: {
      title: 'Gráfico de barras - Interactivo',
      description: 'Se muestran los visitantes totales de los últimos 3 meses',
      pageViews: 'Páginas vistas',
      desktop: 'Escritorio',
      mobile: 'Móvil',
    },
    flowStatus: {
      todo: 'Por hacer',
      in_progress: 'En curso',
      review: 'Revisión',
      done: 'Hecho',
    },
    flowPriority: {
      high: 'Alta',
      medium: 'Media',
      low: 'Baja',
    },
    projectStatus: {
      'on-track': 'En marcha',
      'at-risk': 'En riesgo',
      'off-track': 'Fuera de plazo',
      'on-hold': 'En espera',
      completed: 'Completado',
    },
    projectPriority: {
      critical: 'Crítica',
      high: 'Alta',
      medium: 'Media',
      low: 'Baja',
    },
    workload: {
      tasks: {
        one: '{count} tarea',
        other: '{count} tareas',
      },
      roles: {
        seniorFrontendEngineer: 'Ingeniero frontend sénior',
        backendEngineer: 'Ingeniero backend',
        customerSuccessLead: 'Responsable de Customer Success',
        salesManager: 'Responsable de ventas',
        designer: 'Diseñador',
        devopsEngineer: 'Ingeniero DevOps',
        productManager: 'Responsable de producto',
      },
    },
    aiAgentState: {
      resolving: 'Resolviendo',
      'handing-off': 'Traspasando',
      'collecting-info': 'Recopilando datos',
      'searching-kb': 'Buscando en la base de conocimiento',
      'awaiting-customer': 'Esperando respuesta',
    },
    aiResolution: {
      'kb-article': 'Artículo de la base de conocimiento',
      'self-serve': 'Autoservicio',
      workflow: 'Flujo de trabajo',
      escalated: 'Escalado',
      macro: 'Macro',
    },
    crmStatus: {
      backlog: 'Backlog',
      todo: 'Por hacer',
      in_progress: 'En curso',
      review: 'En revisión',
      testing: 'En pruebas',
      done: 'Hecho',
      cancelled: 'Cancelado',
    },
    crmPriority: {
      low: 'Baja',
      medium: 'Media',
      high: 'Alta',
    },
    pipelineStage: {
      lead: 'Cliente potencial',
      qualified: 'Cualificado',
      proposal: 'Propuesta',
      negotiation: 'Negociación',
    },
    sequenceStatus: {
      active: 'Activa',
      paused: 'Pausada',
      draft: 'Borrador',
    },
    sequenceActive: '({count} activas)',
    execStatus: {
      queued: 'En cola',
      running: 'En ejecución',
      completed: 'Completada',
      failed: 'Fallida',
      cancelled: 'Cancelada',
      timeout: 'Tiempo agotado',
    },
    workflowStatus: {
      active: 'Activo',
      paused: 'Pausado',
      draft: 'Borrador',
    },
    trigger: {
      webhook: 'Webhook',
      schedule: 'Programación',
      manual: 'Manual',
    },
    meetStatus: {
      upcoming: 'Próxima',
      scheduled: 'Programada',
      in_progress: 'En curso',
      completed: 'Completada',
      cancelled: 'Cancelada',
      recorded: 'Grabada',
    },
    meetRecorded: 'Grab.',
    chatInChannel: 'en #{channel}',
    domainStatus: {
      active: 'Activo',
      pending: 'Pendiente',
      expiring: 'Caduca pronto',
    },
    callStatus: {
      completed: 'Completada',
      failed: 'Fallida',
      busy: 'Ocupado',
      no_answer: 'Sin respuesta',
      canceled: 'Cancelada',
      answered: 'Conectada',
      ringing: 'Sonando',
    },
    callDirection: {
      inbound: 'Entrante',
      outbound: 'Saliente',
    },
    callRecorded: 'Grabada',
    callNotRecorded: 'No',
    calendar: {
      days: {
        today: 'Hoy, 20 de mayo',
        tomorrow: 'Mañana, 21 de mayo',
        friday: 'Viernes, 22 de mayo',
        saturday: 'Sábado, 23 de mayo',
      },
      weekdays: {
        mon: 'Lun',
        tue: 'Mar',
        wed: 'Mié',
        thu: 'Jue',
        fri: 'Vie',
        sat: 'Sáb',
        sun: 'Dom',
      },
      eventsShort: {
        one: '{count} ev.',
        other: '{count} ev.',
      },
      events: {
        one: '{count} evento',
        other: '{count} eventos',
      },
      attendees: {
        one: '{count} asistente',
        other: '{count} asistentes',
      },
      durations: {
        min15: '15m',
        min30: '30m',
        hour1: '1h',
        hour1min30: '1h 30m',
        allDay: 'Todo el día',
      },
      titles: {
        engineeringStandup: 'Reunión diaria de ingeniería',
        weeklyLeadershipSync: 'Sincronización semanal de dirección',
        demoAcme: 'Demo — Acme Logistics',
        oneOnOneLien: '1:1 con Lien',
        roadmapPlanningQ3: 'Planificación de la hoja de ruta del T3',
        coffeeWithSara: 'Café con Sara',
        productReview: 'Revisión de producto',
        salesCallBlueTrack: 'Llamada de ventas — BlueTrack',
        designReview: 'Revisión de diseño',
        customerInterviewVinta: 'Entrevista con cliente — Vinta',
        offsiteStrategyDay: 'Retiro — Jornada de estrategia',
      },
    },
    demo: {
      mail: [
        {
          subject: 'Re: Revisión de facturación del T2',
          preview: 'Perfecto, solo un ajuste en las líneas de IVA y podemos enviarla.',
        },
        {
          subject: 'Actualización del envío — pedido #38421',
          preview: 'El seguimiento se ha actualizado. La entrega prevista es el jueves.',
        },
        {
          subject: 'Necesito aprobación del presupuesto del proveedor',
          preview: 'Oye, ¿puedes dar el visto bueno al presupuesto antes del mediodía de hoy?',
        },
        {
          subject: 'Pago de 4.820 € enviado a tu banco',
          preview: 'Se ha iniciado un pago de 4.820,00 € a BE68***1234.',
        },
        {
          subject: 'Documento de hoja de ruta v3',
          preview: 'He actualizado el documento con los comentarios de la sincronización de ayer.',
        },
      ],
      tasks: [
        {
          title: 'Conectar el middleware de autenticación de app-api',
          project: 'Backend',
        },
        {
          title: 'Migrar la ruta /quotes a app-api',
          project: 'WeldCRM',
        },
        {
          title: 'Diseñar el flujo de incorporación del T3',
          project: 'Growth',
        },
        {
          title: 'Revisar el texto de la página de precios',
          project: 'Marketing',
        },
        {
          title: 'Investigar los reintentos del webhook de Stripe',
          project: 'Facturación',
        },
        {
          title: 'Pulir el modo oscuro de las tarjetas de aplicaciones',
          project: 'Plataforma',
        },
        {
          title: 'Lanzar el nuevo panel de inicio',
          project: 'Plataforma',
        },
      ],
      projects: [
        {
          name: 'Rediseño de la plataforma',
          due: '31 may',
        },
        {
          name: 'WeldCRM v2',
          due: '14 jun',
        },
        {
          name: 'Flujo de incorporación del T3',
          due: '1 jul',
        },
        {
          name: 'Migración a Stripe',
          due: '28 may',
        },
        {
          name: 'App móvil — Expo 54',
          due: '15 ago',
        },
        {
          name: 'Renovación del sitio web de marketing',
          due: '20 jun',
        },
        {
          name: 'Consolidación de la API',
          due: '11 jul',
        },
      ],
      tickets: [
        {
          subject: 'Falta la línea de IVA en la factura',
          preview: 'He visto que la última factura no incluye el desglose del IVA…',
        },
        {
          subject: 'No puedo acceder al portal',
          preview: 'El inicio de sesión me devuelve una y otra vez a la pantalla de SSO: ¿puedes hacer algo…',
        },
        {
          subject: 'Consulta de reembolso del pedido 2241',
          preview: '¡Hola! El pedido llegó dañado. ¿Cuál es el proceso para obtener un reembolso?',
        },
        {
          subject: '¿Cómo exportar contactos?',
          preview: 'Una duda rápida: ¿hay forma de exportar contactos en bloque como CSV?',
        },
      ],
      deskEmails: [
        {
          subject: 'Re: falta la línea de IVA en la factura',
          preview: 'Gracias: añado ahora el desglose del IVA y reenvío la factura corregida.',
          when: '09:42',
        },
        {
          subject: 'Envío retrasado — pedido #38421',
          preview: 'La retención en aduanas se resolvió esta mañana. Nueva fecha prevista: jueves 24.',
          when: '08:55',
        },
        {
          subject: 'No puedo acceder al portal',
          preview: 'El inicio de sesión me devuelve una y otra vez a la pantalla de SSO: ¿puedes hacer algo?',
          when: '08:30',
        },
        {
          subject: 'Consulta de reembolso del pedido 2241',
          preview: '¡Hola! El pedido llegó dañado. ¿Cuál es el proceso para obtener un reembolso?',
          when: 'Ayer',
        },
        {
          subject: 'Fallan los reintentos del webhook',
          preview: 'Vemos errores 502 en el endpoint /events durante la última hora.',
          when: 'Ayer',
        },
        {
          subject: '¿Cómo exportar contactos?',
          preview: 'Una duda rápida: ¿hay forma de exportar contactos en bloque como CSV?',
          when: 'Lun',
        },
      ],
      deskChats: [
        {
          visitor: 'Visitante anónimo',
          preview: 'Hola, ¿el plan Pro incluye el módulo WMS?',
          when: 'ahora',
        },
        {
          visitor: 'Lien De Smet',
          preview: 'Atascado en el pago: Stripe dice que falló el 3-D Secure.',
          when: '2m',
        },
        {
          visitor: 'Tom Hendrickx',
          preview: '¿Cómo roto la clave de API?',
          when: '8m',
        },
        {
          visitor: 'Visitante anónimo',
          preview: '¿Puede WeldFlow sincronizarse con Jira?',
          when: '24m',
        },
        {
          visitor: 'Jeroen V.',
          preview: 'Busco que me llamen esta tarde.',
          when: '1h',
        },
        {
          visitor: 'Camille R.',
          preview: '¿Dónde puedo encontrar el registro de cambios?',
          when: '3h',
        },
      ],
      deskSlack: [
        {
          message: '¿Estáis viendo los mismos 502 en /events?',
          when: '4m',
        },
        {
          message: 'Presupuesto adjunto, por favor dad el visto bueno antes de que acabe el día.',
          when: '17m',
        },
        {
          message: 'Reembolso procesado del pedido 2241: caso cerrado.',
          when: '52m',
        },
        {
          message: 'Transferencia del dominio confirmada: el DNS se está propagando ahora.',
          when: '2h',
        },
        {
          message: 'He recibido la factura corregida, ¡gracias!',
          when: 'Ayer',
        },
      ],
      deskDiscord: [
        {
          message: 'Me salen errores de CORS en el widget, ¿alguien más?',
          when: '6m',
        },
        {
          message: '¡Me encantaría poder editar tickets en bloque!',
          when: '21m',
        },
        {
          message: 'La clave de firma del webhook se rotó correctamente.',
          when: '1h',
        },
        {
          message: '¿Dónde encuentro las cabeceras de límite de uso de la API?',
          when: '3h',
        },
        {
          message: 'El despliegue se ve limpio por nuestra parte.',
          when: 'Ayer',
        },
      ],
      deskAiActive: [
        {
          customer: 'Sara Mertens',
          intent: 'Reembolso del pedido #2241: envío dañado',
          started: '2m',
        },
        {
          customer: 'Visitante anónimo',
          intent: 'Consulta de precios del plan Pro + WMS',
          started: '4m',
        },
        {
          customer: 'Pieter Janssens',
          intent: 'Bucle de redirección de SSO al iniciar sesión en el portal',
          started: '11m',
        },
        {
          customer: 'Tom Hendrickx',
          intent: 'Cómo rotar la clave de API',
          started: '18m',
        },
        {
          customer: 'Maxime Leroy',
          intent: 'Fecha prevista del envío de sustitución',
          started: '42m',
        },
        {
          customer: 'Camille R.',
          intent: 'Exportar contactos en bloque como CSV',
          started: '1h',
        },
      ],
      deskAiResolved: [
        {
          customer: 'Lien De Smet',
          intent: 'Cómo invitar a un miembro del equipo',
          when: '4m',
        },
        {
          customer: 'Visitante anónimo',
          intent: 'Precios del plan Pro',
          when: '12m',
        },
        {
          customer: 'Tom Hendrickx',
          intent: 'Restablecer la 2FA sin código de respaldo',
          when: '38m',
        },
        {
          customer: 'Pieter Janssens',
          intent: 'Error: el PDF de la factura sale en blanco para clientes de la UE',
          when: '1h',
        },
        {
          customer: 'Camille R.',
          intent: '¿Dónde está el botón de exportar?',
          when: '2h',
        },
        {
          customer: 'Jeroen V.',
          intent: 'Cancelar la renovación automática del dominio',
          when: 'Ayer',
        },
      ],
      deskReviews: [
        {
          customer: 'Sara Mertens',
          source: 'En la aplicación',
          comment: 'Asistencia rapidísima: ¡problema resuelto en menos de 10 minutos!',
          when: '12m',
        },
        {
          customer: 'Pieter Janssens',
          source: 'Correo',
          comment: 'Útil, pero hicieron falta un par de idas y venidas para resolverlo.',
          when: '1h',
        },
        {
          customer: 'Maxime Leroy',
          source: 'Widget',
          comment: 'El proceso de reembolso es más lento de lo que esperaría para reclamaciones por daños.',
          when: '3h',
        },
        {
          customer: 'Camille R.',
          source: 'En la aplicación',
          comment: 'La base de conocimiento me salvó: respondió mi pregunta al instante.',
          when: 'Ayer',
        },
        {
          customer: 'Jeroen V.',
          source: 'Correo',
          comment: 'Siempre atentos, siempre amables. 10/10.',
          when: 'Ayer',
        },
        {
          customer: 'Tom Hendrickx',
          source: 'Widget',
          comment: 'Obtuve mi respuesta, pero el agente del chat parecía seguir un guion.',
          when: 'Lun',
        },
      ],
      crmTasks: [
        {
          title: 'Hacer seguimiento con Acme del presupuesto',
          due: '21 may',
        },
        {
          title: 'Preparar la demo para Vinta',
          due: '22 may',
        },
        {
          title: 'Enviar la revisión de facturación del T2',
          due: '19 may',
        },
        {
          title: 'Programar la llamada de incorporación',
          due: '24 may',
        },
        {
          title: 'Actualizar el desglose de precios',
          due: 'Hoy',
        },
        {
          title: 'Contrato de renovación — Telia',
          due: '28 may',
        },
        {
          title: 'Llamada de cualificación de cliente potencial',
          due: '25 may',
        },
      ],
      pipeline: [
        {
          title: 'Ampliación de BlueTrack',
        },
        {
          title: 'Complemento de Lumière',
        },
        {
          title: 'Migración de Newshop',
        },
        {
          title: 'Negociación SaaS de Vinta',
        },
        {
          title: 'Licencia de plataforma de Acme',
        },
        {
          title: 'Despliegue de Telia',
        },
        {
          title: 'Despliegue en los países nórdicos',
        },
        {
          title: 'Plan multipuesto',
        },
        {
          title: 'Renovación anual',
        },
        {
          title: 'Ampliación Premium',
        },
      ],
      sequences: [
        {
          name: 'Prospección saliente del T3 — Sector tecnológico',
          description: 'Correo en frío a CTO de SaaS de mercado medio',
          lastRun: 'Hoy',
        },
        {
          name: 'Nutrición de clientes potenciales fríos',
          description: 'Correo semanal de valor + caso de éxito',
          lastRun: 'Ayer',
        },
        {
          name: 'Incorporación de la prueba',
          description: 'Correos de guía los días 0/2/7',
          lastRun: '15 may',
        },
        {
          name: 'Recordatorio de renovación',
          description: 'Contacto previo a la renovación a los 30/14/3 días',
          lastRun: 'Hoy',
        },
        {
          name: 'Aviso de mejora de plan — Pro',
          description: 'Se activa cuando el uso supera el 80 %',
          lastRun: '—',
        },
        {
          name: 'Reactivación UE',
          description: 'Clientes inactivos desde hace 90 días',
          lastRun: 'hace 2 h',
        },
        {
          name: 'Serie de bienvenida',
          description: 'Primeros 14 días tras el registro',
          lastRun: '19 may',
        },
      ],
      executions: [
        {
          workflowName: 'Sincronizar Stripe → facturas',
          startedAgo: 'hace 2 min',
        },
        {
          workflowName: 'Nuevo ticket → alerta de Slack',
          startedAgo: 'hace 12 min',
        },
        {
          workflowName: 'Correo de resumen diario de cuentas por pagar',
          startedAgo: 'hace 38 min',
        },
        {
          workflowName: 'Cliente potencial → alta o actualización de contacto del CRM',
          startedAgo: 'hace 1 h',
        },
        {
          workflowName: 'Recordatorio de renovación de dominio',
          startedAgo: 'hace 2 h',
        },
        {
          workflowName: 'Confirmación de pedido → correo',
          startedAgo: 'hace 3 h',
        },
        {
          workflowName: 'Reintento de webhook — Stripe',
          startedAgo: 'Ayer',
        },
      ],
      workflows: [
        {
          name: 'Sincronizar Stripe → facturas',
          description: 'Refleja los cobros de Stripe en WeldBooks como facturas pagadas',
        },
        {
          name: 'Cliente potencial → alta o actualización de contacto del CRM',
          description: 'Crea o actualiza un contacto del CRM a partir de los nuevos clientes potenciales del sitio web',
        },
        {
          name: 'Correo de resumen diario de cuentas por pagar',
          description: 'Envía cada mañana un resumen de las facturas de compra abiertas y sus vencimientos',
        },
        {
          name: 'Nuevo ticket → alerta de Slack',
          description: 'Avisa en #support cuando llega un ticket nuevo de prioridad alta',
        },
        {
          name: 'Confirmación de pedido → correo',
          description: 'Envía un correo de confirmación con tu marca en cada nuevo pedido de la tienda web',
        },
        {
          name: 'Recordatorio de renovación de dominio',
          description: 'Envía un correo a los clientes 30 días antes de que caduque su dominio',
        },
        {
          name: 'Secuencia de correos de bienvenida',
          description: 'Secuencia de incorporación de tres pasos para nuevos registros',
        },
      ],
      meetings: [
        {
          time: '10:00',
          title: 'Sincronización semanal de dirección',
        },
        {
          time: '11:30',
          title: 'Demo — Acme Logistics',
        },
        {
          time: '14:00',
          title: '1:1 con Lien',
        },
        {
          time: '16:00',
          title: 'Planificación de la hoja de ruta del T3',
        },
        {
          time: 'Ayer 16:00',
          title: 'Entrevista con cliente — BlueTrack',
        },
      ],
      meetingHistory: [
        {
          title: 'Sincronización semanal de dirección',
          date: 'Hoy, 10:00',
        },
        {
          title: 'Demo — Acme Logistics',
          date: 'Hoy, 11:30',
        },
        {
          title: 'Llamada de ventas — BlueTrack',
          date: 'Ayer, 16:00',
        },
        {
          title: 'Entrevista con cliente — Vinta',
          date: 'Ayer, 14:30',
        },
        {
          title: '1:1 con Lien',
          date: '18 may',
        },
        {
          title: 'Planificación de la hoja de ruta del T3',
          date: '17 may',
        },
        {
          title: 'Sincronización rápida — Camille',
          date: '16 may',
        },
      ],
      channels: [
        {
          message: '@gert, ¿puedes revisar la página de precios esta noche?',
          when: '12m',
        },
        {
          message: 'Sí — Vermeulen recibió la factura corregida esta mañana.',
          when: '38m',
        },
        {
          message: '@gert, el presupuesto del proveedor necesita tu aprobación antes de que acabe el día.',
          when: '2h',
        },
        {
          message: 'He actualizado el archivo de Figma con los comentarios de ayer.',
          when: '4h',
        },
        {
          message: 'Despliegue a producción a las 22:00 CET — aviso.',
          when: 'Ayer',
        },
        {
          message: '¡Pausa para el café a las 15:00 de hoy!',
          when: 'Lun',
        },
        {
          message: '¿Alguien más tiene problemas con la VPN?',
          when: 'Dom',
        },
      ],
      domains: [
        {
          expires: '1 jun',
        },
        {
          expires: '17 jun',
        },
        {
          expires: '23 jul',
        },
        {
          expires: '16 nov',
        },
        {
          expires: '—',
        },
      ],
      files: [
        {
          name: 'Presupuesto del T2 — final',
          when: 'hace 12 min',
        },
        {
          name: 'Guía de marca v3',
          when: 'hace 1 h',
        },
        {
          name: 'Presentación de incorporación',
          when: 'Ayer',
        },
        {
          name: 'Contrato de proveedor — Acme',
          when: '2d',
        },
        {
          name: 'Conjunto de logotipos',
          when: '3d',
        },
      ],
    },
    chatDemo: {
      activity: {
        reviewPricing: {
          title: '@gert, ¿puedes revisar la página de precios esta noche?',
          body: 'Última revisión antes de publicar — son 5 minutos, me encantaría que le echaras un vistazo.',
        },
        correctedInvoice: {
          title: 'Ha respondido a tu mensaje',
          body: 'Sí — Vermeulen recibió la factura corregida esta mañana.',
        },
        vpnDm: {
          title: 'Tom te ha enviado un mensaje directo',
          body: 'Una cosa rápida: ¿tienes 5 minutos para hablar de la configuración de la VPN?',
        },
        supplierQuote: {
          title: '@gert, el presupuesto del proveedor necesita tu aprobación',
          body: 'Presupuesto de Acme adjunto: apruébalo antes de que acabe el día.',
        },
        onboardingThread: {
          title: 'Ha respondido en el hilo «Incorporación del T3»',
          body: 'He actualizado el archivo de Figma con los comentarios de ayer.',
        },
        deploymentNotes: {
          title: '@gert te ha etiquetado en las notas de despliegue',
          body: 'Despliegue a producción a las 22:00 CET — aviso.',
        },
        syncDm: {
          title: 'Maxime te ha enviado un mensaje directo',
          body: 'Genial, avísame cuando tengas tiempo para sincronizarnos.',
        },
      },
      dms: {
        deployDone: 'Genial, avísame cuando termine el despliegue.',
        vpnConfig: '¿Tienes 5 minutos para hablar de la configuración de la VPN?',
        correctedInvoice: 'Sí — Vermeulen recibió la factura corregida.',
        wednesday: 'Perfecto, el miércoles me va bien.',
        acmeQuote: 'Presupuesto de Acme adjunto, por favor revísalo.',
        figmaPass: 'He actualizado el archivo de Figma con la última revisión.',
        deployNotes: 'Despliegue a producción a las 22:00 CET — aviso.',
      },
    },
  },
};
