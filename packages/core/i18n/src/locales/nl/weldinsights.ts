/**
 * WeldInsights: het overkoepelende dashboard (apps/web/platform/app/weldinsights) en de
 * link ernaartoe vanaf de Analytics-pagina van elke app.
 */
import type { weldinsights as en } from '../en/weldinsights';

export const weldinsights: typeof en = {
  title: 'WeldInsights',
  description: 'De belangrijkste cijfers van elke app die je gebruikt, naast de vorige periode.',
  noAccess: 'Je hebt geen toegang tot WeldInsights.',
  overview: 'Overzicht',
  reports: {
    title: 'Rapporten',
    saved: 'Opgeslagen rapporten',
    titlePlaceholder: 'bijv. Bedrijfsoverzicht',
    emptyDescription: 'Maak een rapport met grafieken uit al je apps naast elkaar.',
    noChartsDescription: 'Voeg je eerste grafiek toe. De cijfers kunnen uit elke app komen die je gebruikt.',
    editChart: 'Grafiek bewerken',
    chartActions: 'Acties voor {title}',
    loadError: 'De rapporten konden niet worden geladen.',
    readOnly: 'Je kunt dit rapport niet wijzigen. Dat kan alleen de maker of een beheerder.',
    planRequired: 'Eigen rapporten maken hoort bij het Business-abonnement. Je cijfers blijven zichtbaar in het overzicht en in elke app.',
  },
  chart: {
    noAccess: 'Je hebt geen toegang tot de cijfers van {app}.',
  },
  builder: {
    chartType: 'Grafiektype',
    chartTypes: {
      number: 'Getal',
      'line-chart': 'Lijndiagram',
      'area-chart': 'Vlakdiagram',
      'bar-multiple': 'Staafdiagram',
      'bar-mixed': 'Liggend staafdiagram',
      'pie-label': 'Cirkeldiagram',
      'pie-donut': 'Ringdiagram',
      'radar-lines': 'Radardiagram',
      'radial-simple': 'Radiaal diagram',
    },
    titlePlaceholder: 'bijv. Nieuwe leads per bron',
    app: 'App',
    chooseApp: 'Kies een app',
    appRequired: 'Kies een app',
    noGrouping: 'Alleen totaal',
    showLabels: 'Labels tonen',
    chartNotFound: 'Deze grafiek bestaat niet meer.',
  },
  openAnalytics: 'Alle analyses van {app}',
  sectionError: 'De cijfers van {app} konden niet worden geladen.',
  sectionEmpty: 'Geen activiteit in deze periode.',
  empty: {
    title: 'Nog geen cijfers om te tonen',
    description:
      'WeldInsights toont een app zodra die is geïnstalleerd en je rol de Analytics ervan mag bekijken. Vraag een beheerder van de werkruimte als je hier meer had verwacht.',
  },
  shellLink: {
    discover: 'Bekijk de cijfers van alle apps in WeldInsights',
    open: 'WeldInsights openen',
  },
};
