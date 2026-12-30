export const shopify = {
    title: 'Shopify-integratie',
    description: 'Verbind en synchroniseer je Shopify-winkels',

    dashboard: {
      title: 'Dashboard',
      shopifyDashboard: 'Shopify-dashboard',
      overview: 'Winkeloverzicht',
      connections: 'Verbindingen',
      totalConnections: 'Totaal verbindingen',
      activeStores: 'Actieve winkels',
      syncedProducts: 'Gesynchroniseerde producten',
      syncedCollections: 'Gesynchroniseerde collecties',
      syncedOrders: 'Gesynchroniseerde bestellingen',
      syncedCustomers: 'Gesynchroniseerde klanten',
      lastSync: 'Laatste synchronisatie',
      connectionHealth: 'Verbindingsstatus',
      recentActivity: 'Recente activiteit',
      storePerformance: 'Winkelprestaties',
      noConnections: 'Geen Shopify verbindingen',
      addConnection: 'Voeg je eerste Shopify-winkel toe om te beginnen',
      welcomeTitle: 'Verbind je Shopify-winkel',
      welcomeDescription: 'Synchroniseer producten, collecties, bestellingen en klanten van je Shopify-winkels',
    },

    connections: {
      title: 'Verbindingen',
      connection: 'Verbinding',
      newConnection: 'Nieuwe verbinding',
      editConnection: 'Verbinding bewerken',
      deleteConnection: 'Verbinding verwijderen',
      testConnection: 'Verbinding testen',
      connectionDetails: 'Verbindingsdetails',
      storeDetails: 'Winkeldetails',
      syncSettings: 'Synchronisatie-instellingen',
      oauthSettings: 'OAuth-instellingen',

      // Form fields
      name: 'Verbindingsnaam',
      namePlaceholder: 'Mijn Shopify-winkel',
      shopDomain: 'Winkeldomein',
      shopDomainPlaceholder: 'uwwinkel.myshopify.com',
      accessToken: 'Toegangstoken',
      scope: 'Bereik',

      // Sync options
      syncProducts: 'Synchroniseer producten',
      syncCollections: 'Synchroniseer collecties',
      syncOrders: 'Synchroniseer bestellingen',
      syncCustomers: 'Synchroniseer klanten',
      syncFulfillment: 'Synchroniseer verzending',

      // Status
      status: {
        active: 'Actief',
        inactive: 'Inactief',
        error: 'Fout',
        oauthPending: 'OAuth in behandeling',
      },

      // Actions
      actions: {
        create: 'Verbinding aanmaken',
        update: 'Verbinding bijwerken',
        delete: 'Verbinding verwijderen',
        test: 'Verbinding testen',
        sync: 'Nu synchroniseren',
        viewLogs: 'Logboeken bekijken',
        initiateOAuth: 'Verbinden met Shopify',
        completeOAuth: 'Autorisatie voltooien',
      },

      // Messages
      messages: {
        connectionCreated: 'Verbinding aangemaakt',
        connectionUpdated: 'Verbinding bijgewerkt',
        connectionDeleted: 'Verbinding verwijderd',
        testSuccess: 'Verbindingstest geslaagd',
        testFailed: 'Verbindingstest mislukt',
        syncStarted: 'Synchronisatie gestart',
        syncCompleted: 'Synchronisatie voltooid',
        syncFailed: 'Synchronisatie mislukt',
        oauthInitiated: 'Doorverwijzen naar Shopify voor autorisatie',
        oauthCompleted: 'Autorisatie voltooid',
        oauthFailed: 'Autorisatie mislukt',
      },

      // Validation
      validation: {
        nameRequired: 'Verbindingsnaam is verplicht',
        shopDomainRequired: 'Winkel domein is verplicht',
        shopDomainInvalid: 'Winkel domein moet een geldig myshopify.com domein zijn',
      },
    },

    products: {
      title: 'Producten',
      product: 'Product',
      productsFromConnection: 'Producten van {name}',
      allConnections: 'Alle verbindingen',
      selectConnection: 'Selecteer verbinding',
      productName: 'Productnaam',
      productType: 'Producttype',
      vendor: 'Leverancier',
      sku: 'SKU',
      price: 'Prijs',
      inventory: 'Voorraad',
      status: 'Status',
      lastSynced: 'Laatst gesynchroniseerd',

      statuses: {
        active: 'Actief',
        draft: 'Concept',
        archived: 'Gearchiveerd',
      },

      actions: {
        sync: 'Producten synchroniseren',
        viewDetails: 'Details bekijken',
        syncAll: 'Alle producten synchroniseren',
      },

      messages: {
        syncStarted: 'Productsynchronisatie gestart',
        syncCompleted: '{count} producten gesynchroniseerd',
        syncFailed: 'Producten synchroniseren mislukt',
      },
    },

    collections: {
      title: 'Collecties',
      collection: 'Collectie',
      collectionsFromConnection: 'Collecties van {name}',
      collectionName: 'Collectienaam',
      productsCount: 'Producten',
      type: 'Type',
      lastSynced: 'Laatst gesynchroniseerd',

      types: {
        manual: 'Handmatig',
        smart: 'Slim',
        custom: 'Aangepast',
      },

      actions: {
        sync: 'Collecties synchroniseren',
        viewDetails: 'Details bekijken',
        syncAll: 'Alle collecties synchroniseren',
      },

      messages: {
        syncStarted: 'Collectiesynchronisatie gestart',
        syncCompleted: '{count} collecties gesynchroniseerd',
        syncFailed: 'Collecties synchroniseren mislukt',
      },
    },

    variants: {
      title: 'Varianten',
      variant: 'Variant',
      variantsFromConnection: 'Varianten van {name}',
      variantName: 'Variantnaam',
      product: 'Product',
      sku: 'SKU',
      price: 'Prijs',
      inventory: 'Voorraad',
      option1: 'Optie 1',
      option2: 'Optie 2',
      option3: 'Optie 3',
      lastSynced: 'Laatst gesynchroniseerd',

      actions: {
        sync: 'Varianten synchroniseren',
        viewDetails: 'Details bekijken',
        syncAll: 'Alle varianten synchroniseren',
      },

      messages: {
        syncStarted: 'Variantensynchronisatie gestart',
        syncCompleted: '{count} varianten gesynchroniseerd',
        syncFailed: 'Varianten synchroniseren mislukt',
      },
    },

    orders: {
      title: 'Bestellingen',
      order: 'Bestelling',
      ordersFromConnection: 'Bestellingen van {name}',
      orderNumber: 'Bestelnummer',
      customer: 'Klant',
      total: 'Totaal',
      status: 'Status',
      financialStatus: 'Financiële status',
      fulfillmentStatus: 'Verzendstatus',
      date: 'Datum',
      items: 'Items',
      lastSynced: 'Laatst gesynchroniseerd',

      statuses: {
        open: 'Open',
        archived: 'Gearchiveerd',
        cancelled: 'Geannuleerd',
      },

      financialStatuses: {
        pending: 'In behandeling',
        authorized: 'Geautoriseerd',
        partiallyPaid: 'Gedeeltelijk betaald',
        paid: 'Betaald',
        partiallyRefunded: 'Gedeeltelijk terugbetaald',
        refunded: 'Terugbetaald',
        voided: 'Ongeldig',
      },

      fulfillmentStatuses: {
        fulfilled: 'Verzonden',
        partial: 'Gedeeltelijk',
        unfulfilled: 'Niet verzonden',
        restocked: 'Opnieuw op voorraad',
      },

      actions: {
        sync: 'Bestellingen synchroniseren',
        viewDetails: 'Details bekijken',
        syncAll: 'Alle bestellingen synchroniseren',
      },

      messages: {
        syncStarted: 'Bestellingensynchronisatie gestart',
        syncCompleted: '{count} bestellingen gesynchroniseerd',
        syncFailed: 'Bestellingen synchroniseren mislukt',
      },
    },

    customers: {
      title: 'Klanten',
      customer: 'Klant',
      customersFromConnection: 'Klanten van {name}',
      customerName: 'Klantnaam',
      email: 'E-mail',
      phone: 'Telefoon',
      ordersCount: 'Bestellingen',
      totalSpent: 'Totaal uitgegeven',
      lastOrder: 'Laatste bestelling',
      state: 'Status',
      lastSynced: 'Laatst gesynchroniseerd',

      states: {
        disabled: 'Uitgeschakeld',
        invited: 'Uitgenodigd',
        enabled: 'Ingeschakeld',
        declined: 'Afgewezen',
      },

      actions: {
        sync: 'Klanten synchroniseren',
        viewDetails: 'Details bekijken',
        syncAll: 'Alle klanten synchroniseren',
      },

      messages: {
        syncStarted: 'Klantensynchronisatie gestart',
        syncCompleted: '{count} klanten gesynchroniseerd',
        syncFailed: 'Klanten synchroniseren mislukt',
      },
    },

    fulfillments: {
      title: 'Verzendingen',
      fulfillment: 'Verzending',
      fulfillmentsFromConnection: 'Verzendingen van {name}',
      order: 'Bestelling',
      trackingNumber: 'Trackingnummer',
      trackingCompany: 'Trackingbedrijf',
      status: 'Status',
      shipmentDate: 'Verzenddatum',
      lastSynced: 'Laatst gesynchroniseerd',

      statuses: {
        pending: 'In behandeling',
        open: 'Open',
        success: 'Succes',
        cancelled: 'Geannuleerd',
        error: 'Fout',
        failure: 'Mislukt',
      },

      actions: {
        sync: 'Verzendingen synchroniseren',
        viewDetails: 'Details bekijken',
        syncAll: 'Alle verzendingen synchroniseren',
      },

      messages: {
        syncStarted: 'Verzendingensynchronisatie gestart',
        syncCompleted: '{count} verzendingen gesynchroniseerd',
        syncFailed: 'Verzendingen synchroniseren mislukt',
      },
    },

    logs: {
      title: 'Synchronisatielogboeken',
      log: 'Logboek',
      timestamp: 'Tijdstempel',
      action: 'Actie',
      connection: 'Verbinding',
      status: 'Status',
      details: 'Details',
      allConnections: 'Alle verbindingen',
      filterByConnection: 'Filteren op verbinding',

      statuses: {
        success: 'Succes',
        error: 'Fout',
        warning: 'Waarschuwing',
        info: 'Info',
      },

      actions: {
        refresh: 'Logboeken vernieuwen',
        clearLogs: 'Logboeken wissen',
        exportLogs: 'Logboeken exporteren',
      },
    },
  };
