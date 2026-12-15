/**
 * The onboarding flow for a new workspace (app/onboarding).
 */
export const onboarding = {
  // Databaseregio's die bij het aanmaken van een werkruimte worden aangeboden
  regions: {
    'aws-eu-central-1': 'Europa (Frankfurt)',
    'aws-eu-west-2': 'Europa (Londen)',
    'aws-us-east-1': 'VS-Oost (Virginia)',
    'aws-us-west-2': 'VS-West (Oregon)',
    'aws-ap-southeast-1': 'Azië-Pacific (Singapore)',
    'aws-ap-southeast-2': 'Azië-Pacific (Sydney)',
  },
  // Teamgroottes die bij het aanmaken van een werkruimte worden aangeboden
  sizes: {
    'just-me': 'Alleen ik',
    '2-10': '2–10 mensen',
    '11-50': '11–50 mensen',
    '51-200': '51–200 mensen',
    '201-500': '201–500 mensen',
    '500+': '500+ mensen',
  },
  // Soorten werk die bij het aanmaken van een werkruimte worden aangeboden
  roles: {
    sales: 'Sales',
    marketing: 'Marketing',
    engineering: 'Engineering',
    product: 'Product',
    design: 'Design',
    'customer-success': 'Klantsucces',
    operations: 'Operations',
    finance: 'Financiën',
    hr: 'HR',
    executive: 'Directie',
    other: 'Iets anders',
  },
  // Groepen in de appkiezer bij het aanmaken van een werkruimte
  appGroups: {
    sales: 'Verkoop en klanten',
    marketing: 'Marketing',
    communication: 'Communicatie',
    work: 'Projecten en documenten',
    finance: 'Financiën en bedrijfsvoering',
    tech: 'IT en automatisering',
    other: 'Overige apps',
  },
};
