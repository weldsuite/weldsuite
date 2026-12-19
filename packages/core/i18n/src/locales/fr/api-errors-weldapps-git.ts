// Deploying a WeldApp from a connected GitHub repository: its API error messages
// (rust/modules/external-api/src/git_deploy.rs and user_apps.rs), merged with
// the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "A GitHub Actions OIDC token is required":
    "Un jeton OIDC de GitHub Actions est requis",
  "Deploying from GitHub is not configured on this server":
    "Le déploiement depuis GitHub n’est pas configuré sur ce serveur",
  "Invalid GitHub Actions token":
    "Jeton GitHub Actions non valide",
  "The GitHub Actions token does not describe a run":
    "Le jeton GitHub Actions ne décrit pas d’exécution",
  "The member who connected the repository may no longer develop apps in this workspace: connect it again":
    "Le membre qui a connecté le dépôt ne peut plus développer d’apps dans cet espace de travail : connectez-le à nouveau",
  "This GitHub Actions token was already used":
    "Ce jeton GitHub Actions a déjà été utilisé",
  "This app is not connected to the workflow's repository":
    "Cette app n’est pas connectée au dépôt du workflow",
  "This commit is already deployed as version {0}":
    "Ce commit est déjà déployé en version {0}",
  "Version {0} already exists for this app: raise the version in weldapp.json":
    "La version {0} existe déjà pour cette app : augmentez la version dans weldapp.json",
};
