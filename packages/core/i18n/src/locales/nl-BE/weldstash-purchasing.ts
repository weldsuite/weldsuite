import type { Regional } from './regional';

export const weldstashPurchasing = {
  newOrder: 'Nieuwe aankooporder',
  loadError: 'De aankooporders konden niet worden geladen.',
  empty: {
    title: 'Nog geen aankooporders',
    description: 'Maak een aankooporder om voorraad bij een leverancier te bestellen en ontvang die hier zodra hij binnenkomt.',
    noPermission: 'Er zijn nog geen aankooporders.',
    filtered: 'Geen aankooporders gevonden met deze filters.',
  },
  form: {
    createTitle: 'Nieuwe aankooporder',
    editTitle: 'Aankooporder bewerken',
    toastCreated: 'Aankooporder aangemaakt',
    toastUpdated: 'Aankooporder bijgewerkt',
    saveFailed: 'De aankooporder kon niet worden opgeslagen',
  },
  detail: {
    notFound: 'Deze aankooporder kon niet worden gevonden.',
    toastApproved: 'Aankooporder goedgekeurd',
    toastCancelled: 'Aankooporder geannuleerd',
    toastClosed: 'Aankooporder gesloten',
    toastDeleted: 'Aankooporder verwijderd',
    deleteFailed: 'De aankooporder kon niet worden verwijderd',
    cancelTitle: 'Deze aankooporder annuleren?',
    closeTitle: 'Deze aankooporder sluiten?',
    deleteTitle: 'Deze aankooporder verwijderen?',
    deleteDescription: 'Aankooporder {number} en de regels worden verwijderd.',
  },
  markOrdered: {
    toast: 'Aankooporder gemarkeerd als besteld',
  },
  productSuppliers: {
    unitCost: 'Aankoopprijs',
  },
} satisfies Regional<'weldstashPurchasing'>;
