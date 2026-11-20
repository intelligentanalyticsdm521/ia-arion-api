#!/usr/bin/env bash
# infra/render/deploy.sh - create or update THE RENDER SERVER (Brandon, 20 Nov 2026).
#
#   bash infra/render/deploy.sh            everything (safe to run again: each step is create-or-update)
#   bash infra/render/deploy.sh code       only pack + upload the program and start a new revision
#
# WHAT IT MAKES (subscription "IADM - Prod", Central US, tag purpose=render):
#   rg-render-prod          its own resource group, so its cost has its own budget and it can be
#                           removed in one step without touching the API servers or IDA Learning
#   strenderidaprod         storage (Standard LRS): file share "render" holds the program as one .tgz
#   cae-render-prod         Container Apps environment, Consumption only, no Log Analytics
#   ca-render-prod          the Container App: Microsoft's Playwright image (pinned), 2 vCPU / 4 GiB,
#                           0 to 1 replica (scale to zero), one request at a time
#   budget-render           $15 a month, emails at $5 / $10 / $15 (the IDA Learning pattern)
#   kv-IADM-prod secret RENDER-SERVER-KEY   the shared secret (made once, never printed)
#
# NO REGISTRY: the image is public (mcr.microsoft.com/playwright) and our program is loaded from the
# file share at start (the IDA Learning workaround). Move to ACR or GitHub packages when a token exists.
#
# COST (Microsoft retail prices API, centralus, 20 Nov 2026): vCPU $0.000024/s, memory $0.000003/GiB-s,
# nothing while scaled to zero. 2 vCPU + 4 GiB = $0.00006/s, so a reel (about 2 minutes awake plus the
# 60 s cool-down) is about 1 cent; a few dozen renders a month is well under $1. Storage is cents.
#
# AFTER IT RUNS: the script prints the two app settings arion-api needs (RENDER_SERVER_URL and the
# Key Vault reference for RENDER_SERVER_KEY) and sets them when SET_ARION=1.
set -euo pipefail

SUB="${SUB:-d2de6026-5b49-4a3c-aaa7-0851486bae6e}"   # IADM - Prod
LOC="${LOC:-centralus}"
RG="${RG:-rg-render-prod}"
ST="${ST:-strenderidaprod}"
SHARE="${SHARE:-render}"
ENVN="${ENVN:-cae-render-prod}"
APP="${APP:-ca-render-prod}"
IMAGE="${IMAGE:-mcr.microsoft.com/playwright:v1.65.1-noble}"   # keep in step with package.json playwright-core
KV="${KV:-kv-IADM-prod}"
KV_SECRET="${KV_SECRET:-RENDER-SERVER-KEY}"
ALLOWED_PAGES="${ALLOWED_PAGES:-https://app.getida.ai/render/,https://portal.intelligentanalyticsdm.com/render/}"
ARION_APP="${ARION_APP:-app-arion-api-prod}"
ARION_RG="${ARION_RG:-rg-apps-prod}"
BUDGET_EMAIL="${BUDGET_EMAIL:-brandon.sheriff@intelligentanalyticsdm.com}"
RENDER_CHANNEL="${RENDER_CHANNEL:-}"
MODE="${1:-all}"

HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="${WORK:-$(mktemp -d)}"
if command -v cygpath >/dev/null 2>&1; then WORK="$(cygpath -m "$WORK")"; HERE="$(cygpath -m "$HERE")"; fi   # az on Windows needs Windows paths
export MSYS_NO_PATHCONV=1   # Git Bash: never rewrite /subscriptions/... or /mnt/... into Windows paths

say() { printf '\n== %s\n' "$*"; }

pack_and_upload() {
  say "pack the program (server.mjs + playwright-core) and upload it to the file share"
  rm -rf "$WORK/pack" && mkdir -p "$WORK/pack/app"
  cp "$HERE/server.mjs" "$HERE/package.json" "$WORK/pack/app/"
  (cd "$WORK/pack/app" && npm install --omit=dev --no-audit --no-fund --ignore-scripts >/dev/null)
  (cd "$WORK/pack" && tar -czf render-runtime.tgz app)
  local key
  key="$(az storage account keys list --subscription "$SUB" -g "$RG" -n "$ST" --query '[0].value' -o tsv)"
  az storage directory create --account-name "$ST" --account-key "$key" --share-name "$SHARE" --name runtime -o none
  az storage file upload --account-name "$ST" --account-key "$key" --share-name "$SHARE" \
    --source "$WORK/pack/render-runtime.tgz" --path runtime/render-runtime.tgz -o none
  ls -l "$WORK/pack/render-runtime.tgz" | awk '{print "uploaded runtime/render-runtime.tgz, " $5 " bytes"}'
}

