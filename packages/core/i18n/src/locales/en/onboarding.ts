/**
 * The onboarding flow for a new workspace (app/onboarding).
 */
export const onboarding = {
  // Database regions offered when a workspace is created
  regions: {
    'aws-eu-central-1': 'Europe (Frankfurt)',
    'aws-eu-west-2': 'Europe (London)',
    'aws-us-east-1': 'US East (Virginia)',
    'aws-us-west-2': 'US West (Oregon)',
    'aws-ap-southeast-1': 'Asia Pacific (Singapore)',
    'aws-ap-southeast-2': 'Asia Pacific (Sydney)',
  },
  // Team sizes offered when a workspace is created
  sizes: {
    'just-me': 'Just me',
    '2-10': '2–10 people',
    '11-50': '11–50 people',
    '51-200': '51–200 people',
    '201-500': '201–500 people',
    '500+': '500+ people',
  },
  // Kinds of work offered when a workspace is created
  roles: {
    sales: 'Sales',
    marketing: 'Marketing',
    engineering: 'Engineering',
    product: 'Product',
    design: 'Design',
    'customer-success': 'Customer success',
    operations: 'Operations',
    finance: 'Finance',
    hr: 'HR',
    executive: 'Management',
    other: 'Something else',
  },
  // Groups the app picker shows when a workspace is created
  appGroups: {
    sales: 'Sales and customers',
    marketing: 'Marketing',
    communication: 'Communication',
    work: 'Projects and documents',
    finance: 'Finance and operations',
    tech: 'IT and automation',
    other: 'Other apps',
  },
};
