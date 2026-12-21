/**
 * WeldInsights: het overkoepelende dashboard (apps/web/platform/app/weldinsights) en de
 * link ernaartoe vanaf de Analytics-pagina van elke app.
 */
import type { weldinsights as en } from '../en/weldinsights';

export const weldinsights: typeof en = {
  title: 'WeldInsights',
  description: 'De belangrijkste cijfers van elke app die je gebruikt, naast de vorige periode.',
  noAccess: 'Je hebt geen toegang tot WeldInsights.',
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