app_yaml() {
  # $1 = the shared secret value, $2 = comma list of allowed caller IPs (may be empty)
  local ipRules=""
  if [ -n "${2:-}" ]; then
    ipRules="      ipSecurityRestrictions:"
    local i=0
    for ip in ${2//,/ }; do
      i=$((i + 1))
      ipRules="$ipRules
      - name: arion-$i
        action: Allow
        ipAddressRange: $ip/32"
    done
  fi
  cat <<YAML
location: $LOC
tags:
  purpose: render
properties:
  environmentId: /subscriptions/$SUB/resourceGroups/$RG/providers/Microsoft.App/managedEnvironments/$ENVN
  workloadProfileName: Consumption
  configuration:
    activeRevisionsMode: Single
    secrets:
    - name: render-key
      value: "$1"
    ingress:
      external: true
      targetPort: 8080
      transport: auto
      allowInsecure: false
$ipRules
  template:
    revisionSuffix: r$(date -u +%m%d%H%M%S)
    containers:
    - name: render
      image: $IMAGE
      command: ["/bin/sh", "-c"]
      args: ["mkdir -p /opt/render && tar -xzf /mnt/render/runtime/render-runtime.tgz -C /opt/render && cd /opt/render/app && exec node server.mjs"]
      env:
      - name: PORT
        value: "8080"
      - name: RENDER_KEY
        secretRef: render-key
      - name: RENDER_ALLOWED_PAGES
        value: "$ALLOWED_PAGES"
      - name: RENDER_CHANNEL
        value: "$RENDER_CHANNEL"
      resources:
        cpu: 2.0
        memory: 4Gi
      volumeMounts:
      - volumeName: render
        mountPath: /mnt/render
    scale:
      minReplicas: 0
      maxReplicas: 1
      cooldownPeriod: 60
      pollingInterval: 15
      rules:
      - name: http
        http:
          metadata:
            concurrentRequests: "1"
    volumes:
    - name: render
      storageName: render
      storageType: AzureFile
YAML
}

deploy_app() {
  say "the Container App (a new revision each run)"
  local secret ips
  secret="$(az keyvault secret show --vault-name "$KV" -n "$KV_SECRET" --query value -o tsv)"
  if [ "${OPEN_INGRESS:-0}" = "1" ]; then ips=""; else
    ips="$(az webapp show --subscription "$SUB" -g "$ARION_RG" -n "$ARION_APP" --query possibleOutboundIpAddresses -o tsv)${EXTRA_IPS:+,$EXTRA_IPS}"
  fi
  app_yaml "$secret" "$ips" > "$WORK/app.yaml"
  if az containerapp show --subscription "$SUB" -g "$RG" -n "$APP" -o none 2>/dev/null; then
    az containerapp update --subscription "$SUB" -g "$RG" -n "$APP" --yaml "$WORK/app.yaml" -o none
  else
    az containerapp create --subscription "$SUB" -g "$RG" -n "$APP" --yaml "$WORK/app.yaml" -o none
  fi
  rm -f "$WORK/app.yaml"   # it held the secret
  FQDN="$(az containerapp show --subscription "$SUB" -g "$RG" -n "$APP" --query properties.configuration.ingress.fqdn -o tsv)"
  echo "render server: https://$FQDN"
  # The callers allowed in must have been applied (20 Nov: a mis-indented block was silently ignored and the app was open to any address).
  if [ "${OPEN_INGRESS:-0}" != "1" ]; then
    local n
    n="$(az containerapp show --subscription "$SUB" -g "$RG" -n "$APP" --query 'length(properties.configuration.ingress.ipSecurityRestrictions || `[]`)' -o tsv)"
    if [ "${n:-0}" -lt 1 ]; then echo "STOP: no caller address rule is on the app; it is reachable from any address (the secret still guards it). Fix before use." >&2; exit 1; fi
    echo "callers allowed: $n arion-api addresses only"
  fi
}

if [ "$MODE" = "code" ]; then pack_and_upload; deploy_app; exit 0; fi

say "resource group $RG ($LOC)"
az group create --subscription "$SUB" -n "$RG" -l "$LOC" --tags purpose=render -o none

say "storage $ST + file share $SHARE"
az storage account create --subscription "$SUB" -g "$RG" -n "$ST" -l "$LOC" --sku Standard_LRS --kind StorageV2 \
  --min-tls-version TLS1_2 --allow-blob-public-access false --tags purpose=render -o none
az storage share-rm create --subscription "$SUB" -g "$RG" --storage-account "$ST" -n "$SHARE" --quota 1 --enabled-protocols SMB -o none

say "the shared secret in $KV (made once)"
if ! az keyvault secret show --vault-name "$KV" -n "$KV_SECRET" --query id -o tsv >/dev/null 2>&1; then
  az keyvault secret set --vault-name "$KV" -n "$KV_SECRET" --value "$(node -e "process.stdout.write(require('crypto').randomBytes(36).toString('base64url'))")" \
    --description "arion-api -> render server (rg-render-prod) shared secret" --query id -o tsv
fi

pack_and_upload

say "Container Apps environment $ENVN (Consumption, no Log Analytics)"
if ! az containerapp env show --subscription "$SUB" -g "$RG" -n "$ENVN" -o none 2>/dev/null; then
  az containerapp env create --subscription "$SUB" -g "$RG" -n "$ENVN" -l "$LOC" --logs-destination none \
    --enable-workload-profiles true --tags purpose=render -o none
fi
STKEY="$(az storage account keys list --subscription "$SUB" -g "$RG" -n "$ST" --query '[0].value' -o tsv)"
az containerapp env storage set --subscription "$SUB" -g "$RG" -n "$ENVN" --storage-name render --storage-type AzureFile \
  --azure-file-account-name "$ST" --azure-file-account-key "$STKEY" --azure-file-share-name "$SHARE" --access-mode ReadOnly -o none

deploy_app

say "budget-render: \$15 a month, emails at \$5 / \$10 / \$15"
START="$(date -u +%Y-%m-01T00:00:00Z)"
cat > "$WORK/budget.json" <<JSON
{ "properties": { "category": "Cost", "amount": 15, "timeGrain": "Monthly",
  "timePeriod": { "startDate": "$START", "endDate": "2036-11-01T00:00:00Z" },
  "notifications": {
    "actual_5":  { "enabled": true, "operator": "GreaterThanOrEqualTo", "threshold": 33.34, "thresholdType": "Actual", "contactEmails": ["$BUDGET_EMAIL"] },
    "actual_10": { "enabled": true, "operator": "GreaterThanOrEqualTo", "threshold": 66.67, "thresholdType": "Actual", "contactEmails": ["$BUDGET_EMAIL"] },
    "actual_15": { "enabled": true, "operator": "GreaterThanOrEqualTo", "threshold": 100,   "thresholdType": "Actual", "contactEmails": ["$BUDGET_EMAIL"] },
    "forecast_over_15": { "enabled": true, "operator": "GreaterThan", "threshold": 100, "thresholdType": "Forecasted", "contactEmails": ["$BUDGET_EMAIL"] }
  } } }
JSON
az rest --method put --url "https://management.azure.com/subscriptions/$SUB/resourceGroups/$RG/providers/Microsoft.Consumption/budgets/budget-render?api-version=2023-11-01" \
  --body "@$WORK/budget.json" --query name -o tsv

say "arion-api app settings"
echo "RENDER_SERVER_URL=https://$FQDN"
echo "RENDER_SERVER_KEY=@Microsoft.KeyVault(VaultName=$KV;SecretName=$KV_SECRET)"
if [ "${SET_ARION:-0}" = "1" ]; then
  az webapp config appsettings set --subscription "$SUB" -g "$ARION_RG" -n "$ARION_APP" --settings \
    "RENDER_SERVER_URL=https://$FQDN" "RENDER_SERVER_KEY=@Microsoft.KeyVault(VaultName=$KV;SecretName=$KV_SECRET)" -o none
  echo "set on $ARION_APP (the app restarts)"
fi
