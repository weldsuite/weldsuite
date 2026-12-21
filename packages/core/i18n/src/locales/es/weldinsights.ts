/**
 * WeldInsights: el panel entre apps (apps/web/platform/app/weldinsights) y el enlace a él
 * desde la página de Analytics de cada app.
 */
import type { weldinsights as en } from '../en/weldinsights';

export const weldinsights: typeof en = {
  title: 'WeldInsights',
  description: 'Las cifras principales de cada app que usas, junto al periodo anterior.',
  noAccess: 'No tienes acceso a WeldInsights.',
  openAnalytics: 'Todo el análisis de {app}',
  sectionError: 'No se pudieron cargar las cifras de {app}.',
  sectionEmpty: 'Sin actividad en este periodo.',
  empty: {
    title: 'Aún no hay cifras que mostrar',
    description:
      'WeldInsights muestra una app cuando está instalada y tu rol puede leer su Analytics. Pregunta a un administrador del espacio de trabajo si esperabas ver más aquí.',
  },
  shellLink: {
    discover: 'Mira las cifras de todas las apps en WeldInsights',
    open: 'Abrir WeldInsights',
  },
};
