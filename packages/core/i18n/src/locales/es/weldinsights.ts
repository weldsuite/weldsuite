/**
 * WeldInsights: el panel entre apps (apps/web/platform/app/weldinsights) y el enlace a él
 * desde la página de Analytics de cada app.
 */
import type { weldinsights as en } from '../en/weldinsights';

export const weldinsights: typeof en = {
  title: 'WeldInsights',
  description: 'Las cifras principales de cada app que usas, junto al periodo anterior.',
  noAccess: 'No tienes acceso a WeldInsights.',
  overview: 'Resumen',
  reports: {
    title: 'Informes',
    saved: 'Informes guardados',
    titlePlaceholder: 'p. ej. Resumen del negocio',
    emptyDescription: 'Crea un informe con gráficos de todas tus apps, uno al lado del otro.',
    noChartsDescription: 'Añade tu primer gráfico. Sus cifras pueden venir de cualquier app que uses.',
    editChart: 'Editar gráfico',
    chartActions: 'Acciones de {title}',
    loadError: 'No se pudieron cargar los informes.',
    readOnly: 'No puedes cambiar este informe. Solo puede hacerlo quien lo creó o un administrador.',
    planRequired: 'Crear tus propios informes forma parte del plan Business. Tus cifras siguen visibles en el resumen y en cada app.',
  },
  chart: {
    noAccess: 'No tienes acceso a las cifras de {app}.',
  },
  builder: {
    chartType: 'Tipo de gráfico',
    chartTypes: {
      number: 'Número',
      'line-chart': 'Gráfico de líneas',
      'area-chart': 'Gráfico de áreas',
      'bar-multiple': 'Gráfico de barras',
      'bar-mixed': 'Gráfico de barras horizontales',
      'pie-label': 'Gráfico circular',
      'pie-donut': 'Gráfico de anillos',
      'radar-lines': 'Gráfico de radar',
      'radial-simple': 'Gráfico radial',
    },
    titlePlaceholder: 'p. ej. Nuevos leads por origen',
    app: 'App',
    chooseApp: 'Elige una app',
    appRequired: 'Elige una app',
    noGrouping: 'Solo el total',
    showLabels: 'Mostrar etiquetas',
    chartNotFound: 'Este gráfico ya no existe.',
  },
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
