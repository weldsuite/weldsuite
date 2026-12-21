/**
 * WeldInsights : le tableau de bord multi-apps (apps/web/platform/app/weldinsights) et le lien
 * qui y mène depuis la page Analytics de chaque app.
 */
import type { weldinsights as en } from '../en/weldinsights';

export const weldinsights: typeof en = {
  title: 'WeldInsights',
  description: 'Les chiffres clés de chaque app que vous utilisez, à côté de la période précédente.',
  noAccess: "Vous n'avez pas accès à WeldInsights.",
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
