# Legal Competency Assessment & Development System

Front end for the system. The API, database schema, tests and Azure scripts are in `../competency-api`.

## Architecture
- **Front end** (this folder): one static page. The API serves it itself, so the Azure Web App is a complete website. `config.js` sets `window.LCAD_API` when the page is hosted elsewhere (for example on GitHub Pages).
- **API** (`competency-api`): Node 22, Express and PostgreSQL. The scoring engine (`engine.js`) is shared, and CI checks that both copies are identical.
- **Azure (UAE North)**: an App Service (B1, Linux) and Azure Database for PostgreSQL Flexible Server (14-day point-in-time backups). These are separate from the CLPD platform.
- **Deploys**: `.github/workflows/competency.yml` tests against a real PostgreSQL database, then deploys over OIDC. No secrets are stored in GitHub.

## Roles
| Role | Sees |
|---|---|
| Administrator | Everything, plus accounts |
| HR | Everything except account management |
| Section head | Their section's approved results; agrees plans; records pulse checks |
| Employee | Their own approved results and plan |
| Rater | Only their own assessment forms, through a personal link (no account) |

## Moving to its own web address
1. In the Azure portal, open the Web App, go to **Custom domains**, and add the domain. The certificate is free and managed by Azure.
2. Set the app setting `APP_URL` to the new address. Invitation and password links use it.
3. Add the address to `ALLOWED_ORIGINS` only if you host the front end on a different origin.
