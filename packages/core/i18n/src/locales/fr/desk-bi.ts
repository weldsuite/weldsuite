export const deskBi = {
  title: 'Connecteur BI',
  description: 'Lisez les données de votre helpdesk dans Power BI ou Excel via un flux OData en lecture seule.',
  feed: {
    title: 'URL du flux',
    description: 'Collez cette adresse dans Power BI ou Excel. Elle répertorie toutes les tables ci-dessous.',
    label: 'URL du flux OData',
    copy: 'Copier',
    copied: 'Copié',
    copyFailed: 'Échec de la copie. Sélectionnez l’adresse et copiez-la manuellement.',
  },
  key: {
    title: 'Clé d’API',
    description: 'Le flux est lu avec une clé d’API, envoyée comme mot de passe. Créez une clé avec l’autorisation Rapports (connecteur BI) : elle peut lire les données du helpdesk et rien d’autre.',
    action: 'Créer une clé d’API',
  },
  tables: {
    title: 'Tables',
    description: 'Chaque table est en lecture seule. Le texte des messages, les pièces jointes et les enregistrements d’appels ne sont jamais inclus.',
    name: 'Table',
    contains: 'Contient',
    items: {
      Conversations: 'Conversations avec leur état, canal, responsable, priorité, SLA et délais',
      Messages: 'Chaque message, note et événement d’une conversation, sans le texte',
      SlaClocks: 'Les chronomètres de SLA de chaque conversation : objectif, temps écoulé et dépassements',
      Calls: 'Appels téléphoniques avec sens, issue, temps d’attente et durée',
      Teams: 'Équipes et leur configuration',
      TicketTypes: 'Types de ticket et leurs valeurs par défaut',
      Agents: 'Membres de l’espace de travail et leur statut d’activité',
      Problems: 'Problèmes avec cause racine, solution de contournement et résolution',
      CatalogItems: 'Éléments du catalogue de services',
      Articles: 'Articles du centre d’aide avec vues et votes, sans le texte',
    },
  },
  powerBi: {
    title: 'Connecter Power BI',
    steps: [
      'Dans Power BI Desktop, choisissez Obtenir les données, puis Flux OData.',
      'Collez l’URL du flux et choisissez OK.',
      'Choisissez Standard. Saisissez n’importe quel nom d’utilisateur et la clé d’API comme mot de passe.',
      'Sélectionnez les tables dont vous avez besoin et choisissez Charger.',
    ],
  },
  excel: {
    title: 'Connecter Excel',
    steps: [
      'Ouvrez l’onglet Données et choisissez Obtenir des données, À partir d’autres sources, À partir d’un flux OData.',
      'Collez l’URL du flux et choisissez OK.',
      'Choisissez Standard. Saisissez n’importe quel nom d’utilisateur et la clé d’API comme mot de passe.',
      'Sélectionnez les tables dont vous avez besoin et choisissez Charger.',
    ],
  },
  refresh: {
    title: 'Actualisation dans le service Power BI',
    body: 'Après avoir publié un rapport, ouvrez les paramètres du jeu de données dans le service Power BI, modifiez les informations d’identification de la source de données et choisissez Standard avec le même nom d’utilisateur et la même clé d’API. Sans cela, une actualisation planifiée échoue.',
  },
};
