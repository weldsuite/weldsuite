/**
 * Copy of the partner (reseller) emails, in every email language. It lives next
 * to the templates instead of in `@weldsuite/i18n/locales/<code>/emails.ts`; move
 * it there when convenient. `Record<EmailLocale, …>` makes a missing language a
 * type error.
 */

import type { EmailLocale } from '../../i18n';

export interface PartnerEmailStrings {
  dunning: {
    pastDue: { subject: string; preview: string; kicker: string; body: string };
    finalWarning: { subject: string; preview: string; kicker: string; body: string };
    suspended: { subject: string; preview: string; kicker: string; body: string };
    statement: string;
    amount: string;
    dueDate: string;
    overdue: string;
    overdueDays: string;
    readOnlyDate: string;
    payInvoice: string;
    openPortal: string;
    alreadyPaid: string;
  };
  invitation: {
    subject: string;
    preview: string;
    kicker: string;
    body: string;
    open: string;
    footer: string;
    roles: { owner: string; admin: string; billing: string; viewer: string };
  };
}

export const partnerStrings: Record<EmailLocale, PartnerEmailStrings> = {
  en: {
    dunning: {
      pastDue: {
        subject: 'Payment overdue: WeldSuite statement for {period}',
        preview: 'Your WeldSuite statement for {period} is overdue.',
        kicker: 'Payment overdue',
        body: 'Your WeldSuite statement for {period} ({amount}) was due on {dueDate}. If it stays unpaid, the workspaces you manage become read-only on {readOnlyDate}.',
      },
      finalWarning: {
        subject: 'Final warning: your workspaces go read-only on {readOnlyDate}',
        preview: 'Pay the statement for {period} before {readOnlyDate}.',
        kicker: 'Final warning',
        body: 'Your WeldSuite statement for {period} ({amount}) is still unpaid. On {readOnlyDate} every workspace you manage becomes read-only: members can still sign in, view and export their data, but cannot change anything.',
      },
      suspended: {
        subject: 'Your workspaces are read-only: WeldSuite statement for {period} unpaid',
        preview: 'The workspaces you manage are read-only until the statement is paid.',
        kicker: 'Workspaces read-only',
        body: 'Your WeldSuite statement for {period} ({amount}) is {days} days overdue, so every workspace you manage is now read-only. Members can still sign in, view and export their data. Nothing is deleted, and paying the statement lifts the restriction automatically.',
      },
      statement: 'Statement',
      amount: 'Amount',
      dueDate: 'Due date',
      overdue: 'Overdue',
      overdueDays: '{days} days',
      readOnlyDate: 'Read-only from',
      payInvoice: 'Pay invoice',
      openPortal: 'Open partner portal',
      alreadyPaid: 'If you have already paid, no action is needed: the status updates when the payment arrives.',
    },
    invitation: {
      subject: 'You are invited to the {partner} partner portal',
      preview: 'Manage {partner} workspaces and licences in WeldSuite.',
      kicker: 'Partner portal invitation',
      body: 'You have been added to {partner} in the WeldSuite partner portal as {role}. Sign in with this email address to manage workspaces, licences and statements.',
      open: 'Open partner portal',
      footer: 'This invitation was sent to {email}.',
      roles: { owner: 'Owner', admin: 'Admin', billing: 'Billing', viewer: 'Viewer' },
    },
  },
  nl: {
    dunning: {
      pastDue: {
        subject: 'Betaling te laat: WeldSuite-afrekening over {period}',
        preview: 'Je WeldSuite-afrekening over {period} is te laat.',
        kicker: 'Betaling te laat',
        body: 'Je WeldSuite-afrekening over {period} ({amount}) had op {dueDate} betaald moeten zijn. Blijft die onbetaald, dan worden de workspaces die je beheert op {readOnlyDate} alleen-lezen.',
      },
      finalWarning: {
        subject: 'Laatste waarschuwing: je workspaces worden op {readOnlyDate} alleen-lezen',
        preview: 'Betaal de afrekening over {period} vóór {readOnlyDate}.',
        kicker: 'Laatste waarschuwing',
        body: 'Je WeldSuite-afrekening over {period} ({amount}) is nog niet betaald. Op {readOnlyDate} worden alle workspaces die je beheert alleen-lezen: leden kunnen nog inloggen en hun gegevens bekijken en exporteren, maar niets meer wijzigen.',
      },
      suspended: {
        subject: 'Je workspaces zijn alleen-lezen: WeldSuite-afrekening over {period} onbetaald',
        preview: 'De workspaces die je beheert zijn alleen-lezen tot de afrekening is betaald.',
        kicker: 'Workspaces alleen-lezen',
        body: 'Je WeldSuite-afrekening over {period} ({amount}) is {days} dagen te laat, dus alle workspaces die je beheert zijn nu alleen-lezen. Leden kunnen nog inloggen en hun gegevens bekijken en exporteren. Er wordt niets verwijderd, en zodra je betaalt wordt de beperking automatisch opgeheven.',
      },
      statement: 'Afrekening',
      amount: 'Bedrag',
      dueDate: 'Vervaldatum',
      overdue: 'Te laat',
      overdueDays: '{days} dagen',
      readOnlyDate: 'Alleen-lezen vanaf',
      payInvoice: 'Factuur betalen',
      openPortal: 'Partnerportaal openen',
      alreadyPaid: 'Heb je al betaald, dan hoef je niets te doen: de status wordt bijgewerkt zodra de betaling binnen is.',
    },
    invitation: {
      subject: 'Je bent uitgenodigd voor het partnerportaal van {partner}',
      preview: 'Beheer de workspaces en licenties van {partner} in WeldSuite.',
      kicker: 'Uitnodiging partnerportaal',
      body: 'Je bent als {role} toegevoegd aan {partner} in het WeldSuite-partnerportaal. Log in met dit e-mailadres om workspaces, licenties en afrekeningen te beheren.',
      open: 'Partnerportaal openen',
      footer: 'Deze uitnodiging is verstuurd naar {email}.',
      roles: { owner: 'Eigenaar', admin: 'Beheerder', billing: 'Facturatie', viewer: 'Alleen lezen' },
    },
  },
  es: {
    dunning: {
      pastDue: {
        subject: 'Pago vencido: extracto de WeldSuite de {period}',
        preview: 'Tu extracto de WeldSuite de {period} está vencido.',
        kicker: 'Pago vencido',
        body: 'Tu extracto de WeldSuite de {period} ({amount}) venció el {dueDate}. Si sigue sin pagarse, los espacios de trabajo que gestionas pasarán a ser de solo lectura el {readOnlyDate}.',
      },
      finalWarning: {
        subject: 'Último aviso: tus espacios de trabajo pasarán a solo lectura el {readOnlyDate}',
        preview: 'Paga el extracto de {period} antes del {readOnlyDate}.',
        kicker: 'Último aviso',
        body: 'Tu extracto de WeldSuite de {period} ({amount}) sigue sin pagarse. El {readOnlyDate}, todos los espacios de trabajo que gestionas pasarán a ser de solo lectura: los miembros podrán seguir iniciando sesión, ver y exportar sus datos, pero no podrán cambiar nada.',
      },
      suspended: {
        subject: 'Tus espacios de trabajo son de solo lectura: extracto de WeldSuite de {period} sin pagar',
        preview: 'Los espacios de trabajo que gestionas son de solo lectura hasta que se pague el extracto.',
        kicker: 'Espacios de trabajo de solo lectura',
        body: 'Tu extracto de WeldSuite de {period} ({amount}) lleva {days} días vencido, así que todos los espacios de trabajo que gestionas son ahora de solo lectura. Los miembros pueden seguir iniciando sesión, ver y exportar sus datos. No se elimina nada, y al pagar el extracto la restricción se levanta automáticamente.',
      },
      statement: 'Extracto',
      amount: 'Importe',
      dueDate: 'Fecha de vencimiento',
      overdue: 'Vencido',
      overdueDays: '{days} días',
      readOnlyDate: 'Solo lectura desde',
      payInvoice: 'Pagar factura',
      openPortal: 'Abrir el portal de socios',
      alreadyPaid: 'Si ya has pagado, no tienes que hacer nada: el estado se actualizará cuando llegue el pago.',
    },
    invitation: {
      subject: 'Te han invitado al portal de socios de {partner}',
      preview: 'Gestiona los espacios de trabajo y las licencias de {partner} en WeldSuite.',
      kicker: 'Invitación al portal de socios',
      body: 'Te han añadido a {partner} en el portal de socios de WeldSuite como {role}. Inicia sesión con esta dirección de correo electrónico para gestionar espacios de trabajo, licencias y extractos.',
      open: 'Abrir el portal de socios',
      footer: 'Esta invitación se ha enviado a {email}.',
      roles: {
        owner: 'Propietario',
        admin: 'Administrador',
        billing: 'Facturación',
        viewer: 'Lector',
      },
    },
  },
  fr: {
    dunning: {
      pastDue: {
        subject: 'Paiement en retard : relevé WeldSuite de {period}',
        preview: 'Votre relevé WeldSuite de {period} est en retard de paiement.',
        kicker: 'Paiement en retard',
        body: 'Votre relevé WeldSuite de {period} ({amount}) était à régler le {dueDate}. S’il reste impayé, les espaces de travail que vous gérez passeront en lecture seule le {readOnlyDate}.',
      },
      finalWarning: {
        subject: 'Dernier avertissement : vos espaces de travail passent en lecture seule le {readOnlyDate}',
        preview: 'Réglez le relevé de {period} avant le {readOnlyDate}.',
        kicker: 'Dernier avertissement',
        body: 'Votre relevé WeldSuite de {period} ({amount}) est toujours impayé. Le {readOnlyDate}, tous les espaces de travail que vous gérez passeront en lecture seule : les membres pourront toujours se connecter, consulter et exporter leurs données, mais ne pourront plus rien modifier.',
      },
      suspended: {
        subject: 'Vos espaces de travail sont en lecture seule : relevé WeldSuite de {period} impayé',
        preview: 'Les espaces de travail que vous gérez sont en lecture seule jusqu’au paiement du relevé.',
        kicker: 'Espaces de travail en lecture seule',
        body: 'Votre relevé WeldSuite de {period} ({amount}) est en retard de {days} jours, tous les espaces de travail que vous gérez sont donc désormais en lecture seule. Les membres peuvent toujours se connecter, consulter et exporter leurs données. Rien n’est supprimé, et le paiement du relevé lève automatiquement la restriction.',
      },
      statement: 'Relevé',
      amount: 'Montant',
      dueDate: 'Date d’échéance',
      overdue: 'En retard',
      overdueDays: '{days} jours',
      readOnlyDate: 'Lecture seule à partir du',
      payInvoice: 'Payer la facture',
      openPortal: 'Ouvrir le portail partenaire',
      alreadyPaid: 'Si vous avez déjà payé, aucune action n’est nécessaire : le statut sera mis à jour à la réception du paiement.',
    },
    invitation: {
      subject: 'Vous êtes invité(e) sur le portail partenaire {partner}',
      preview: 'Gérez les espaces de travail et les licences de {partner} dans WeldSuite.',
      kicker: 'Invitation au portail partenaire',
      body: 'Vous avez été ajouté(e) à {partner} sur le portail partenaire WeldSuite en tant que {role}. Connectez-vous avec cette adresse e-mail pour gérer les espaces de travail, les licences et les relevés.',
      open: 'Ouvrir le portail partenaire',
      footer: 'Cette invitation a été envoyée à {email}.',
      roles: {
        owner: 'Propriétaire',
        admin: 'Administrateur',
        billing: 'Facturation',
        viewer: 'Lecteur',
      },
    },
  },
};
