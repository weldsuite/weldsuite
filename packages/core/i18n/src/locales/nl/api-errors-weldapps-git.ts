// Deploying a WeldApp from a connected GitHub repository: its API error messages
// (rust/modules/external-api/src/git_deploy.rs and user_apps.rs), merged with
// the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "A GitHub Actions OIDC token is required":
    "Een OIDC-token van GitHub Actions is vereist",
  "Deploying from GitHub is not configured on this server":
    "Deployen vanuit GitHub is op deze server niet ingesteld",
  "Invalid GitHub Actions token":
    "Ongeldig GitHub Actions-token",
  "The GitHub Actions token does not describe a run":
    "Het GitHub Actions-token beschrijft geen run",
  "The member who connected the repository may no longer develop apps in this workspace: connect it again":
    "Het lid dat de repository heeft gekoppeld, mag in deze werkruimte geen apps meer ontwikkelen: koppel hem opnieuw",
  "This GitHub Actions token was already used":
    "Dit GitHub Actions-token is al gebruikt",
  "This app is not connected to the workflow's repository":
    "Deze app is niet gekoppeld aan de repository van de workflow",
  "This commit is already deployed as version {0}":
    "Deze commit staat al live als versie {0}",
  "Version {0} already exists for this app: raise the version in weldapp.json":
    "Versie {0} bestaat al voor deze app: verhoog de versie in weldapp.json",
};
