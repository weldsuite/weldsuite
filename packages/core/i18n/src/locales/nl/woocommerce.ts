export const woocommerce = {
    title: 'WooCommerce-integratie',
    description: 'Verbind en synchroniseer je WooCommerce-winkels',

    dashboard: {
      title: 'Dashboard',
      woocommerceDashboard: 'WooCommerce-dashboard',
      overview: 'Winkeloverzicht',
      connections: 'Verbindingen',
      totalConnections: 'Totaal verbindingen',
      activeStores: 'Actieve winkels',
      syncedProducts: 'Gesynchroniseerde producten',
      syncedOrders: 'Gesynchroniseerde bestellingen',
      syncedCustomers: 'Gesynchroniseerde klanten',
      lastSync: 'Laatste synchronisatie',
      connectionHealth: 'Verbindingsstatus',
      recentActivity: 'Recente activiteit',
      storePerformance: 'Winkelprestaties',
      noConnections: 'Geen WooCommerce verbindingen',
      addConnection: 'Voeg je eerste WooCommerce-winkel toe om te beginnen',
      welcomeTitle: 'Verbind je WooCommerce-winkel',
      welcomeDescription: 'Synchroniseer producten, bestellingen en klanten van je WooCommerce-winkels',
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

      // Form fields
      name: 'Verbindingsnaam',
      namePlaceholder: 'Mijn WooCommerce-winkel',
      storeUrl: 'Winkel URL',
      storeUrlPlaceholder: 'https://uwwinkel.nl',
      consumerKey: 'Consumer Key',
      consumerKeyPlaceholder: 'ck_...',
      consumerSecret: 'Consumer Secret',
      consumerSecretPlaceholder: 'cs_...',

      // Sync options
      syncProducts: 'Synchroniseer producten',
      syncOrders: 'Synchroniseer bestellingen',
      syncCustomers: 'Synchroniseer klanten',

      // Status
      status: {
        active: 'Actief',
        inactive: 'Inactief',
        error: 'Fout',
        testing: 'Testen',
      },

      // Actions
      actions: {
        create: 'Verbinding aanmaken',
        update: 'Verbinding bijwerken',
        delete: 'Verbinding verwijderen',
        test: 'Verbinding testen',
        sync: 'Nu synchroniseren',
        viewLogs: 'Logboeken bekijken',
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
      },

      // Validation
      validation: {
        nameRequired: 'Verbindingsnaam is verplicht',
        storeUrlRequired: 'Winkel URL is verplicht',
        storeUrlInvalid: 'Winkel URL moet een geldige URL zijn',
        consumerKeyRequired: 'Consumer key is verplicht',
        consumerSecretRequired: 'Consumer secret is verplicht',
      },
    },

    products: {
      title: 'Producten',
      product: 'Product',
      productsFromConnection: 'Producten van {name}',
      allConnections: 'Alle verbindingen',
      selectConnection: 'Selecteer verbinding',
      productName: 'Productnaam',
      sku: 'SKU',
      price: 'Prijs',
      stock: 'Voorraad',
      stockQuantity: 'Voorraadaantal',
      inStock: 'Op voorraad',
      outOfStock: 'Niet op voorraad',
      category: 'Categorie',
      lastSynced: 'Laatst gesynchroniseerd',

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

    orders: {
      title: 'Bestellingen',
      order: 'Bestelling',
      ordersFromConnection: 'Bestellingen van {name}',
      orderNumber: 'Bestelnummer',
      customer: 'Klant',
      total: 'Totaal',
      status: 'Status',
      date: 'Datum',
      items: 'Items',
      lastSynced: 'Laatst gesynchroniseerd',

      statuses: {
        pending: 'In behandeling',
        processing: 'Verwerken',
        onHold: 'In wacht',
        completed: 'Voltooid',
        cancelled: 'Geannuleerd',
        refunded: 'Terugbetaald',
        failed: 'Mislukt',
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
      lastSynced: 'Laatst gesynchroniseerd',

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
