export const weldsuiteHome = {
  settingsPage: {
    title: 'Accueil WeldSuite',
    description: 'Choisissez les deux widgets affichés sur votre tableau de bord d’accueil, puis configurez-les.',
    slot1: 'Widget 1',
    slot2: 'Widget 2',
    pickWidget: 'Choisir un widget',
    pickWidgetPlaceholder: 'Rechercher des widgets...',
    comingSoon: 'Bientôt disponible',
    preview: 'Aperçu',
    settings: 'Paramètres',
    save: 'Enregistrer',
    cancel: 'Annuler',
    unsavedChanges: 'Vous avez des modifications non enregistrées.',
    saved: 'Widgets d’accueil enregistrés',
    saveError: 'Échec de l’enregistrement',
    noConfigurableSettings: 'Aucun paramètre pour ce widget.',
    leavePagePrompt: 'Vous avez des modifications non enregistrées. Quitter quand même ?',
    delete: 'Supprimer',
    pickAWidget: 'Choisir un widget...',
  },
  empty: {
    title: 'Votre accueil est vide',
    description: 'Choisissez jusqu’à deux widgets à afficher ici.',
    cta: 'Configurer les widgets d’accueil',
  },
  runtime: {
    demoBadge: 'Démo',
    loading: 'Chargement…',
    loadFailed: 'Échec du chargement',
    noItems: 'Aucun élément pour le moment',
    empty: {
      mail: 'Boîte de réception vide : aucun e-mail récent',
      tasks: 'Aucune tâche',
      projects: 'Aucun projet pour le moment',
      tickets: 'Aucun ticket ouvert',
      'desk-emails': 'Aucun e-mail du helpdesk',
      'desk-livechat': 'Aucune conversation de chat en direct',
      'desk-ai-active': 'Aucune conversation IA active',
      'desk-ai-resolved': 'Aucune conversation IA résolue',
      reviews: 'Aucun avis pour le moment',
      'crm-tasks': 'Aucun suivi CRM',
      pipeline: 'Aucune affaire active',
      sequences: 'Aucune séquence pour le moment',
      executions: 'Aucune exécution récente',
      workflows: 'Aucun workflow configuré',
      meetings: 'Aucune réunion',
      'meet-history': 'Aucune réunion passée',
      'chat-activity': 'Aucune activité récente',
      'chat-dms': 'Aucun message direct',
      'chat-channels': 'Aucun canal pour le moment',
      calendar: 'Aucun événement',
      calls: 'Aucun appel pour le moment',
      files: 'Aucun fichier pour le moment',
      domains: 'Aucun domaine',
    },
    emptyDescription: {
      mail: 'Les nouveaux e-mails s’afficheront ici à leur arrivée.',
      tasks: 'Les tâches qui vous sont assignées s’afficheront ici.',
      projects: 'Créez votre premier projet pour commencer à suivre le travail.',
      tickets: 'Les nouveaux tickets du helpdesk apparaîtront ici.',
      'desk-emails': 'Les e-mails de support entrants arriveront ici.',
      'desk-livechat': 'Les conversations de chat en direct actives s’affichent ici.',
      'desk-ai-active': 'Les conversations gérées par votre agent IA s’affichent ici.',
      'desk-ai-resolved': 'Les conversations IA résolues apparaîtront ici.',
      reviews: 'Les avis clients de l’ensemble de WeldSuite s’affichent ici.',
      'crm-tasks': 'Vos suivis CRM apparaîtront ici.',
      pipeline: 'Ajoutez une affaire pour commencer à suivre votre pipeline.',
      sequences: 'Créez une séquence pour commencer à y inscrire des contacts.',
      executions: 'Les exécutions récentes de workflows s’afficheront ici.',
      workflows: 'Configurez un workflow pour automatiser des tâches.',
      meetings: 'Les prochaines réunions s’afficheront ici.',
      'meet-history': 'Les réunions passées apparaîtront ici.',
      'chat-activity': 'Les mentions, réponses et messages directs s’affichent ici.',
      'chat-dms': 'Vos messages directs s’afficheront ici.',
      'chat-channels': 'Les canaux que vous rejoignez apparaîtront ici.',
      calendar: 'Les événements des agendas connectés s’affichent ici.',
      calls: 'Les appels entrants et sortants récents s’affichent ici.',
      files: 'Les fichiers que vous importez ou recevez s’affichent ici.',
      domains: 'Les domaines que vous enregistrez s’affichent ici.',
    },
  },
  groups: {
    analytics: 'Analytique',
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
      title: 'Activité dans WeldSuite',
      description: 'Graphique multi-séries des commandes, du chiffre d’affaires, des tickets, des prospects et plus encore.',
    },
    'weldmail-inbox': {
      title: 'Boîte de réception WeldMail',
      description: 'Liste filtrée des e-mails récents avec libellés et aperçu.',
    },
    'weldflow-my-tasks': {
      title: 'Mes tâches',
      description: 'Vos tâches WeldFlow assignées, filtrées par statut et priorité.',
    },
    'weldflow-projects': {
      title: 'Projets',
      description: 'Projets WeldFlow actifs avec statut, avancement et échéance.',
    },
    'weldflow-workload': {
      title: 'Charge de travail',
      description: 'Disponibilité et taux d’utilisation de l’équipe sur une période glissante.',
    },
    'welddesk-tickets': {
      title: 'Tickets ouverts',
      description: 'Tickets WeldDesk filtrés par service, priorité et personne assignée.',
    },
    'welddesk-emails': {
      title: 'E-mails WeldDesk',
      description: 'E-mails récents reçus dans les boîtes WeldDesk.',
    },
    'welddesk-live-chat': {
      title: 'Boîte de réception',
      description: 'Conversations ouvertes des visiteurs depuis le widget de chat.',
    },
    'welddesk-slack': {
      title: 'Support Slack',
      description: 'Derniers messages du canal de support Slack.',
    },
    'welddesk-discord': {
      title: 'Support Discord',
      description: 'Derniers messages du canal de support Discord.',
    },
    'welddesk-ai-active': {
      title: 'Agent IA : actif',
      description: 'Conversations actuellement gérées par vos agents IA.',
    },
    'welddesk-ai-resolved': {
      title: 'Agent IA : résolu',
      description: 'Conversations récemment résolues avec CSAT.',
    },
    'welddesk-reviews': {
      title: 'Avis clients',
      description: 'Avis récents provenant de l’application, de l’e-mail et du widget.',
    },
    'weldcrm-my-tasks': {
      title: 'Tâches WeldCRM',
      description: 'Vos suivis CRM avec priorité et échéance.',
    },
    'weldcrm-pipeline': {
      title: 'Pipeline des ventes',
      description: 'Affaires actives regroupées par étape avec totaux.',
    },
    'weldcrm-sequences': {
      title: 'Séquences',
      description: 'Séquences sortantes avec inscriptions et état d’exécution.',
    },
    'weldconnect-executions': {
      title: 'Exécutions de workflows',
      description: 'Exécutions récentes de vos workflows WeldConnect.',
    },
    'weldconnect-workflows': {
      title: 'Workflows',
      description: 'Workflows configurés avec déclencheur et nombre d’exécutions.',
    },
    'weldmeet-upcoming': {
      title: 'Prochaines réunions',
      description: 'Vos réunions WeldMeet planifiées.',
    },
    'weldmeet-history': {
      title: 'Réunions passées',
      description: 'Réunions récentes avec participants et durée.',
    },
    'weldchat-activity': {
      title: 'Activité du chat d’équipe',
      description: 'Mentions, messages directs et messages de canaux récents.',
    },
    'weldchat-dms': {
      title: 'Messages directs',
      description: 'Derniers messages directs WeldChat.',
    },
    'weldchat-channels': {
      title: 'Canaux',
      description: 'Canaux WeldChat avec dernier message et nombre de messages non lus.',
    },
    'weldcalendar-week': {
      title: 'Agenda : semaine',
      description: 'Aperçu de l’agenda sur sept jours.',
    },
    'weldcalendar-schedule': {
      title: 'Agenda : planning',
      description: 'Liste d’agenda sur une période glissante.',
    },
    'weldcalendar-4day': {
      title: 'Agenda : 4 jours',
      description: 'Grille des événements sur quatre jours.',
    },
    'weldcalendar-day': {
      title: 'Agenda : jour',
      description: 'Planning détaillé d’une seule journée.',
    },
    'weldcall-history': {
      title: 'Historique des appels',
      description: 'Appels entrants et sortants avec enregistrements.',
    },
    'welddrive-recent': {
      title: 'Fichiers récents',
      description: 'Fichiers récemment modifiés dans WeldDrive.',
    },
    'weldhost-domains': {
      title: 'Domaines',
      description: 'Statut des domaines, dates d’expiration et registraire.',
    },
    'weldmerge-inbox': {
      title: 'Boîte de réception WeldMerge',
      description: 'Les pull requests et tickets qui requièrent votre attention.',
    },
  },
  fields: {
    maxRows: 'Nombre max. de lignes',
    window: 'Période',
    days7: '7 derniers jours',
    days14: '14 derniers jours',
    days30: '30 derniers jours',
    days90: '90 derniers jours',
    series: 'Séries',
    chartType: 'Type de graphique',
    bar: 'Barres',
    line: 'Courbe',
    stacked: 'Empilé',
    status: 'Statut',
    priority: 'Priorité',
    assigneeMe: 'Uniquement les miens',
    owner: 'Propriétaire',
    pipeline: 'Pipeline',
    department: 'Service',
    accounts: 'Comptes',
    folder: 'Dossier',
    folderInbox: 'Boîte de réception',
    folderSent: 'Envoyés',
    folderDrafts: 'Brouillons',
    folderArchive: 'Archives',
    folderAll: 'Tous',
    labelsInclude: 'Inclure les libellés',
    labelsExclude: 'Exclure les libellés',
    unreadOnly: 'Non lus uniquement',
    importantOnly: 'Importants uniquement',
    starredOnly: 'Favoris uniquement',
    hasAttachment: 'Avec pièce jointe',
    fromContains: 'L’expéditeur contient',
    subjectContains: 'L’objet contient',
    sort: 'Tri',
    sortNewest: 'Plus récents d’abord',
    sortOldest: 'Plus anciens d’abord',
    sortUnreadFirst: 'Non lus d’abord',
    showPreview: 'Afficher l’aperçu',
    showAvatar: 'Afficher l’avatar',
    metricOrders: 'Commandes',
    metricRevenue: 'Chiffre d’affaires',
    metricTickets: 'Tickets',
    metricLeads: 'Prospects',
    metricMail: 'Mail',
    metricMeetings: 'Réunions',
    metricCalls: 'Appels',
  },
  sidebar: {
    general: 'Général',
    home: 'Accueil',
    newChat: 'Nouveau chat',
    pinned: 'Épinglés',
    recent: 'Récents',
    pin: 'Épingler',
    unpin: 'Désépingler',
    rename: 'Renommer',
    delete: 'Supprimer',
    renameChatTitle: 'Renommer le chat',
    deleteChatTitle: 'Supprimer le chat ?',
    deleteChatDescription: '"{name}" et ses messages seront définitivement supprimés.',
  },
  page: {
    greetingMorning: 'Bonjour',
    greetingAfternoon: 'Bon après-midi',
    greetingEvening: 'Bonsoir',
    fallbackName: 'l’équipe',
    breadcrumbHome: 'Accueil',
    breadcrumbNewChat: 'Nouveau chat',
    customizeWidgets: 'Personnaliser les widgets',
    openApp: 'Ouvrir {app}',
  },
  time: {
    now: 'maintenant',
    justNow: 'à l’instant',
    minutesShort: '{count}m',
    hoursShort: '{count}h',
    daysShort: '{count}d',
    minutesAgo: 'il y a {count} min',
    hoursAgo: 'il y a {count} h',
    daysAgo: 'il y a {count} j',
    yesterdayShort: 'Hier',
    today: 'Aujourd’hui',
    todayAt: 'Aujourd’hui, {time}',
    tomorrowAt: 'Demain {time}',
    anonymousVisitor: 'Visiteur anonyme',
    noSubject: '(sans objet)',
  },
  cards: {
    headers: {
      task: 'Tâche',
      project: 'Projet',
      status: 'Statut',
      priority: 'Priorité',
      progress: 'Avancement',
      dueDate: 'Échéance',
      due: 'Échéance',
      members: 'Membres',
      availability: 'Disponibilité',
      utilizationLast14Days: 'Utilisation · 14 derniers jours',
      from: 'De',
      to: 'À',
      when: 'Quand',
      visitor: 'Visiteur',
      channel: 'Canal',
      conversation: 'Conversation',
      state: 'État',
      turns: 'Échanges',
      started: 'Démarrée',
      resolution: 'Résolution',
      time: 'Heure',
      customer: 'Client',
      rating: 'Évaluation',
      source: 'Source',
      company: 'Entreprise',
      sequence: 'Séquence',
      enrolled: 'Inscrits',
      lastRun: 'Dernière exécution',
      workflow: 'Workflow',
      steps: 'Étapes',
      duration: 'Durée',
      trigger: 'Déclencheur',
      runs: 'Exécutions',
      title: 'Titre',
      attendeesShort: 'Part.',
      meeting: 'Réunion',
      date: 'Date',
      participants: 'Participants',
      activity: 'Activité',
      person: 'Personne',
      domain: 'Domaine',
      expires: 'Expire',
      registrar: 'Registraire',
      name: 'Nom',
      size: 'Taille',
      modifiedBy: 'Modifié par',
      direction: 'Direction',
      recording: 'Enregistrement',
      event: 'Événement',
    },
    analytics: {
      title: 'Graphique à barres - Interactif',
      description: 'Nombre total de visiteurs sur les 3 derniers mois',
      pageViews: 'Pages vues',
      desktop: 'Ordinateur',
      mobile: 'Mobile',
    },
    flowStatus: {
      todo: 'À faire',
      in_progress: 'En cours',
      review: 'En revue',
      done: 'Terminée',
    },
    flowPriority: {
      high: 'Haute',
      medium: 'Moyenne',
      low: 'Basse',
    },
    projectStatus: {
      'on-track': 'Dans les temps',
      'at-risk': 'À risque',
      'off-track': 'En retard',
      'on-hold': 'En pause',
      completed: 'Terminé',
    },
    projectPriority: {
      critical: 'Critique',
      high: 'Haute',
      medium: 'Moyenne',
      low: 'Basse',
    },
    workload: {
      tasks: {
        one: '{count} tâche',
        other: '{count} tâches',
      },
      roles: {
        seniorFrontendEngineer: 'Ingénieur frontend senior',
        backendEngineer: 'Ingénieur backend',
        customerSuccessLead: 'Responsable de la réussite client',
        salesManager: 'Responsable commercial',
        designer: 'Designer',
        devopsEngineer: 'Ingénieur DevOps',
        productManager: 'Chef de produit',
      },
    },
    aiAgentState: {
      resolving: 'Résolution',
      'handing-off': 'Transfert',
      'collecting-info': 'Collecte d’infos',
      'searching-kb': 'Recherche dans la base de connaissances',
      'awaiting-customer': 'En attente de réponse',
    },
    aiResolution: {
      'kb-article': 'Article de la base de connaissances',
      'self-serve': 'Libre-service',
      workflow: 'Workflow',
      escalated: 'Escaladée',
      macro: 'Macro',
    },
    crmStatus: {
      backlog: 'Backlog',
      todo: 'À faire',
      in_progress: 'En cours',
      review: 'En revue',
      testing: 'En test',
      done: 'Terminée',
      cancelled: 'Annulée',
    },
    crmPriority: {
      low: 'Basse',
      medium: 'Moyenne',
      high: 'Haute',
    },
    pipelineStage: {
      lead: 'Prospect',
      qualified: 'Qualifié',
      proposal: 'Proposition',
      negotiation: 'Négociation',
    },
    sequenceStatus: {
      active: 'Active',
      paused: 'En pause',
      draft: 'Brouillon',
    },
    sequenceActive: '({count} actives)',
    execStatus: {
      queued: 'En file d’attente',
      running: 'En cours d’exécution',
      completed: 'Terminée',
      failed: 'Échouée',
      cancelled: 'Annulée',
      timeout: 'Délai dépassé',
    },
    workflowStatus: {
      active: 'Actif',
      paused: 'En pause',
      draft: 'Brouillon',
    },
    trigger: {
      webhook: 'Webhook',
      schedule: 'Planification',
      manual: 'Manuel',
    },
    meetStatus: {
      upcoming: 'À venir',
      scheduled: 'Planifiée',
      in_progress: 'En cours',
      completed: 'Terminée',
      cancelled: 'Annulée',
      recorded: 'Enregistrée',
    },
    meetRecorded: 'Enr.',
    chatInChannel: 'dans #{channel}',
    domainStatus: {
      active: 'Actif',
      pending: 'En attente',
      expiring: 'Expire bientôt',
    },
    callStatus: {
      completed: 'Terminé',
      failed: 'Échoué',
      busy: 'Occupé',
      no_answer: 'Sans réponse',
      canceled: 'Annulé',
      answered: 'Connecté',
      ringing: 'Sonnerie',
    },
    callDirection: {
      inbound: 'Entrant',
      outbound: 'Sortant',
    },
    callRecorded: 'Enregistré',
    callNotRecorded: 'Non',
    calendar: {
      days: {
        today: 'Aujourd’hui, 20 mai',
        tomorrow: 'Demain, 21 mai',
        friday: 'Vendredi 22 mai',
        saturday: 'Samedi 23 mai',
      },
      weekdays: {
        mon: 'Lun',
        tue: 'Mar',
        wed: 'Mer',
        thu: 'Jeu',
        fri: 'Ven',
        sat: 'Sam',
        sun: 'Dim',
      },
      eventsShort: {
        one: '{count} évt',
        other: '{count} évt',
      },
      events: {
        one: '{count} événement',
        other: '{count} événements',
      },
      attendees: {
        one: '{count} participant',
        other: '{count} participants',
      },
      durations: {
        min15: '15m',
        min30: '30m',
        hour1: '1h',
        hour1min30: '1h 30m',
        allDay: 'Toute la journée',
      },
      titles: {
        engineeringStandup: 'Point d’équipe technique',
        weeklyLeadershipSync: 'Point hebdomadaire de la direction',
        demoAcme: 'Démo : Acme Logistics',
        oneOnOneLien: 'Entretien individuel avec Lien',
        roadmapPlanningQ3: 'Planification de la feuille de route T3',
        coffeeWithSara: 'Café avec Sara',
        productReview: 'Revue produit',
        salesCallBlueTrack: 'Appel commercial : BlueTrack',
        designReview: 'Revue de design',
        customerInterviewVinta: 'Entretien client : Vinta',
        offsiteStrategyDay: 'Séminaire : journée stratégie',
      },
    },
    demo: {
      mail: [
        {
          subject: 'Re : revue de la facturation du T2',
          preview: 'Très bien : une petite retouche sur les lignes de TVA et nous pouvons l’envoyer.',
        },
        {
          subject: 'Mise à jour de l’expédition : commande n° 38421',
          preview: 'Le suivi a été mis à jour. La livraison est prévue jeudi.',
        },
        {
          subject: 'Approbation nécessaire pour le devis fournisseur',
          preview: 'Bonjour, pouvez-vous valider le devis avant midi aujourd’hui ?',
        },
        {
          subject: 'Virement de 4 820 € envoyé sur votre compte bancaire',
          preview: 'Un virement de 4 820,00 € a été lancé vers BE68***1234.',
        },
        {
          subject: 'Document de feuille de route v3',
          preview: 'Document mis à jour avec les retours du point d’hier.',
        },
      ],
      tasks: [
        {
          title: 'Brancher le middleware d’authentification app-api',
          project: 'Backend',
        },
        {
          title: 'Migrer la route /quotes vers app-api',
          project: 'WeldCRM',
        },
        {
          title: 'Concevoir le parcours d’onboarding du T3',
          project: 'Croissance',
        },
        {
          title: 'Relire le texte de la page de tarifs',
          project: 'Marketing',
        },
        {
          title: 'Analyser les nouvelles tentatives du webhook Stripe',
          project: 'Facturation',
        },
        {
          title: 'Peaufiner le mode sombre des cartes d’application',
          project: 'Plateforme',
        },
        {
          title: 'Livrer le nouveau tableau de bord d’accueil',
          project: 'Plateforme',
        },
      ],
      projects: [
        {
          name: 'Refonte de la plateforme',
          due: '31 mai',
        },
        {
          name: 'WeldCRM v2',
          due: '14 juin',
        },
        {
          name: 'Parcours d’onboarding T3',
          due: '1er juil.',
        },
        {
          name: 'Migration Stripe',
          due: '28 mai',
        },
        {
          name: 'Application mobile : Expo 54',
          due: '15 août',
        },
        {
          name: 'Refonte du site marketing',
          due: '20 juin',
        },
        {
          name: 'Consolidation des API',
          due: '11 juil.',
        },
      ],
      tickets: [
        {
          subject: 'Ligne de TVA manquante sur la facture',
          preview: 'J’ai remarqué que la dernière facture ne contient pas le détail de la TVA…',
        },
        {
          subject: 'Impossible d’accéder au portail',
          preview: 'La connexion me renvoie sans cesse à l’écran SSO : pouvez-vous…',
        },
        {
          subject: 'Question de remboursement sur la commande 2241',
          preview: 'Bonjour ! La commande est arrivée endommagée. Quelle est la procédure pour obtenir un remboursement ?',
        },
        {
          subject: 'Comment exporter les contacts ?',
          preview: 'Petite question : existe-t-il un moyen d’exporter les contacts en CSV en masse ?',
        },
      ],
      deskEmails: [
        {
          subject: 'Re : ligne de TVA manquante sur la facture',
          preview: 'Merci, j’ajoute le détail de la TVA et je renvoie la facture corrigée.',
          when: '09:42',
        },
        {
          subject: 'Expédition retardée : commande n° 38421',
          preview: 'Le blocage en douane a été levé ce matin. Nouvelle livraison prévue jeudi 24.',
          when: '08:55',
        },
        {
          subject: 'Impossible d’accéder au portail',
          preview: 'La connexion me renvoie sans cesse à l’écran SSO : pouvez-vous faire quelque chose ?',
          when: '08:30',
        },
        {
          subject: 'Question de remboursement sur la commande 2241',
          preview: 'Bonjour ! La commande est arrivée endommagée. Quelle est la procédure pour obtenir un remboursement ?',
          when: 'Hier',
        },
        {
          subject: 'Échec des nouvelles tentatives du webhook',
          preview: 'Nous constatons des erreurs 502 sur le point de terminaison /events depuis une heure.',
          when: 'Hier',
        },
        {
          subject: 'Comment exporter les contacts ?',
          preview: 'Petite question : existe-t-il un moyen d’exporter les contacts en CSV en masse ?',
          when: 'Lun',
        },
      ],
      deskChats: [
        {
          visitor: 'Visiteur anonyme',
          preview: 'Bonjour, le forfait Pro inclut-il le module WMS ?',
          when: 'maintenant',
        },
        {
          visitor: 'Lien De Smet',
          preview: 'Bloqué au paiement : Stripe indique que le 3-D Secure a échoué.',
          when: '2m',
        },
        {
          visitor: 'Tom Hendrickx',
          preview: 'Comment renouveler la clé d’API ?',
          when: '8m',
        },
        {
          visitor: 'Visiteur anonyme',
          preview: 'WeldFlow peut-il se synchroniser avec Jira ?',
          when: '24m',
        },
        {
          visitor: 'Jeroen V.',
          preview: 'Je souhaite être rappelé cet après-midi.',
          when: '1h',
        },
        {
          visitor: 'Camille R.',
          preview: 'Où puis-je trouver le journal des modifications ?',
          when: '3h',
        },
      ],
      deskSlack: [
        {
          message: 'Voyez-vous aussi les mêmes erreurs 502 sur /events ?',
          when: '4m',
        },
        {
          message: 'Devis joint, merci de le valider d’ici la fin de la journée.',
          when: '17m',
        },
        {
          message: 'Remboursement effectué pour la commande 2241 : dossier clos.',
          when: '52m',
        },
        {
          message: 'Transfert de domaine confirmé : le DNS est en cours de propagation.',
          when: '2h',
        },
        {
          message: 'Facture corrigée reçue, merci !',
          when: 'Hier',
        },
      ],
      deskDiscord: [
        {
          message: 'Erreurs CORS sur le widget : quelqu’un d’autre ?',
          when: '6m',
        },
        {
          message: 'J’adorerais pouvoir modifier les tickets en masse !',
          when: '21m',
        },
        {
          message: 'Clé de signature du webhook renouvelée avec succès.',
          when: '1h',
        },
        {
          message: 'Où trouver les en-têtes de limite de débit de l’API ?',
          when: '3h',
        },
        {
          message: 'Le déploiement semble propre de notre côté.',
          when: 'Hier',
        },
      ],
      deskAiActive: [
        {
          customer: 'Sara Mertens',
          intent: 'Remboursement de la commande n° 2241 : expédition endommagée',
          started: '2m',
        },
        {
          customer: 'Visiteur anonyme',
          intent: 'Question tarifaire sur le forfait Pro + WMS',
          started: '4m',
        },
        {
          customer: 'Pieter Janssens',
          intent: 'Boucle de redirection SSO à la connexion au portail',
          started: '11m',
        },
        {
          customer: 'Tom Hendrickx',
          intent: 'Comment renouveler la clé d’API',
          started: '18m',
        },
        {
          customer: 'Maxime Leroy',
          intent: 'Suivre la livraison prévue de l’expédition de remplacement',
          started: '42m',
        },
        {
          customer: 'Camille R.',
          intent: 'Exporter les contacts en CSV en masse',
          started: '1h',
        },
      ],
      deskAiResolved: [
        {
          customer: 'Lien De Smet',
          intent: 'Comment inviter un membre de l’équipe',
          when: '4m',
        },
        {
          customer: 'Visiteur anonyme',
          intent: 'Tarifs du forfait Pro',
          when: '12m',
        },
        {
          customer: 'Tom Hendrickx',
          intent: 'Réinitialiser la 2FA sans code de secours',
          when: '38m',
        },
        {
          customer: 'Pieter Janssens',
          intent: 'Bug : PDF de facture vide pour les clients de l’UE',
          when: '1h',
        },
        {
          customer: 'Camille R.',
          intent: 'Où se trouve le bouton d’exportation ?',
          when: '2h',
        },
        {
          customer: 'Jeroen V.',
          intent: 'Annuler le renouvellement automatique du domaine',
          when: 'Hier',
        },
      ],
      deskReviews: [
        {
          customer: 'Sara Mertens',
          source: 'Dans l’application',
          comment: 'Support ultra-rapide : problème résolu en moins de 10 minutes !',
          when: '12m',
        },
        {
          customer: 'Pieter Janssens',
          source: 'E-mail',
          comment: 'Utile, mais il a fallu quelques échanges pour résoudre le problème.',
          when: '1h',
        },
        {
          customer: 'Maxime Leroy',
          source: 'Widget',
          comment: 'Le processus de remboursement est plus lent que ce à quoi je m’attendais pour les réclamations de dommages.',
          when: '3h',
        },
        {
          customer: 'Camille R.',
          source: 'Dans l’application',
          comment: 'La base de connaissances m’a sauvé : réponse immédiate à ma question.',
          when: 'Hier',
        },
        {
          customer: 'Jeroen V.',
          source: 'E-mail',
          comment: 'Toujours réactifs, toujours aimables. 10/10.',
          when: 'Hier',
        },
        {
          customer: 'Tom Hendrickx',
          source: 'Widget',
          comment: 'J’ai eu ma réponse, mais l’agent du chat semblait suivre un script.',
          when: 'Lun',
        },
      ],
      crmTasks: [
        {
          title: 'Relancer Acme au sujet du devis',
          due: '21 mai',
        },
        {
          title: 'Préparer la démo pour Vinta',
          due: '22 mai',
        },
        {
          title: 'Envoyer la revue de facturation du T2',
          due: '19 mai',
        },
        {
          title: 'Planifier l’appel d’onboarding',
          due: '24 mai',
        },
        {
          title: 'Mettre à jour le détail des tarifs',
          due: 'Aujourd’hui',
        },
        {
          title: 'Contrat de renouvellement : Telia',
          due: '28 mai',
        },
        {
          title: 'Appel de qualification de prospect',
          due: '25 mai',
        },
      ],
      pipeline: [
        {
          title: 'Extension BlueTrack',
        },
        {
          title: 'Option Lumière',
        },
        {
          title: 'Migration Newshop',
        },
        {
          title: 'Affaire SaaS Vinta',
        },
        {
          title: 'Licence de plateforme Acme',
        },
        {
          title: 'Déploiement Telia',
        },
        {
          title: 'Déploiement pays nordiques',
        },
        {
          title: 'Forfait multi-sièges',
        },
        {
          title: 'Renouvellement annuel',
        },
        {
          title: 'Extension Premium',
        },
      ],
      sequences: [
        {
          name: 'Prospection sortante T3 : secteur tech',
          description: 'E-mail à froid aux CTO de SaaS de taille intermédiaire',
          lastRun: 'Aujourd’hui',
        },
        {
          name: 'Nurturing des prospects froids',
          description: 'E-mail hebdomadaire de valeur + étude de cas',
          lastRun: 'Hier',
        },
        {
          name: 'Onboarding de l’essai',
          description: 'E-mails de prise en main aux jours 0/2/7',
          lastRun: '15 mai',
        },
        {
          name: 'Rappel de renouvellement',
          description: 'Contact 30/14/3 jours avant le renouvellement',
          lastRun: 'Aujourd’hui',
        },
        {
          name: 'Incitation à la mise à niveau : Pro',
          description: 'Se déclenche lorsque l’utilisation dépasse 80 %',
          lastRun: '—',
        },
        {
          name: 'Réengagement UE',
          description: 'Clients inactifs depuis 90 jours',
          lastRun: 'il y a 2 h',
        },
        {
          name: 'Série de bienvenue',
          description: '14 premiers jours après l’inscription',
          lastRun: '19 mai',
        },
      ],
      executions: [
        {
          workflowName: 'Synchroniser Stripe → factures',
          startedAgo: 'il y a 2 min',
        },
        {
          workflowName: 'Nouveau ticket → alerte Slack',
          startedAgo: 'il y a 12 min',
        },
        {
          workflowName: 'E-mail récapitulatif quotidien des factures fournisseurs',
          startedAgo: 'il y a 38 min',
        },
        {
          workflowName: 'Prospect → mise à jour/création de contact CRM',
          startedAgo: 'il y a 1 h',
        },
        {
          workflowName: 'Rappel de renouvellement de domaine',
          startedAgo: 'il y a 2 h',
        },
        {
          workflowName: 'Confirmation de commande → e-mail',
          startedAgo: 'il y a 3 h',
        },
        {
          workflowName: 'Nouvelle tentative de webhook : Stripe',
          startedAgo: 'Hier',
        },
      ],
      workflows: [
        {
          name: 'Synchroniser Stripe → factures',
          description: 'Répliquer les paiements Stripe dans WeldBooks sous forme de factures payées',
        },
        {
          name: 'Prospect → mise à jour/création de contact CRM',
          description: 'Créer ou mettre à jour un contact CRM à partir des nouveaux prospects du site web',
        },
        {
          name: 'E-mail récapitulatif quotidien des factures fournisseurs',
          description: 'Envoyer chaque matin un récapitulatif des factures fournisseurs ouvertes et de leurs échéances',
        },
        {
          name: 'Nouveau ticket → alerte Slack',
          description: 'Avertir #support lorsqu’un nouveau ticket de haute priorité arrive',
        },
        {
          name: 'Confirmation de commande → e-mail',
          description: 'Envoyer un e-mail de confirmation personnalisé pour chaque nouvelle commande de la boutique en ligne',
        },
        {
          name: 'Rappel de renouvellement de domaine',
          description: 'Envoyer un e-mail aux clients 30 jours avant l’expiration de leur domaine',
        },
        {
          name: 'Séquence d’e-mails de bienvenue',
          description: 'Séquence d’onboarding en trois étapes pour les nouveaux inscrits',
        },
      ],
      meetings: [
        {
          time: '10:00',
          title: 'Point hebdomadaire de la direction',
        },
        {
          time: '11:30',
          title: 'Démo : Acme Logistics',
        },
        {
          time: '14:00',
          title: 'Entretien individuel avec Lien',
        },
        {
          time: '16:00',
          title: 'Planification de la feuille de route T3',
        },
        {
          time: 'Hier 16:00',
          title: 'Entretien client : BlueTrack',
        },
      ],
      meetingHistory: [
        {
          title: 'Point hebdomadaire de la direction',
          date: 'Aujourd’hui, 10:00',
        },
        {
          title: 'Démo : Acme Logistics',
          date: 'Aujourd’hui, 11:30',
        },
        {
          title: 'Appel commercial : BlueTrack',
          date: 'Hier, 16:00',
        },
        {
          title: 'Entretien client : Vinta',
          date: 'Hier, 14:30',
        },
        {
          title: 'Entretien individuel avec Lien',
          date: '18 mai',
        },
        {
          title: 'Planification de la feuille de route T3',
          date: '17 mai',
        },
        {
          title: 'Point rapide : Camille',
          date: '16 mai',
        },
      ],
      channels: [
        {
          message: '@gert peux-tu relire la page de tarifs ce soir ?',
          when: '12m',
        },
        {
          message: 'Oui : Vermeulen a reçu la facture corrigée ce matin.',
          when: '38m',
        },
        {
          message: '@gert le devis fournisseur doit être validé par toi d’ici la fin de la journée.',
          when: '2h',
        },
        {
          message: 'Fichier Figma mis à jour avec les retours d’hier.',
          when: '4h',
        },
        {
          message: 'Déploiement en production à 22:00 CET : pour info.',
          when: 'Hier',
        },
        {
          message: 'Pause café à 15:00 aujourd’hui !',
          when: 'Lun',
        },
        {
          message: 'Quelqu’un d’autre a des problèmes avec le VPN ?',
          when: 'Dim',
        },
      ],
      domains: [
        {
          expires: '1er juin',
        },
        {
          expires: '17 juin',
        },
        {
          expires: '23 juil.',
        },
        {
          expires: '16 nov.',
        },
        {
          expires: '—',
        },
      ],
      files: [
        {
          name: 'Budget T2 : version finale',
          when: 'il y a 12 min',
        },
        {
          name: 'Charte graphique v3',
          when: 'il y a 1 h',
        },
        {
          name: 'Présentation d’onboarding',
          when: 'Hier',
        },
        {
          name: 'Contrat fournisseur : Acme',
          when: '2d',
        },
        {
          name: 'Jeu de logos',
          when: '3d',
        },
      ],
    },
    chatDemo: {
      activity: {
        reviewPricing: {
          title: '@gert peux-tu relire la page de tarifs ce soir ?',
          body: 'Dernière relecture avant la mise en ligne : 5 minutes de travail, j’aimerais beaucoup avoir votre avis.',
        },
        correctedInvoice: {
          title: 'A répondu à votre message',
          body: 'Oui : Vermeulen a reçu la facture corrigée ce matin.',
        },
        vpnDm: {
          title: 'Tom vous a envoyé un message direct',
          body: 'Petite question : auriez-vous 5 minutes pour parler de la configuration du VPN ?',
        },
        supplierQuote: {
          title: '@gert le devis fournisseur nécessite votre validation',
          body: 'Devis Acme joint : merci de l’approuver d’ici la fin de la journée.',
        },
        onboardingThread: {
          title: 'A répondu dans le fil "Onboarding T3"',
          body: 'Fichier Figma mis à jour avec les retours d’hier.',
        },
        deploymentNotes: {
          title: '@gert vous a mentionné dans les notes de déploiement',
          body: 'Déploiement en production à 22:00 CET : pour info.',
        },
        syncDm: {
          title: 'Maxime vous a envoyé un message direct',
          body: 'Super : dites-moi quand vous aurez le temps de faire un point.',
        },
      },
      dms: {
        deployDone: 'Super : dis-moi quand le déploiement est terminé.',
        vpnConfig: 'Tu as 5 minutes pour parler de la configuration du VPN ?',
        correctedInvoice: 'Oui : Vermeulen a reçu la facture corrigée.',
        wednesday: 'Très bien : mercredi me convient.',
        acmeQuote: 'Devis Acme joint, merci de le relire.',
        figmaPass: 'Fichier Figma mis à jour avec la dernière passe.',
        deployNotes: 'Déploiement en production à 22:00 CET : pour info.',
      },
    },
  },
};
