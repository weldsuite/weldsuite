import type { Regional } from './regional';

export const weldhr = {
  employees: {
    validation: {
      phoneInvalid: 'Vul een telefoonnummer met alleen cijfers in, zoals +32 2 123 45 67',
      probationBeforeStart: 'De proefperiode kan niet voor de startdatum eindigen',
    },
    detail: {
      overview: {
        probationEndDate: 'Proefperiode eindigt',
      },
      fields: {
        probationEndDate: 'Proefperiode',
      },
      personalTab: {
        fields: {
          salary: 'Loon',
          salaryAmount: 'Loonbedrag',
        },
      },
    },
  },
  attendance: {
    subtitle: 'Klokregistraties, uurroosters en imports.',
    tabs: {
      schedule: 'Uurrooster',
    },
    schedule: {
      title: 'Uurrooster',
      viewLabel: 'Uurroosterweergave',
      loadFailed: 'Het uurrooster kon niet worden geladen.',
      panel: {
        notFound: 'Deze dienst staat niet meer in het uurrooster.',
      },
    },
    requests: {
      approvedToast: 'Dienst goedgekeurd en op het uurrooster gezet.',
    },
  },
  absenteeism: {
    relapseHelp: 'De vorige ziektemelding van deze medewerker eindigde minder dan vier weken eerder, dus dit hoort bij dezelfde verzuimperiode.',
    mine: {
      history: {
        empty: 'Geen eerdere ziektemeldingen.',
      },
    },
    list: {
      searchPlaceholder: 'Ziektemeldingen zoeken...',
      emptyCompleted: {
        title: 'Geen afgeronde ziektemeldingen',
      },
    },
    form: {
      editTitle: 'Ziektemelding wijzigen',
      failed: 'Deze ziektemelding kon niet worden opgeslagen.',
      alreadyOpen: 'Er is al een openstaande ziektemelding.',
      overlap: 'Dit overlapt met een andere ziektemelding.',
    },
    deleteConfirmTitle: 'Deze ziektemelding verwijderen?',
    deleteFailed: 'Deze ziektemelding kon niet worden verwijderd.',
  },
  declarations: {
    table: {
      receipt: 'Kasticket',
    },
    downloadReceipt: 'Kasticket downloaden',
    receiptFailed: 'Dit kasticket kon niet worden geopend.',
    deleteConfirmDescription: 'De declaratie en het kasticket worden definitief verwijderd.',
    form: {
      receipt: 'Kasticket',
      receiptCurrent: 'Huidig kasticket: {name}. Kies een bestand om het te vervangen.',
      receiptTooLarge: 'Een kasticket mag maximaal 10 MB zijn.',
      receiptType: 'Een kasticket moet een JPEG-, PNG- of WebP-afbeelding of een PDF zijn.',
      receiptUploadFailed: 'De declaratie is opgeslagen, maar het kasticket kon niet worden geüpload. Bewerk de declaratie om het opnieuw te proberen.',
    },
  },
  payroll: {
    title: 'Loonverwerking',
    employeeTab: 'Loon',
    inputSource: {
      absence: 'Ziektemelding',
    },
    home: {
      loadFailed: 'Kon de loonverwerking niet laden.',
      setup: {
        employer: {
          description: 'De juridische entiteit die de lonen betaalt: belastingnummers, adres en de loonrekening.',
        },
        employees: {
          description: 'Open een medewerker, ga naar het tabblad Loon en stel de verloning in.',
        },
      },
    },
    run: {
      approveConfirm: {
        description: 'Bij goedkeuring worden de loonfiches van {count} medewerkers definitief (netto {net}) en worden het betaalbestand en de aangiften voorbereid. Dit kan niet ongedaan worden gemaakt.',
        descriptionOne: 'Bij goedkeuring wordt de loonfiche van 1 medewerker definitief (netto {net}) en worden het betaalbestand en de aangiften voorbereid. Dit kan niet ongedaan worden gemaakt.',
      },
      cancelConfirm: {
        description: 'De run en de conceptloonfiches worden verwijderd. Daarna kun je een nieuwe run voor dezelfde periode starten.',
      },
      correctionConfirm: {
        description: 'Een correctierun corrigeert een run die al is goedgekeurd, zonder de loonfiches daarvan te wijzigen.',
      },
      employees: {
        firstPayslip: 'Eerste loonfiche',
        payslip: 'Loonfiche',
      },
    },
    inputs: {
      label: 'Naam op de loonfiche (optioneel)',
    },
    payslip: {
      title: 'Loonfiche',
      description: 'De loonfiche wordt geladen…',
      loadFailed: 'Kon de loonfiche niet laden.',
      ytdLabels: {
        nl: {
          company_car_value: 'Bijtelling bedrijfswagen',
          company_car_contribution: 'Eigen bijdrage bedrijfswagen',
        },
      },
    },
    employees: {
      currentPay: 'Huidig loon',
    },
    filings: {
      noFigures: 'Nog geen cijfers. Genereer de aangifte zodra loonfiches definitief zijn.',
    },
    settings: {
      employers: {
        movedNotice: 'Werkgevers beheer je in Instellingen → Boekhouding & lonen, naast je WeldBooks-entiteiten.',
        empty: 'Nog geen werkgevers. Voeg de juridische entiteit toe die je lonen betaalt.',
        dialogDescription: 'De juridische entiteit die de lonen betaalt en de aangiften doet.',
        legalEntityRequired: 'Kies de juridische entiteit die de lonen betaalt.',
        unsupportedCountry: 'Loonadministratie ondersteunt juridische entiteiten in Nederland en de Verenigde Staten.',
        bankAccount: 'Loonrekening',
        houseNumberAddition: 'Bus',
        withEveryPayslip: 'Bij elke loonfiche',
        payslipLanguage: 'Taal van de loonfiche',
        nlDescription: 'Gegevens voor de loonaangifte en de loonfiche.',
        salaryAccount: 'Loonrekening',
      },
      bank: {
        title: 'Loonrekening van {employer}',
        descriptionNl: 'De bankrekening waarvan lonen worden betaald. Zij komt in het SEPA-bestand dat je bij je bank uploadt.',
        descriptionUs: 'De bankrekening waarvan lonen worden betaald. Zij komt in het NACHA-bestand dat je bij je bank uploadt.',
        saved: 'Loonrekening opgeslagen.',
        saveFailed: 'Kon de loonrekening niet opslaan.',
      },
      schedules: {
        namePlaceholder: 'Maandlonen',
        nlMonthlyOnly: 'Nederlandse loonverwerking loopt per maand.',
      },
    },
    employee: {
      notOnPayroll: {
        noPermission: 'Deze medewerker zit nog niet in de loonadministratie. Vraag iemand die de loonverwerking mag voorbereiden dit in te stellen.',
      },
      compensation: {
        title: 'Loon',
        add: 'Loon toevoegen',
        addTitle: 'Een loon toevoegen',
        addDescription: 'Het nieuwe loon geldt vanaf de gekozen datum en beëindigt het vorige.',
        empty: 'Nog geen loon.',
        salary: 'Vast loon',
        hoursPerWeekHint: 'De contracturen waarvoor het loon geldt.',
        saved: 'Loon opgeslagen.',
        saveFailed: 'Kon het loon niet opslaan.',
        deleteTitle: 'Dit loon verwijderen?',
        deleteDescription: 'Lonen die in een goedgekeurde run zijn gebruikt kunnen niet worden verwijderd.',
        deleteFailed: 'Kon het loon niet verwijderen.',
      },
      components: {
        dialogDescription: 'Toeslagen, pensioen, bedrijfswagen en andere posten die elke periode terugkomen.',
      },
      payslips: {
        title: 'Loonfiches',
        empty: 'Nog geen loonfiches.',
        loadFailed: 'Kon de loonfiches niet laden.',
      },
    },
    details: {
      bankHint: 'De rekening waarop het loon wordt gestort.',
    },
    me: {
      tab: 'Loon',
      todo: {
        description: 'Voor je volgende loonfiche heeft de loonverwerking nog dit van je nodig.',
      },
      payslips: {
        title: 'Loonfiches',
        empty: 'Je hebt nog geen loonfiches.',
        loadFailed: 'Kon je loonfiches niet laden.',
      },
      details: {
        notice: 'Dit is wat {employer} voor je loonverwerking heeft vastgelegd. Nummers zijn gemaskeerd.',
      },
    },
    components: {
      nlCompanyCar: 'Bedrijfswagen (bijtelling)',
    },
    issues: {
      missing_compensation: 'Er is geen loon ingesteld.',
      missing_bank_account: 'Er is geen bankrekening ingesteld om het loon op te storten.',
      unsupported_state: 'Loonverwerking voor de staat {state} wordt nog niet ondersteund.',
      employer_incomplete: 'De gegevens van de werkgever zijn niet compleet[ ({field})]. Vul ze aan in Instellingen → Boekhouding & lonen → Werkgevers (loonadministratie).',
      employer_incomplete_suiRate: 'Het werkloosheidspercentage (SUI) voor {state} is niet ingevuld[; voorlopig wordt {fallbackRatePercent}% gebruikt]. Vul het in bij Instellingen → Boekhouding & lonen → Werkgevers (loonadministratie).',
      missing_compensation_hoursPerWeek: 'De contracturen per week ontbreken; het loon heeft ze nodig.',
      employer_incomplete_whk_rate: 'De Whk-premie[ voor {year}] is niet ingevuld. Vul hem in bij Instellingen → Boekhouding & lonen → Werkgevers (loonadministratie).',
      employer_incomplete_whkRatePercent: 'De Whk-premie is niet ingevuld. Vul hem in bij Instellingen → Boekhouding & lonen → Werkgevers (loonadministratie).',
      employer_incomplete_sui_rate: 'Het werkloosheidspercentage (SUI) voor {state}[ {year}] is niet ingevuld. Vul het in bij Instellingen → Boekhouding & lonen → Werkgevers (loonadministratie).',
      employer_incomplete_ein: 'Het EIN van de werkgever ontbreekt. Vul het in bij Instellingen → Boekhouding & lonen → Werkgevers (loonadministratie).',
      employer_incomplete_nacha_company_id: 'Het NACHA-bedrijfs-ID ontbreekt. Vul het in bij de loonrekening.',
      dga_usual_salary: 'Het loon is lager dan het gebruikelijk loon van een directeur-grootaandeelhouder[ ({annual} per jaar, minimaal {minimum})]. Een lager loon vraagt om een motivering.',
      first_payslip: 'Dit is de eerste loonfiche van deze medewerker.',
      large_change: 'Het nettoloon wijkt sterk af van de vorige loonfiche[ ({percent}%)].',
      invalid_routing_number: 'Een routingnummer van een bank is niet geldig[ (betaling {individualId})]. Controleer de loonrekening en de bankgegevens van de medewerkers.',
      invalid_account_number: 'Een bankrekeningnummer is niet geldig[ (betaling {individualId})]. Controleer de loonrekening en de bankgegevens van de medewerkers.',
      missing_software_relation_number: 'Het relatienummer van de software ontbreekt in de loonconfiguratie. Neem contact op met de support van WeldSuite.',
      employer_incomplete_contactName: 'De contactpersoon van de werkgever ontbreekt. Vul die in bij Instellingen → Boekhouding & lonen → Werkgevers (loonadministratie).',
      employer_incomplete_contactPhone: 'Het telefoonnummer van de contactpersoon van de werkgever ontbreekt. Vul het in bij Instellingen → Boekhouding & lonen → Werkgevers (loonadministratie).',
      employer_incomplete_sectorCode: 'De sectorcode van de werkgever ontbreekt. Vul die in bij Instellingen → Boekhouding & lonen → Werkgevers (loonadministratie).',
      invalid_iban: 'Een IBAN is niet geldig[ (betaling {endToEndId})]. Controleer de loonrekening en de bankgegevens van de medewerkers.',
      invalid_bic: 'Een BIC is niet geldig[ (betaling {endToEndId})]. Controleer de loonrekening en de bankgegevens van de medewerkers.',
      invalid_end_to_end_id: 'Een betalingskenmerk van een loonbetaling is niet geldig[ ({endToEndId})].',
      non_eea_creditor: 'Een loonrekening staat buiten de EER[ ({country})][ (betaling {endToEndId})]. Vraag de bank of deze SEPA-betaling wordt geaccepteerd.',
    },
  },
  me: {
    pages: {
      schedule: 'Uurrooster',
      payroll: 'Loon',
    },
    declarations: {
      list: {
        table: {
          receipt: 'Kasticket',
        },
        receiptFailed: 'Dit kasticket kon niet worden geopend.',
      },
      form: {
        receipt: 'Kasticket (optioneel)',
        receiptUploadFailed: 'Je declaratie is ingediend, maar het kasticket kon niet worden geüpload. Vraag je HR-team om het toe te voegen.',
        errors: {
          receiptTooLarge: 'Een kasticket mag maximaal 10 MB zijn.',
          receiptType: 'Een kasticket moet een JPEG-, PNG- of WebP-afbeelding of een PDF zijn.',
        },
      },
    },
    timeOff: {
      tabs: {
        sick: 'Ziektemeldingen',
      },
      search: {
        sick: 'Ziektemeldingen zoeken...',
      },
      panel: {
        sickReportTitle: 'Ziektemelding van {date}',
      },
    },
  },
} satisfies Regional<'weldhr'>;
