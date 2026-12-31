/**
 * WeldInsights : le tableau de bord multi-apps (apps/web/platform/app/weldinsights) et le lien
 * qui y mène depuis la page Analytics de chaque app.
 */
import type { weldinsights as en } from '../en/weldinsights';

export const weldinsights: typeof en = {
  title: 'WeldInsights',
  description: 'Les chiffres clés de chaque app que vous utilisez, à côté de la période précédente.',
  noAccess: "Vous n'avez pas accès à WeldInsights.",
  overview: "Vue d'ensemble",
  reports: {
    title: 'Rapports',
    saved: 'Rapports enregistrés',
    titlePlaceholder: "p. ex. Vue d'ensemble de l'activité",
    emptyDescription: 'Créez un rapport avec des graphiques de toutes vos apps, côte à côte.',
    noChartsDescription: "Ajoutez votre premier graphique. Ses chiffres peuvent venir de n'importe quelle app que vous utilisez.",
    editChart: 'Modifier le graphique',
    chartActions: 'Actions pour {title}',
    loadError: "Les rapports n'ont pas pu être chargés.",
    readOnly: "Vous ne pouvez pas modifier ce rapport. Seul son créateur ou un administrateur le peut.",
    planRequired: "Créer vos propres rapports fait partie de l'offre Business. Vos chiffres restent visibles dans la vue d'ensemble et dans chaque app.",
  },
  chart: {
    noAccess: "Vous n'avez pas accès aux chiffres de {app}.",
  },
  builder: {
    chartType: 'Type de graphique',
    chartTypes: {
      number: 'Nombre',
      'line-chart': 'Graphique en courbes',
      'area-chart': 'Graphique en aires',
      'bar-multiple': 'Graphique en barres',
      'bar-mixed': 'Graphique en barres horizontales',
      'pie-label': 'Graphique en secteurs',
      'pie-donut': 'Graphique en anneau',
      'radar-lines': 'Graphique en radar',
      'radial-simple': 'Graphique radial',
    },
    titlePlaceholder: 'p. ex. Nouveaux leads par source',
    app: 'App',
    chooseApp: 'Choisissez une app',
    appRequired: 'Choisissez une app',
    noGrouping: 'Total uniquement',
    showLabels: 'Afficher les étiquettes',
    chartNotFound: "Ce graphique n'existe plus.",
  },
  openAnalytics: 'Toutes les analyses de {app}',
  sectionError: 'Les chiffres de {app} n\u2019ont pas pu être chargés.',
  sectionEmpty: 'Aucune activité sur cette période.',
  empty: {
    title: 'Pas encore de chiffres à afficher',
    description:
      'WeldInsights affiche une app dès qu\u2019elle est installée et que votre rôle peut lire ses Analytics. Demandez à un administrateur de l\u2019espace de travail si vous en attendiez davantage.',
  },
  shellLink: {
    discover: 'Voir les chiffres de toutes les apps dans WeldInsights',
    open: 'Ouvrir WeldInsights',
  },
};
