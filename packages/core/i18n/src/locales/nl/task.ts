export const task = {
    title: 'WeldConnect',
    description: 'Beheer workflows en automatisering',

    dashboard: {
      title: 'Dashboard',
      taskDashboard: 'Automatiseringdashboard',
      // Action items
      workflowsToReview: '{count} workflows te beoordelen',
      failedExecutions: '{count} mislukte uitvoeringen',
      pendingTasks: '{count} workflowstappen in behandeling',
      viewExecutionAnalytics: 'Bekijk uitvoeringsanalyses',
      activeWorkflows: 'Actieve workflows',
    },

    // Workflows
    workflows: {
      title: 'Workflows',
      workflow: 'Workflow',
      newWorkflow: 'Nieuwe workflow',
      createWorkflow: 'Workflow aanmaken',
      workflowName: 'Workflownaam',
      description: 'Beschrijving',
      trigger: 'Trigger',
      actions: 'Acties',
      conditions: 'Voorwaarden',
      active: 'Actief',
      inactive: 'Inactief',
      noWorkflows: 'Geen workflows gevonden',
    },

    // Triggers
    triggers: {
      title: 'Triggers',
      trigger: 'Trigger',
      addTrigger: 'Trigger toevoegen',
      eventTrigger: 'Eventtrigger',
      scheduleTrigger: 'Planningstrigger',
      webhookTrigger: 'Webhooktrigger',
      manualTrigger: 'Handmatige trigger',
    },

    // Actions
    actions: {
      title: 'Acties',
      action: 'Actie',
      addAction: 'Actie toevoegen',
      sendEmail: 'E-mail verzenden',
      createRecord: 'Record aanmaken',
      updateRecord: 'Record bijwerken',
      apiRequest: 'API-verzoek',
      notification: 'Melding verzenden',
    },

    // Executions
    executions: {
      title: 'Uitvoeringen',
      execution: 'Uitvoering',
      executionHistory: 'Uitvoeringsgeschiedenis',
      status: 'Status',
      startTime: 'Starttijd',
      endTime: 'Eindtijd',
      duration: 'Duur',
      result: 'Resultaat',
      logs: 'Logs',
      noExecutions: 'Geen uitvoeringen gevonden',
      statuses: {
        running: 'Bezig',
        completed: 'Voltooid',
        failed: 'Mislukt',
        cancelled: 'Geannuleerd',
      },
    },

    // Templates
    templates: {
      title: 'Sjablonen',
      template: 'Sjabloon',
      newTemplate: 'Nieuw sjabloon',
      useTemplate: 'Sjabloon gebruiken',
      noTemplates: 'Geen sjablonen beschikbaar',
    },

    // Settings
    settings: {
      title: 'Instellingen',
      general: 'Algemene instellingen',
      notifications: 'Meldingen',
      errorHandling: 'Foutafhandeling',
      retryPolicy: 'Herhalingsbeleid',
      timeout: 'Time-out',
    },

    // Messages
    messages: {
      workflowCreated: 'Workflow aangemaakt',
      workflowActivated: 'Workflow geactiveerd',
      workflowDeactivated: 'Workflow gedeactiveerd',
      executionStarted: 'Uitvoering gestart',
      executionCancelled: 'Uitvoering geannuleerd',
    },
  };
