#!/usr/bin/env bash
# Provisions the Legal Competency Assessment & Development System on Azure (UAE North).
# Run in Azure Cloud Shell (bash). Safe to re-run: existing resources are kept.
# Creates: resource group, PostgreSQL Flexible Server (+ database), Linux App Service plan + Web App (Node 22),
# app settings, and a GitHub OIDC identity so pushes to main deploy automatically (no secrets in GitHub).
set -euo pipefail
LOC="${LOC:-uaenorth}"
RG="${RG:-rg-lad-competency}"
SUFFIX="${SUFFIX:-$(az account show --query id -o tsv | cut -c1-6)}"
APP="${APP:-lad-competency-${SUFFIX}}"
PLAN="${PLAN:-plan-lad-competency}"
PG="${PG:-lad-competency-db-${SUFFIX}}"
ADMIN_EMAIL="${ADMIN_EMAIL:-nasir.khamlichi@legal.dubai.gov.ae}"
REPO="${REPO:-nasirkhamlichi1-hub/lad}"
CLPD_APP="${CLPD_APP:-clpd-lad-api-0878}"
say() { printf '\n== %s\n' "$*"; }

say "Subscription"; az account show --query "{name:name, id:id, user:user.name}" -o table
SUB=$(az account show --query id -o tsv); TENANT=$(az account show --query tenantId -o tsv)
for p in Microsoft.Web Microsoft.DBforPostgreSQL; do az provider register -n $p -o none; done

say "Resource group $RG ($LOC)"; az group create -n "$RG" -l "$LOC" -o none

say "PostgreSQL $PG"
if ! az postgres flexible-server show -g "$RG" -n "$PG" -o none 2>/dev/null; then
  PGPASS="$(openssl rand -base64 30 | tr -dc 'A-Za-z0-9' | head -c 28)Aa1"
  az postgres flexible-server create -g "$RG" -n "$PG" -l "$LOC" --tier Burstable --sku-name Standard_B1ms --storage-size 32 \
    --version 16 --admin-user lcadadmin --admin-password "$PGPASS" --public-access 0.0.0.0 --backup-retention 14 --yes -o none
  az postgres flexible-server db create -g "$RG" -s "$PG" -d competency -o none
  NEW_DB_URL="postgres://lcadadmin:${PGPASS}@${PG}.postgres.database.azure.com:5432/competency?sslmode=require"
else NEW_DB_URL=""; fi

say "App Service $APP"
az appservice plan create -g "$RG" -n "$PLAN" -l "$LOC" --is-linux --sku B1 -o none
az webapp show -g "$RG" -n "$APP" -o none 2>/dev/null || az webapp create -g "$RG" -p "$PLAN" -n "$APP" --runtime "NODE:22-lts" -o none
az webapp config set -g "$RG" -n "$APP" --always-on true --http20-enabled true --min-tls-version 1.2 --ftps-state Disabled \
  --startup-file "node src/server.js" -o none
az webapp update -g "$RG" -n "$APP" --https-only true -o none
az webapp config set -g "$RG" -n "$APP" --generic-configurations '{"healthCheckPath":"/api/health"}' -o none
HOST=$(az webapp show -g "$RG" -n "$APP" --query defaultHostName -o tsv)

say "App settings"
existing() { az webapp config appsettings list -g "$RG" -n "$APP" --query "[?name=='$1'].value | [0]" -o tsv 2>/dev/null; }
SETTINGS=(NODE_ENV=production SCM_DO_BUILD_DURING_DEPLOYMENT=false WEBSITE_TIME_ZONE="Arabian Standard Time"
  APP_URL="https://${HOST}/" ALLOWED_ORIGINS="https://${HOST},https://nasirkhamlichi1-hub.github.io"
  BOOTSTRAP_ADMIN_EMAIL="$ADMIN_EMAIL" BOOTSTRAP_ADMIN_NAME="Nasir" SEED_ON_EMPTY=demo)
[ -n "$(existing JWT_SECRET)" ] || SETTINGS+=(JWT_SECRET="$(openssl rand -hex 48)")
[ -n "$NEW_DB_URL" ] && SETTINGS+=(DATABASE_URL="$NEW_DB_URL")
# Reuse the CLPD platform's email and Claude settings if present (copied between your own apps; never printed).
CLPD_RG=$(az webapp list --query "[?name=='$CLPD_APP'].resourceGroup | [0]" -o tsv 2>/dev/null || true)
if [ -n "$CLPD_RG" ]; then
  for k in SMTP_HOST SMTP_PORT SMTP_SECURE SMTP_USER SMTP_PASS MAIL_FROM ANTHROPIC_API_KEY ACS_CONNECTION_STRING; do
    v=$(az webapp config appsettings list -g "$CLPD_RG" -n "$CLPD_APP" --query "[?name=='$k'].value | [0]" -o tsv 2>/dev/null || true)
    [ -n "$v" ] && SETTINGS+=("$k=$v") && echo "  copied $k from CLPD"
  done
fi
SETTINGS+=(MAIL_FROM_NAME="LAD Competency Assessment")
az webapp config appsettings set -g "$RG" -n "$APP" --settings "${SETTINGS[@]}" -o none

say "GitHub deploy identity (OIDC, no stored secrets)"
AAD_APP=$(az ad app list --display-name "github-lad-competency" --query "[0].appId" -o tsv)
if [ -z "$AAD_APP" ]; then AAD_APP=$(az ad app create --display-name "github-lad-competency" --query appId -o tsv); az ad sp create --id "$AAD_APP" -o none; sleep 20; fi
WEBAPP_ID=$(az webapp show -g "$RG" -n "$APP" --query id -o tsv)
az role assignment create --assignee "$AAD_APP" --role "Website Contributor" --scope "$WEBAPP_ID" -o none 2>/dev/null || true
az ad app federated-credential list --id "$AAD_APP" --query "[?name=='lad-main']" -o tsv | grep -q lad-main || \
  az ad app federated-credential create --id "$AAD_APP" --parameters "{\"name\":\"lad-main\",\"issuer\":\"https://token.actions.githubusercontent.com\",\"subject\":\"repo:${REPO}:ref:refs/heads/main\",\"audiences\":[\"api://AzureADTokenExchange\"]}" -o none

say "Done"
echo "APP_HOST=$HOST"
echo "AZURE_CLIENT_ID=$AAD_APP"
echo "AZURE_TENANT_ID=$TENANT"
echo "AZURE_SUBSCRIPTION_ID=$SUB"
echo "AZURE_WEBAPP=$APP"
