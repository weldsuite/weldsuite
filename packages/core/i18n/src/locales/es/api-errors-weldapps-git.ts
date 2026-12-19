// Deploying a WeldApp from a connected GitHub repository: its API error messages
// (rust/modules/external-api/src/git_deploy.rs and user_apps.rs), merged with
// the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "A GitHub Actions OIDC token is required":
    "Se necesita un token OIDC de GitHub Actions",
  "Deploying from GitHub is not configured on this server":
    "Desplegar desde GitHub no está configurado en este servidor",
  "Invalid GitHub Actions token":
    "Token de GitHub Actions no válido",
  "The GitHub Actions token does not describe a run":
    "El token de GitHub Actions no describe una ejecución",
  "The member who connected the repository may no longer develop apps in this workspace: connect it again":
    "El miembro que conectó el repositorio ya no puede desarrollar apps en este espacio de trabajo: vuelve a conectarlo",
  "This GitHub Actions token was already used":
    "Este token de GitHub Actions ya se ha usado",
  "This app is not connected to the workflow's repository":
    "Esta app no está conectada al repositorio del workflow",
  "This commit is already deployed as version {0}":
    "Este commit ya está desplegado como versión {0}",
  "Version {0} already exists for this app: raise the version in weldapp.json":
    "La versión {0} ya existe para esta app: sube la versión en weldapp.json",
};
