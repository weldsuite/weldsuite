{{- define "weldsuite.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "weldsuite.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{- define "weldsuite.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{ include "weldsuite.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: weldsuite
{{- end }}

{{- define "weldsuite.selectorLabels" -}}
app.kubernetes.io/name: {{ include "weldsuite.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: api
{{- end }}

{{- define "weldsuite.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "weldsuite.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{- define "weldsuite.secretName" -}}
{{- default (include "weldsuite.fullname" .) .Values.secret.existingSecret }}
{{- end }}

{{/*
The environment of every container that runs the binary: the server, the
cron jobs and the migration Job read the same settings
(rust/bins/weldsuite/src/config.rs). Without the bundled dependencies'
settings, which weldsuite.env adds.
*/}}
{{- define "weldsuite.envBase" -}}
- name: PORT
  value: "8080"
{{- /* What /version reports: the chart release and the image it installs.
The release is also what `weldsuite migrate` checks and records
(install.release) and what /health and /config.json call the version. It is
the chart's version: a release chart's appVersion is the same X.Y.Z, while a
main build's chart is X.Y.Z-main.N (which EU production's watch reads from
/version) with the image tag sha-<commit> as appVersion. */}}
- name: WELDSUITE_RELEASE
  value: {{ .Chart.Version | quote }}
- name: WELDSUITE_BUILD
  value: {{ .Values.image.tag | default .Chart.AppVersion | quote }}
- name: ENVIRONMENT
  value: {{ .Values.config.environment | quote }}
- name: LOG_FORMAT
  value: {{ .Values.config.logFormat | quote }}
- name: RUST_LOG
  value: {{ .Values.config.logLevel | quote }}
- name: PERMISSIONS_APP_ENFORCE
  value: {{ .Values.config.permissionsAppEnforce | toString | quote }}
- name: TRUSTED_PROXIES
  value: {{ .Values.config.trustedProxies | default 1 | toString | quote }}
{{- if .Values.consume.enabled }}
{{- /* WeldReach's send sweep queues on NATS for the consume role's reach-send subscriber. */}}
- name: REACH_SEND_QUEUE
  value: "nats"
{{- /* And the warmup dispatch for its reach-warmup-send / -engage subscribers. */}}
- name: REACH_WARMUP_QUEUE
  value: "nats"
{{- /* WeldBound's campaign send sweep, for the consume role's bound-send subscriber. */}}
- name: BOUND_SEND_QUEUE
  value: "nats"
{{- end }}
{{- with .Values.config.edition }}
{{- if not (has . (list "eu" "self-hosted")) }}
{{- fail "config.edition must be eu or self-hosted" }}
{{- end }}
- name: EDITION
  value: {{ . | quote }}
{{- end }}
{{- /* config.panel.platformToken joins only when set, so values that leave it
       empty work with a server that doesn't know the name yet. */}}
{{- $publicEnv := deepCopy (.Values.config.publicEnv | default dict) }}
{{- with (.Values.config.panel | default dict).platformToken }}
{{- $_ := set $publicEnv "VITE_WELDPANEL_TOKEN" . }}
{{- end }}
{{- /* While the meet portal runs, the platform's meeting links point at it
       (VITE_MEETING_PORTAL_URL), unless config.publicEnv names another
       address. Off, guests join on the platform after signing in. */}}
{{- if and .Values.meetPortal.enabled .Values.meetPortal.publicUrl (not (get $publicEnv "VITE_MEETING_PORTAL_URL")) }}
{{- $_ := set $publicEnv "VITE_MEETING_PORTAL_URL" .Values.meetPortal.publicUrl }}
{{- end }}
{{- /* While the booking portal runs, the platform's booking page links point
       at it (VITE_BOOKING_PORTAL_URL), unless config.publicEnv names another
       address. Off, the platform says guests can't open booking links. */}}
{{- if and .Values.bookingPortal.enabled .Values.bookingPortal.publicUrl (not (get $publicEnv "VITE_BOOKING_PORTAL_URL")) }}
{{- $_ := set $publicEnv "VITE_BOOKING_PORTAL_URL" .Values.bookingPortal.publicUrl }}
{{- end }}
{{- with $publicEnv }}
- name: PUBLIC_ENV
  value: {{ toJson . | quote }}
{{- end }}
{{- with (.Values.config.mobile | default dict).minVersions }}
- name: MOBILE_MIN_VERSIONS
  value: {{ toJson . | quote }}
{{- end }}
{{- with .Values.config.video }}
{{- if eq (.provider | default "") "livekit" }}
- name: VIDEO_PROVIDER
  value: "livekit"
- name: LIVEKIT_URL
  value: {{ required "config.video.livekit.url is required with config.video.provider livekit" .livekit.url | quote }}
{{- with .livekit.apiUrl }}
- name: LIVEKIT_API_URL
  value: {{ . | quote }}
{{- end }}
{{- with .livekit.tokenTtlSeconds }}
- name: LIVEKIT_TOKEN_TTL_SECONDS
  value: {{ . | toString | quote }}
{{- end }}
{{- else if .provider }}
{{- if ne .provider "realtimekit" }}
{{- fail "config.video.provider must be livekit or realtimekit" }}
{{- end }}
- name: VIDEO_PROVIDER
  value: "realtimekit"
{{- end }}
{{- end }}
{{- with (.Values.config.telephony | default dict).sipOutboundTrunkId }}
- name: LIVEKIT_SIP_OUTBOUND_TRUNK_ID
  value: {{ . | toString | quote }}
{{- end }}
{{- if (.Values.config.telephony | default dict).recordCalls }}
- name: LIVEKIT_EGRESS_ENABLED
  value: "true"
{{- end }}
{{- /* Inbound calls: only with the call worker, which needs both ids. CALL_WORKER_SECRET comes from the Secret (generatedSecretKeys). */}}
{{- if include "weldsuite.callWorker.enabled" . }}
{{- with (.Values.config.telephony | default dict).sipInboundTrunkId }}
- name: LIVEKIT_SIP_INBOUND_TRUNK_ID
  value: {{ . | toString | quote }}
{{- end }}
{{- with (.Values.config.telephony | default dict).sipDispatchRuleId }}
- name: LIVEKIT_SIP_DISPATCH_RULE_ID
  value: {{ . | toString | quote }}
{{- end }}
- name: CALL_WORKER_URL
  value: {{ printf "http://%s.%s.svc:8090" (include "weldsuite.callWorker.fullname" .) .Release.Namespace | quote }}
{{- /* The server's own Service, as the worker reaches it: the recorded greetings it fetches are at this address. */}}
- name: CALL_SERVER_URL
  value: {{ printf "http://%s.%s.svc:%v" (include "weldsuite.fullname" .) .Release.Namespace .Values.service.port | quote }}
{{- if (.Values.config.telephony | default dict).voiceAgents }}
- name: CALL_VOICE_AGENT_ENABLED
  value: "true"
{{- end }}
{{- end }}
{{- with (.Values.config.telephony | default dict).didww }}
{{- with .callbackBaseUrl }}
- name: DIDWW_CALLBACK_BASE_URL
  value: {{ . | toString | quote }}
{{- end }}
{{- with .inboundTrunkId }}
- name: DIDWW_INBOUND_TRUNK_ID
  value: {{ . | toString | quote }}
{{- end }}
{{- with .capacityGroupId }}
- name: DIDWW_CAPACITY_GROUP_ID
  value: {{ . | toString | quote }}
{{- end }}
{{- with .apiBaseUrl }}
- name: DIDWW_API_BASE_URL
  value: {{ . | toString | quote }}
{{- end }}
{{- with .authUrl }}
- name: DIDWW_AUTH_URL
  value: {{ . | toString | quote }}
{{- end }}
{{- with (.sms | default dict).sender }}
- name: DIDWW_SMS_SENDER
  value: {{ . | toString | quote }}
{{- end }}
{{- with (.sms | default dict).freeCodesPerDay }}
- name: FREE_PHONE_CODES_PER_DAY
  value: {{ int . | quote }}
{{- end }}
{{- if .freeWithoutPhone }}
- name: FREE_WITHOUT_PHONE
  value: "true"
{{- end }}
{{- end }}
{{- with .Values.config.auth }}
{{- if and .provider (ne .provider "oidc") }}
{{- fail "config.auth.provider: sign-in is OIDC only (Clerk sign-in was removed with the Global edition); drop the key" }}
{{- end }}
- name: OIDC_ISSUER
  value: {{ required "config.auth.oidc.issuer is required: sign-in is OIDC only" .oidc.issuer | quote }}
- name: OIDC_AUDIENCE
  value: {{ required "config.auth.oidc.audience is required: sign-in is OIDC only" .oidc.audience | toString | quote }}
- name: OIDC_ORG_CLAIM
  value: {{ .oidc.orgClaim | quote }}
{{- with .oidc.jwksUrl }}
- name: OIDC_JWKS_URL
  value: {{ . | quote }}
{{- end }}
{{- with .oidc.webClientId }}
- name: OIDC_WEB_CLIENT_ID
  value: {{ . | toString | quote }}
{{- end }}
{{- with .oidc.mobileClientId }}
- name: OIDC_MOBILE_CLIENT_ID
  value: {{ . | toString | quote }}
{{- end }}
{{- with .oidc.desktopClientId }}
- name: OIDC_DESKTOP_CLIENT_ID
  value: {{ . | toString | quote }}
{{- end }}
{{- with .oidc.extensionClientId }}
- name: OIDC_EXTENSION_CLIENT_ID
  value: {{ . | toString | quote }}
{{- end }}
{{- $weldid := eq ($.Values.config.identity.provider | default "") "weldid" }}
{{- $byo := eq ($.Values.config.identity.provider | default "") "oidc" }}
{{- with .oidc.signIn }}
{{- if and (eq . "platform") $weldid }}
{{- fail "config.auth.oidc.signIn platform is Zitadel's login API; WeldID (config.identity.provider weldid) shows its own sign-in screens" }}
{{- end }}
{{- if and (eq . "platform") $byo }}
{{- fail "config.auth.oidc.signIn platform is Zitadel's login API; a customer's own provider (config.identity.provider oidc) shows its own sign-in screens" }}
{{- end }}
{{- if and (eq . "platform") (not $.Values.config.identity.zitadel.apiUrl) }}
{{- fail "config.auth.oidc.signIn platform needs config.identity.zitadel.apiUrl" }}
{{- end }}
- name: OIDC_SIGN_IN
  value: {{ . | quote }}
{{- end }}
{{- $source := .oidc.workspaceSource | default (ternary "header" "" (or $weldid $byo)) }}
{{- if $source }}
{{- if not (has $source (list "claim" "header")) }}
{{- fail "config.auth.oidc.workspaceSource must be claim or header" }}
{{- end }}
{{- if and $weldid (eq $source "claim") }}
{{- fail "config.identity.provider weldid needs config.auth.oidc.workspaceSource header: WeldID's tokens name no workspace" }}
{{- end }}
{{- if and $byo (eq $source "claim") }}
{{- fail "config.identity.provider oidc needs config.auth.oidc.workspaceSource header: WeldSuite keeps the memberships" }}
{{- end }}
- name: OIDC_WORKSPACE_SOURCE
  value: {{ $source | quote }}
{{- end }}
{{- with .oidc.scopes }}
{{- if not (has "openid" .) }}
{{- fail "config.auth.oidc.scopes must include openid" }}
{{- end }}
- name: OIDC_SCOPES
  value: {{ join " " . | quote }}
{{- end }}
{{- with .oidc.audienceScope }}
- name: OIDC_AUDIENCE_SCOPE
  value: {{ . | quote }}
{{- end }}
{{- with .oidc.organizationScope }}
- name: OIDC_ORGANIZATION_SCOPE
  value: {{ . | quote }}
{{- end }}
{{- with .oidc.accountUrl }}
- name: OIDC_ACCOUNT_URL
  value: {{ . | quote }}
{{- end }}
{{- end }}
- name: DATABASE_MASTER_MAX_CONNECTIONS
  value: {{ .Values.config.masterMaxConnections | quote }}
- name: TENANT_POOL_MAX_CONNECTIONS
  value: {{ .Values.config.tenantPoolMaxConnections | quote }}
- name: TENANT_POOLS_MAX
  value: {{ .Values.config.tenantPoolsMax | quote }}
- name: WORKSPACE_CACHE_TTL_SECONDS
  value: {{ .Values.config.workspaceCacheTtlSeconds | quote }}
- name: SHUTDOWN_DELAY_SECONDS
  value: {{ .Values.config.shutdownDelaySeconds | quote }}
- name: FEATURE_FLAGS
  value: {{ .Values.config.featureFlags | quote }}
- name: FEATURE_FLAGS_REFRESH_SECONDS
  value: {{ .Values.config.featureFlagsRefreshSeconds | quote }}
- name: VALKEY_CACHE_PREFIX
  value: {{ .Values.config.valkey.cachePrefix | quote }}
- name: VALKEY_REALTIME_PREFIX
  value: {{ .Values.config.valkey.realtimePrefix | quote }}
- name: NATS_ENTITY_EVENTS_STREAM
  value: {{ .Values.config.nats.entityEventsStream | quote }}
- name: NATS_ENTITY_EVENTS_SUBJECT
  value: {{ .Values.config.nats.entityEventsSubject | quote }}
- name: NATS_ENSURE_STREAMS
  value: {{ or .Values.config.nats.ensureStreams .Values.bundle.nats | toString | quote }}
{{- with .Values.config.files }}
{{- if and .endpoint (not $.Values.bundle.objectStorage) }}
- name: S3_ENDPOINT
  value: {{ .endpoint | quote }}
- name: S3_REGION
  value: {{ .region | quote }}
- name: S3_BUCKET_PRIVATE
  value: {{ required "config.files.privateBucket is required with config.files.endpoint" .privateBucket | quote }}
{{- if .publicBucket }}
- name: S3_BUCKET_PUBLIC
  value: {{ .publicBucket | quote }}
{{- if not .publicUrl }}
{{- /* A public bucket with no public endpoint of its own: this server serves it, as it does the bundled store's. */}}
- name: S3_PUBLIC_VIA_SERVER
  value: "true"
{{- end }}
{{- end }}
- name: S3_FORCE_PATH_STYLE
  value: {{ .forcePathStyle | toString | quote }}
{{- end }}
{{- end }}
{{- with include "weldsuite.files.publicUrl" . }}
{{- /* R2_PUBLIC_URL is the workers' name for it, which the modules read (chat attachments, inbound mail, …). */}}
- name: S3_PUBLIC_URL
  value: {{ . | quote }}
- name: R2_PUBLIC_URL
  value: {{ . | quote }}
{{- end }}
{{- if and .Values.config.panel.bucket (not .Values.bundle.objectStorage) }}
{{- if not .Values.config.files.endpoint }}
{{- fail "config.panel.bucket needs config.files.endpoint: the panel bucket is on the same object store" }}
{{- end }}
- name: S3_BUCKET_PANEL
  value: {{ .Values.config.panel.bucket | quote }}
{{- end }}
- name: NATS_PANEL_EVENTS_MAX_AGE_DAYS
  value: {{ .Values.config.panel.eventsMaxAgeDays | quote }}
{{- with .Values.config.panel.query }}
{{- with .concurrency }}
- name: PANEL_QUERY_CONCURRENCY
  value: {{ . | quote }}
{{- end }}
{{- with .memoryMb }}
- name: PANEL_QUERY_MEMORY_MB
  value: {{ . | quote }}
{{- end }}
{{- with .timeoutSeconds }}
- name: PANEL_QUERY_TIMEOUT_SECONDS
  value: {{ . | quote }}
{{- end }}
{{- with .targetPartitions }}
- name: PANEL_QUERY_TARGET_PARTITIONS
  value: {{ . | quote }}
{{- end }}
{{- end }}
{{- include "weldsuite.panelDomainsEnv" . }}
{{- include "weldsuite.storefrontEnv" . }}
{{- include "weldsuite.formsDomainsEnv" . }}
{{- include "weldsuite.domainForwardingEnv" . }}
{{- with .Values.config.jobs }}
{{- $ingressUrl := include "weldsuite.restate.ingressUrl" $ }}
{{- $adminUrl := include "weldsuite.restate.adminUrl" $ }}
{{- if $ingressUrl }}
- name: RESTATE_INGRESS_URL
  value: {{ $ingressUrl | quote }}
- name: JOBS_PORT
  value: {{ .port | quote }}
{{- if $adminUrl }}
- name: RESTATE_ADMIN_URL
  value: {{ $adminUrl | quote }}
- name: RESTATE_DEPLOYMENT_URI
  value: {{ printf "http://%s-jobs.%s.svc:%v" (include "weldsuite.fullname" $) $.Release.Namespace .port | quote }}
{{- end }}
{{- end }}
{{- end }}
{{- if .Values.collabRooms.enabled }}
- name: COLLAB_ROOMS_URLS
  value: {{ include "weldsuite.collabRooms.urls" . | quote }}
{{- end }}
{{- with include "weldsuite.mail.from" . }}
- name: SYSTEM_EMAIL_FROM
  value: {{ . | quote }}
{{- end }}
{{- with (.Values.config.cors).extraOrigins }}
- name: CORS_ALLOWED_ORIGINS
  value: {{ join "," . | quote }}
{{- end }}
{{- with .Values.config.mail.freeAddressDomain }}
- name: WELDMAIL_DOMAIN
  value: {{ . | quote }}
{{- end }}
{{- with .Values.config.mail.personalAddressDomain }}
- name: WELDMAIL_PERSONAL_DOMAIN
  value: {{ . | quote }}
{{- end }}
{{- with .Values.config.mail.personalAddressesPerDay }}
- name: WELDMAIL_PERSONAL_PER_DAY
  value: {{ int . | quote }}
{{- end }}
{{- with .Values.config.mail.dmarcReportsAddress }}
- name: MAIL_DMARC_REPORTS_ADDRESS
  value: {{ . | quote }}
{{- end }}
{{- with .Values.config.mail.dmarcOperatorDomains }}
- name: MAIL_DMARC_OPERATOR_DOMAINS
  value: {{ . | quote }}
{{- end }}
{{- with .Values.config.flow.projectPortalUrl }}
- name: PROJECT_PORTAL_URL
  value: {{ . | quote }}
{{- end }}
{{- with (.Values.config.credits | default dict).mollie }}
{{- with .webhookUrl }}
- name: MOLLIE_WEBHOOK_URL
  value: {{ . | quote }}
{{- end }}
{{- with .redirectUrl }}
- name: MOLLIE_REDIRECT_URL
  value: {{ . | quote }}
{{- end }}
{{- end }}
{{- with (.Values.config.billing | default dict) }}
{{- if eq (.provider | default "") "mollie" }}
- name: BILLING_PROVIDER
  value: "mollie"
{{- with .issuerWorkspaceId }}
- name: BILLING_ISSUER_WORKSPACE_ID
  value: {{ . | quote }}
{{- end }}
{{- with .issuerEntityId }}
- name: BILLING_ISSUER_ENTITY_ID
  value: {{ . | quote }}
{{- end }}
{{- with .sellerCountry }}
- name: BILLING_SELLER_COUNTRY
  value: {{ . | quote }}
{{- end }}
{{- with .ossRegistered }}
- name: BILLING_OSS_REGISTERED
  value: {{ . | quote }}
{{- end }}
{{- with .graceDays }}
- name: BILLING_GRACE_DAYS
  value: {{ . | quote }}
{{- end }}
{{- with .renewalNoticeDays }}
- name: BILLING_RENEWAL_NOTICE_DAYS
  value: {{ . | quote }}
{{- end }}
{{- with .consumerContact }}
- name: BILLING_CONSUMER_CONTACT
  value: {{ . | quote }}
{{- end }}
{{- with .consumerTermsUrl }}
- name: BILLING_CONSUMER_TERMS_URL
  value: {{ . | quote }}
{{- end }}
{{- with .returnUrl }}
- name: BILLING_RETURN_URL
  value: {{ . | quote }}
{{- end }}
{{- end }}
{{- with .walletRules }}
{{- if not (has . (list "shadow" "live")) }}
{{- fail "config.billing.walletRules must be shadow or live" }}
{{- end }}
- name: WALLET_RULES
  value: {{ . | quote }}
{{- end }}
{{- with .metersEnforce }}
{{- if not (regexMatch "^(true|false|[a-z_]+(,[a-z_]+)*)$" (toString .)) }}
{{- fail "config.billing.metersEnforce must be true, false or a comma-separated list of meter keys" }}
{{- end }}
- name: METERS_ENFORCE
  value: {{ . | toString | quote }}
{{- end }}
{{- with .countsEnforce }}
{{- if not (regexMatch "^(true|false|[a-z_]+(,[a-z_]+)*)$" (toString .)) }}
{{- fail "config.billing.countsEnforce must be true, false or a comma-separated list of count keys" }}
{{- end }}
- name: COUNTS_ENFORCE
  value: {{ . | toString | quote }}
{{- end }}
{{- if not (kindIs "bool" (.unusedFreeDeletion | default false)) }}
{{- fail "config.billing.unusedFreeDeletion must be true or false" }}
{{- end }}
{{- if .unusedFreeDeletion }}
- name: UNUSED_FREE_DELETION
  value: "true"
{{- end }}
{{- with .storefrontFee }}
{{- if not (has . (list "off" "shadow" "live")) }}
{{- fail "config.billing.storefrontFee must be off, shadow or live" }}
{{- end }}
- name: STOREFRONT_FEE
  value: {{ . | quote }}
{{- end }}
{{- end }}
{{- with include "weldsuite.portalUrl" (dict "url" .Values.config.sign.portalUrl "portal" .Values.signPortal) }}
- name: SIGN_PORTAL_URL
  value: {{ . | quote }}
{{- end }}
{{- with .Values.config.host }}
{{- with .nameservers }}
- name: WELDHOST_NAMESERVERS
  value: {{ join "," . | quote }}
{{- end }}
{{- end }}
{{- with include "weldsuite.portalUrl" (dict "url" .Values.config.forms.portalUrl "portal" .Values.formsPortal) }}
- name: FORMS_PORTAL_URL
  value: {{ . | quote }}
{{- end }}
{{- with .Values.config.forms.botCheckProvider }}
- name: BOT_CHECK_PROVIDER
  value: {{ . | quote }}
{{- end }}
{{- with .Values.config.forms.turnstileSiteKey }}
- name: TURNSTILE_SITE_KEY
  value: {{ . | quote }}
{{- end }}
{{- with .Values.config.identity }}
{{- $provider := .provider | default "" }}
{{- if eq $provider "weldid" }}
- name: IDENTITY_PROVIDER
  value: "weldid"
- name: WELDID_ADMIN_URL
  value: {{ required "config.identity.weldid.adminUrl is required with config.identity.provider weldid" .weldid.adminUrl | quote }}
- name: WELDID_CLIENT_ID
  value: {{ required "config.identity.weldid.clientId is required with config.identity.provider weldid" .weldid.clientId | toString | quote }}
{{- else if eq $provider "oidc" }}
- name: IDENTITY_PROVIDER
  value: "oidc"
{{- with .oidc.emailVerifiedClaim }}
- name: OIDC_EMAIL_VERIFIED_CLAIM
  value: {{ . | quote }}
{{- end }}
{{- else if eq $provider "zitadel" }}
{{- if not .zitadel.apiUrl }}
{{- fail "config.identity.provider zitadel needs config.identity.zitadel.apiUrl" }}
{{- end }}
- name: IDENTITY_PROVIDER
  value: "zitadel"
{{- else if $provider }}
{{- fail "config.identity.provider must be zitadel, weldid or oidc" }}
{{- end }}
{{- end }}
{{- with .Values.config.identity.zitadel }}
{{- if and .apiUrl (not (has ($.Values.config.identity.provider | default "") (list "weldid" "oidc"))) }}
- name: ZITADEL_API_URL
  value: {{ .apiUrl | quote }}
- name: ZITADEL_PROJECT_ID
  value: {{ required "config.identity.zitadel.projectId is required with config.identity.zitadel.apiUrl" .projectId | toString | quote }}
{{- with .host }}
- name: ZITADEL_HOST
  value: {{ . | quote }}
{{- end }}
{{- with .inviteUrlTemplate }}
- name: ZITADEL_INVITE_URL_TEMPLATE
  value: {{ . | quote }}
{{- end }}
{{- end }}
{{- end }}
{{- with .Values.config.tenants.region }}
- name: TENANT_REGION
  value: {{ . | quote }}
{{- end }}
- name: FIELD_ENCRYPTION_AAD_WRITES
  value: {{ .Values.config.aadWrites | toString | quote }}
{{- include "weldsuite.aiEnv" . }}
{{- include "weldsuite.sandboxEnv" . }}
{{- include "weldsuite.scannerEnv" . }}
{{- include "weldsuite.publicUrlEnv" . }}
{{- with .Values.config.extraEnv }}
{{- toYaml . | nindent 0 }}
{{- end }}
{{- end }}

{{- /*
The environment of the server, the consume role and the cron jobs:
weldsuite.envBase plus the bundled dependencies' settings (weldsuite.bundleEnv),
which read the generated Secret. The migration hook Job takes envBase alone:
it runs before that Secret (or a key a newly enabled bundle adds to it)
exists, and needs only the databases.
*/}}
{{- define "weldsuite.env" -}}
{{- include "weldsuite.envBase" . }}
{{- include "weldsuite.bundleEnv" . }}
{{- /* The install's licence (ADR OPS-028) from the operator's Secret; unset, the one `weldsuite licence apply` stored. */}}
{{- with (.Values.licence).existingSecret }}
- name: WELDSUITE_LICENCE
  valueFrom:
    secretKeyRef:
      name: {{ . | quote }}
      key: {{ $.Values.licence.key | default "WELDSUITE_LICENCE" | quote }}
{{- end }}
{{- /* WeldBooks e-mails invoices and quotes with a link to the pay portal (BOOKS-014); the server needs its address. Only while the portal runs: a link to a portal that is off leads nowhere, and without the address the platform leaves the link out. */}}
{{- if .Values.payPortal.enabled }}
{{- with .Values.payPortal.publicUrl }}
- name: PAY_PORTAL_PUBLIC_URL
  value: {{ . | quote }}
{{- end }}
{{- end }}
{{- /* WeldSlides' join links and QR codes point at the present portal; the server needs its address. */}}
{{- with .Values.presentPortal.publicUrl }}
- name: PRESENT_PORTAL_PUBLIC_URL
  value: {{ . | quote }}
{{- end }}
{{- /* WeldMeet's invitation links send guests to the meet portal. Only while it runs: without the address they join on the platform after signing in. */}}
{{- if .Values.meetPortal.enabled }}
{{- with .Values.meetPortal.publicUrl }}
- name: MEETING_PORTAL_URL
  value: {{ . | quote }}
{{- end }}
{{- end }}
{{- /* WeldCalendar's booking emails carry cancel and reschedule links into the booking portal. Only while it runs: without the address the emails leave the links out. */}}
{{- if .Values.bookingPortal.enabled }}
{{- with .Values.bookingPortal.publicUrl }}
- name: BOOKING_PORTAL_URL
  value: {{ . | quote }}
{{- end }}
{{- end }}
{{- /* WeldBound's link domain (the bound portal's host) and the key its link tokens are signed with: without both it refuses to send. */}}
{{- if .Values.boundPortal.enabled }}
- name: BOUND_LINK_DOMAIN
  value: {{ required "boundPortal.enabled needs boundPortal.host: the link domain (links.<domain>)" .Values.boundPortal.host | quote }}
- name: BOUND_LINK_KEY
  valueFrom:
    {{- include "weldsuite.secretKeyRef" (dict "root" . "key" "BOUND_LINK_KEY" "optional" true) | nindent 4 }}
{{- end }}
{{- /* WeldReach's link domain: with it, cold emails carry an unsubscribe link and the one-click header. */}}
{{- with .Values.reach.linkDomain }}
- name: REACH_LINK_DOMAIN
  value: {{ . | quote }}
{{- end }}
{{- end }}

{{- /*
config.ai as the AI_* settings (weldsuite_ai::config, ADR AI-012). The keys
come from the Secret. Only what is set is written, so the server's defaults
apply otherwise; it checks the combination at start.
*/}}
{{- define "weldsuite.aiEnv" -}}
{{- with .Values.config.ai }}
{{- with .defaultProvider }}
{{- if not (has . (list "mistral" "compat")) }}
{{- fail "config.ai.defaultProvider must be mistral, compat or empty (anthropic and openai are workspace opt-ins: config.ai.optIn)" }}
{{- end }}
- name: AI_DEFAULT_PROVIDER
  value: {{ . | quote }}
{{- end }}
{{- with (.mistral | default dict).baseUrl }}
- name: AI_MISTRAL_BASE_URL
  value: {{ . | quote }}
{{- end }}
{{- with (.anthropic | default dict).baseUrl }}
- name: AI_ANTHROPIC_BASE_URL
  value: {{ . | quote }}
{{- end }}
{{- with (.openai | default dict).baseUrl }}
- name: AI_OPENAI_BASE_URL
  value: {{ . | quote }}
{{- end }}
{{- range $provider, $sources := (.optIn | default dict) }}
{{- $list := list }}
{{- if $sources.weldsuiteKey }}{{- $list = append $list "weldsuite" }}{{- end }}
{{- if $sources.ownKey }}{{- $list = append $list "own" }}{{- end }}
{{- if not (has $provider (list "anthropic" "openai")) }}
{{- fail (printf "config.ai.optIn.%s: only anthropic and openai are opt-in providers" $provider) }}
{{- end }}
{{- if $list }}
- name: {{ printf "AI_OPTIN_%s" (upper $provider) }}
  value: {{ join "," $list | quote }}
{{- end }}
{{- end }}
{{- with .openaiCompatible }}
{{- if .baseUrl }}
- name: AI_COMPAT_BASE_URL
  value: {{ .baseUrl | quote }}
- name: AI_COMPAT_MODEL
  value: {{ required "config.ai.openaiCompatible.model is required with config.ai.openaiCompatible.baseUrl" .model | quote }}
{{- with .region }}
{{- if not (has . (list "eu" "outside-eu")) }}
{{- fail "config.ai.openaiCompatible.region must be eu or outside-eu" }}
{{- end }}
- name: AI_COMPAT_REGION
  value: {{ . | quote }}
{{- end }}
{{- with .embedModel }}
- name: AI_COMPAT_EMBED_MODEL
  value: {{ . | quote }}
{{- end }}
{{- end }}
{{- end }}
{{- with .fallbackModel }}
- name: AI_FALLBACK_MODEL
  value: {{ . | quote }}
{{- end }}
- name: AI_CREDIT_GATE
  value: {{ .creditGate | default false | toString | quote }}
{{- with .billing }}
{{- if not (has . (list "credits" "display")) }}
{{- fail "config.ai.billing must be credits or display" }}
{{- end }}
- name: AI_BILLING
  value: {{ . | quote }}
{{- end }}
{{- with .workspaceConcurrency }}
- name: AI_WORKSPACE_CONCURRENCY
  value: {{ . | toString | quote }}
{{- end }}
{{- end }}
{{- end }}

{{- /*
sandbox and searxng as the SANDBOX_* settings and SEARXNG_URL
(weldsuite_sandbox::config, ADR AI-012 phase 5). SANDBOX_TOKEN_SECRET comes
from the Secret (generated with secret.generate).
*/}}
{{- define "weldsuite.sandboxEnv" -}}
{{- with .Values.sandbox }}
{{- if .enabled }}
- name: SANDBOX_ENABLED
  value: "true"
- name: SANDBOX_NAMESPACE
  value: {{ .namespace | quote }}
- name: SANDBOX_IMAGE
  value: {{ include "weldsuite.sandbox.image" $ | quote }}
{{- with .imagePullSecret }}
- name: SANDBOX_IMAGE_PULL_SECRET
  value: {{ . | quote }}
{{- end }}
- name: SANDBOX_RUNTIME_CLASS
  value: {{ .runtimeClass.name | default "none" | quote }}
- name: SANDBOX_CPU
  value: {{ .resources.cpu | toString | quote }}
- name: SANDBOX_CPU_REQUEST
  value: {{ .resources.cpuRequest | toString | quote }}
- name: SANDBOX_MEMORY
  value: {{ .resources.memory | toString | quote }}
- name: SANDBOX_DISK
  value: {{ .resources.disk | toString | quote }}
- name: SANDBOX_IDLE_TIMEOUT_SECONDS
  value: {{ .idleTimeoutSeconds | toString | quote }}
- name: SANDBOX_MAX_LIFETIME_SECONDS
  value: {{ .maxLifetimeSeconds | toString | quote }}
- name: SANDBOX_MAX_PER_WORKSPACE
  value: {{ .maxPerWorkspace | toString | quote }}
- name: SANDBOX_MAX_TOTAL
  value: {{ .maxTotal | toString | quote }}
- name: SANDBOX_DNS
  value: {{ join "," .dns | quote }}
{{- with .egressProbes }}
- name: SANDBOX_EGRESS_PROBES
  value: {{ join "," . | quote }}
{{- end }}
{{- with .nodeSelector }}
- name: SANDBOX_NODE_SELECTOR
  value: {{ toJson . | quote }}
{{- end }}
{{- with .tolerations }}
- name: SANDBOX_TOLERATIONS
  value: {{ toJson . | quote }}
{{- end }}
- name: SANDBOX_REQUIRE_ISOLATION
  value: {{ .requireIsolation | toString | quote }}
{{- if $.Values.searxng.enabled }}
- name: SEARXNG_URL
  value: {{ printf "http://%s.%s.svc:8080" (include "weldsuite.searxng.fullname" $) $.Release.Namespace | quote }}
{{- end }}
{{- end }}
{{- end }}
{{- end }}

{{- /*
WeldMerge security scanning (ADRs MERGE-007 and MERGE-008) as the
MERGE_SCANNER_* settings (weldsuite_sandbox::scanner_config) and
MERGE_VULNDB_URL. MERGE_SCANNER_TOKEN_SECRET, MERGE_SECRET_FINGERPRINT_KEY and
MERGE_VULNDB_TOKEN come from the Secret (generated with secret.generate).
*/}}
{{- define "weldsuite.scannerEnv" -}}
{{- with .Values.scanner }}
{{- if .enabled }}
- name: MERGE_SCANNER_IMAGE
  value: {{ include "weldsuite.scanner.image" $ | quote }}
- name: MERGE_SCANNER_NAMESPACE
  value: {{ .namespace | quote }}
{{- with .imagePullSecret }}
- name: MERGE_SCANNER_IMAGE_PULL_SECRET
  value: {{ . | quote }}
{{- end }}
- name: MERGE_SCANNER_RUNTIME_CLASS
  value: {{ .runtimeClass.name | default "none" | quote }}
- name: MERGE_SCANNER_CPU
  value: {{ .resources.cpu | toString | quote }}
- name: MERGE_SCANNER_CPU_REQUEST
  value: {{ .resources.cpuRequest | toString | quote }}
- name: MERGE_SCANNER_MEMORY
  value: {{ .resources.memory | toString | quote }}
- name: MERGE_SCANNER_DISK
  value: {{ .resources.disk | toString | quote }}
- name: MERGE_SCANNER_IDLE_TIMEOUT_SECONDS
  value: {{ .idleTimeoutSeconds | toString | quote }}
- name: MERGE_SCANNER_MAX_LIFETIME_SECONDS
  value: {{ .maxLifetimeSeconds | toString | quote }}
- name: MERGE_SCANNER_START_TIMEOUT_SECONDS
  value: {{ .startTimeoutSeconds | toString | quote }}
- name: MERGE_SCANNER_MAX_PER_WORKSPACE
  value: {{ .maxPerWorkspace | toString | quote }}
- name: MERGE_SCANNER_MAX_TOTAL
  value: {{ .maxTotal | toString | quote }}
{{- with .egressProbes }}
- name: MERGE_SCANNER_EGRESS_PROBES
  value: {{ join "," . | quote }}
{{- end }}
{{- with .nodeSelector }}
- name: MERGE_SCANNER_NODE_SELECTOR
  value: {{ toJson . | quote }}
{{- end }}
{{- with .tolerations }}
- name: MERGE_SCANNER_TOLERATIONS
  value: {{ toJson . | quote }}
{{- end }}
- name: MERGE_SCANNER_REQUIRE_ISOLATION
  value: {{ .requireIsolation | toString | quote }}
- name: MERGE_SCAN_MAX_ARCHIVE_BYTES
  value: {{ .limits.maxArchiveBytes | toString | quote }}
- name: MERGE_SCAN_MAX_EXTRACTED_BYTES
  value: {{ .limits.maxExtractedBytes | toString | quote }}
- name: MERGE_SCAN_MAX_FILES
  value: {{ .limits.maxFiles | toString | quote }}
- name: MERGE_VULNDB_URL
  value: {{ printf "http://%s.%s.svc:8080" (include "weldsuite.vulndb.fullname" $) $.Release.Namespace | quote }}
{{- end }}
{{- end }}
{{- end }}

{{- /*
WeldPanel's custom collector domains (ADR PANEL-014): "true" when
config.panel.customDomains is enabled and names its collector host; without
either the server has no provider and the domain routes answer 503.
*/}}
{{- define "weldsuite.panelDomains.enabled" -}}
{{- with .Values.config.panel.customDomains }}
{{- if and .enabled .collectorHost }}true{{ end }}
{{- end }}
{{- end }}

{{- /*
config.panel.customDomains as the PANEL_CUSTOM_DOMAINS and PANEL_DOMAINS_*
settings (weldsuite_panel::CertManagerSettings): the server's namespace and
Service, which the Ingresses it creates route to, the issuer and the class.
*/}}
{{- define "weldsuite.panelDomainsEnv" -}}
{{- if eq (include "weldsuite.panelDomains.enabled" .) "true" }}
{{- with .Values.config.panel.customDomains }}
- name: PANEL_CUSTOM_DOMAINS
  value: "cert-manager"
- name: PANEL_COLLECTOR_HOST
  value: {{ .collectorHost | quote }}
- name: PANEL_DOMAINS_NAMESPACE
  value: {{ $.Release.Namespace | quote }}
- name: PANEL_DOMAINS_SERVICE
  value: {{ include "weldsuite.fullname" $ | quote }}
- name: PANEL_DOMAINS_SERVICE_PORT
  value: "http"
{{- with (.ingressClassName | default $.Values.ingress.className) }}
- name: PANEL_DOMAINS_INGRESS_CLASS
  value: {{ . | quote }}
{{- end }}
- name: PANEL_DOMAINS_ISSUER
  value: {{ .issuerRef.name | quote }}
- name: PANEL_DOMAINS_ISSUER_KIND
  value: {{ .issuerRef.kind | quote }}
{{- with .dnsResolver }}
- name: PANEL_DNS_RESOLVER
  value: {{ . | quote }}
{{- end }}
{{- end }}
{{- end }}
{{- end }}

{{- /*
WeldCommerce's custom shop domains (storefront.customDomains): "true" when
the storefront is on and its custom domains are, with a CNAME target
(templates/storefront.yaml fails without one).
*/}}
{{- define "weldsuite.storefrontDomains.enabled" -}}
{{- if .Values.storefront.enabled }}
{{- with .Values.storefront.customDomains }}
{{- if and .enabled .cnameTarget }}true{{ end }}
{{- end }}
{{- end }}
{{- end }}

{{- /*
"true" when the server creates Certificates and Ingresses for customers' host
names of any kind: the custom-domains Role, RoleBinding and admission policy
(templates/custom-domains.yaml) and the service-account token.
*/}}
{{- define "weldsuite.customDomains.enabled" -}}
{{- if or (eq (include "weldsuite.panelDomains.enabled" .) "true") (eq (include "weldsuite.storefrontDomains.enabled" .) "true") (eq (include "weldsuite.formsDomains.enabled" .) "true") (eq (include "weldsuite.domainForwarding.enabled" .) "true") }}true{{ end }}
{{- end }}

{{- /*
WeldHost's domain forwarding (config.host.forwarding): "true" when it is on
with the ingress load balancer's addresses (templates/service.yaml fails
without them).
*/}}
{{- define "weldsuite.domainForwarding.enabled" -}}
{{- with .Values.config.host.forwarding }}
{{- if and .enabled .addresses }}true{{ end }}
{{- end }}
{{- end }}

{{- /*
WeldForms' custom form domains (formsPortal.customDomains): "true" when the
forms portal is on and its custom domains are, with a CNAME target
(templates/forms-portal.yaml fails without one).
*/}}
{{- define "weldsuite.formsDomains.enabled" -}}
{{- if .Values.formsPortal.enabled }}
{{- with .Values.formsPortal.customDomains }}
{{- if and .enabled .cnameTarget }}true{{ end }}
{{- end }}
{{- end }}
{{- end }}

{{- /*
The kinds of custom domain that are on, as a JSON list of { component, issuer,
issuerKind, admissionPolicy }: the component label the server's objects of
that kind carry (keep in step with the profiles in Rust: LABELS in
rust/modules/panel/src/monitor/cert_manager.rs, the storefront Profile in
rust/bins/weldsuite/src/storefront.rs, the forms Profile in
rust/bins/weldsuite/src/forms_domains.rs, the forwards' Profile in
rust/bins/weldsuite/src/domain_forwards.rs), and their issuer.
*/}}
{{- define "weldsuite.customDomains.profiles" -}}
{{- $profiles := list }}
{{- if eq (include "weldsuite.panelDomains.enabled" .) "true" }}
{{- with .Values.config.panel.customDomains }}
{{- $profiles = append $profiles (dict "component" "panel-collector-domain" "issuer" .issuerRef.name "issuerKind" .issuerRef.kind "admissionPolicy" (.admissionPolicy | default dict).enabled) }}
{{- end }}
{{- end }}
{{- if eq (include "weldsuite.storefrontDomains.enabled" .) "true" }}
{{- with .Values.storefront.customDomains }}
{{- $profiles = append $profiles (dict "component" "storefront-host" "issuer" .issuerRef.name "issuerKind" .issuerRef.kind "admissionPolicy" (.admissionPolicy | default dict).enabled) }}
{{- end }}
{{- end }}
{{- if eq (include "weldsuite.formsDomains.enabled" .) "true" }}
{{- with .Values.formsPortal.customDomains }}
{{- $profiles = append $profiles (dict "component" "forms-domain" "issuer" .issuerRef.name "issuerKind" .issuerRef.kind "admissionPolicy" (.admissionPolicy | default dict).enabled) }}
{{- end }}
{{- end }}
{{- if eq (include "weldsuite.domainForwarding.enabled" .) "true" }}
{{- with .Values.config.host.forwarding }}
{{- $profiles = append $profiles (dict "component" "domain-forward" "issuer" .issuerRef.name "issuerKind" .issuerRef.kind "admissionPolicy" (.admissionPolicy | default dict).enabled) }}
{{- end }}
{{- end }}
{{- toJson $profiles }}
{{- end }}

{{- /*
A CEL condition: .object (default variables.target) carries the server's
managed-by label and the component label of one of .components, for the
custom domains' admission policy.
*/}}
{{- define "weldsuite.customDomains.labelCheck" -}}
{{- $o := .object | default "variables.target" }}
{{- $quoted := list }}
{{- range .components }}
{{- $quoted = append $quoted (printf "'%s'" .) }}
{{- end }}
{{- $component := printf "%s.metadata.labels['app.kubernetes.io/component']" $o }}
{{- $match := ternary (printf "%s == %s" $component (first $quoted)) (printf "%s in [%s]" $component (join ", " $quoted)) (eq (len $quoted) 1) }}
{{- printf "has(%s.metadata.labels) && 'app.kubernetes.io/component' in %s.metadata.labels && %s && 'app.kubernetes.io/managed-by' in %s.metadata.labels && %s.metadata.labels['app.kubernetes.io/managed-by'] == 'weldsuite'" $o $o $match $o $o }}
{{- end }}

{{- /*
storefront as the STOREFRONT_* settings every pod running the binary reads
(rust/bins/weldsuite/src/storefront.rs): the free addresses' domain, the
scheme and the custom shop domains, which the storefront-hosts job needs as
much as the server. The edge's address, the renderer's URL and the editor's
origins are the server's alone (templates/deployment.yaml), and
STOREFRONT_RENDERER_SECRET comes from the Secret.
*/}}
{{- define "weldsuite.storefrontEnv" -}}
{{- if .Values.storefront.enabled }}
{{- with .Values.storefront.baseDomain }}
- name: STOREFRONT_BASE_DOMAIN
  value: {{ . | quote }}
{{- end }}
- name: STOREFRONT_SCHEME
  value: {{ .Values.storefront.scheme | default "https" | quote }}
{{- if eq (include "weldsuite.storefrontDomains.enabled" .) "true" }}
{{- with .Values.storefront.customDomains }}
- name: STOREFRONT_CUSTOM_DOMAINS
  value: "cert-manager"
- name: STOREFRONT_CNAME_TARGET
  value: {{ .cnameTarget | quote }}
{{- with .apexAddresses }}
- name: STOREFRONT_APEX_ADDRESSES
  value: {{ join "," . | quote }}
{{- end }}
- name: STOREFRONT_DOMAINS_NAMESPACE
  value: {{ $.Release.Namespace | quote }}
- name: STOREFRONT_DOMAINS_SERVICE
  value: {{ include "weldsuite.fullname" $ | quote }}
{{- /* The edge's listener, never the platform's port (templates/service.yaml). */}}
- name: STOREFRONT_DOMAINS_SERVICE_PORT
  value: "storefront"
{{- with (.ingressClassName | default $.Values.storefront.ingress.className | default $.Values.ingress.className) }}
- name: STOREFRONT_DOMAINS_INGRESS_CLASS
  value: {{ . | quote }}
{{- end }}
- name: STOREFRONT_DOMAINS_ISSUER
  value: {{ .issuerRef.name | quote }}
- name: STOREFRONT_DOMAINS_ISSUER_KIND
  value: {{ .issuerRef.kind | quote }}
{{- with .dnsResolver }}
- name: STOREFRONT_DNS_RESOLVER
  value: {{ . | quote }}
{{- end }}
{{- end }}
{{- end }}
{{- end }}
{{- end }}

{{- /*
formsPortal.customDomains as the FORMS_* settings every pod running the
binary reads (rust/bins/weldsuite/src/forms_domains.rs): the server's routes
and the forms-domains job both check domains. Each domain's Ingress routes
to the forms portal's Service.
*/}}
{{- define "weldsuite.formsDomainsEnv" -}}
{{- if eq (include "weldsuite.formsDomains.enabled" .) "true" }}
{{- with .Values.formsPortal.customDomains }}
- name: FORMS_CUSTOM_DOMAINS
  value: "cert-manager"
- name: FORMS_CNAME_TARGET
  value: {{ .cnameTarget | quote }}
{{- with .apexAddresses }}
- name: FORMS_APEX_ADDRESSES
  value: {{ join "," . | quote }}
{{- end }}
- name: FORMS_DOMAINS_NAMESPACE
  value: {{ $.Release.Namespace | quote }}
- name: FORMS_DOMAINS_SERVICE
  value: {{ include "weldsuite.formsPortal.fullname" $ | quote }}
- name: FORMS_DOMAINS_SERVICE_PORT
  value: "http"
{{- with (.ingressClassName | default $.Values.formsPortal.ingress.className | default $.Values.ingress.className) }}
- name: FORMS_DOMAINS_INGRESS_CLASS
  value: {{ . | quote }}
{{- end }}
- name: FORMS_DOMAINS_ISSUER
  value: {{ .issuerRef.name | quote }}
- name: FORMS_DOMAINS_ISSUER_KIND
  value: {{ .issuerRef.kind | quote }}
{{- with .dnsResolver }}
- name: FORMS_DNS_RESOLVER
  value: {{ . | quote }}
{{- end }}
{{- end }}
{{- end }}
{{- end }}

{{- /*
config.host.forwarding as the FORWARD_* settings every pod running the binary
reads (rust/bins/weldsuite/src/domain_forwards.rs): the server's routes and
the domain-forwards job both check hosts. The redirect service's own address
(FORWARD_LISTEN) is the server's alone (templates/deployment.yaml).
*/}}
{{- define "weldsuite.domainForwardingEnv" -}}
{{- if eq (include "weldsuite.domainForwarding.enabled" .) "true" }}
{{- with .Values.config.host.forwarding }}
- name: FORWARD_DOMAINS
  value: "cert-manager"
- name: FORWARD_ADDRESSES
  value: {{ join "," .addresses | quote }}
- name: FORWARD_DOMAINS_NAMESPACE
  value: {{ $.Release.Namespace | quote }}
- name: FORWARD_DOMAINS_SERVICE
  value: {{ include "weldsuite.fullname" $ | quote }}
{{- /* The redirect service's listener, never the platform's port (templates/service.yaml). */}}
- name: FORWARD_DOMAINS_SERVICE_PORT
  value: "forward"
{{- with (.ingressClassName | default $.Values.ingress.className) }}
- name: FORWARD_DOMAINS_INGRESS_CLASS
  value: {{ . | quote }}
{{- end }}
- name: FORWARD_DOMAINS_ISSUER
  value: {{ .issuerRef.name | quote }}
- name: FORWARD_DOMAINS_ISSUER_KIND
  value: {{ .issuerRef.kind | quote }}
{{- with .dnsResolver }}
- name: FORWARD_DNS_RESOLVER
  value: {{ . | quote }}
{{- end }}
{{- end }}
{{- end }}
{{- end }}

{{- define "weldsuite.storefront.fullname" -}}
{{- printf "%s-storefront" (include "weldsuite.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "weldsuite.storefront.selectorLabels" -}}
app.kubernetes.io/name: {{ include "weldsuite.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: storefront
{{- end }}

{{- define "weldsuite.storefront.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{ include "weldsuite.storefront.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.storefront.renderer.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: weldsuite
{{- end }}

{{- /* Where the edge reaches the renderer: its Service (STOREFRONT_RENDERER_URL). */ -}}
{{- define "weldsuite.storefront.rendererUrl" -}}
{{- printf "http://%s.%s.svc:3000" (include "weldsuite.storefront.fullname" .) .Release.Namespace }}
{{- end }}

{{- /* Where the renderer reaches the server: its Service's http port, unless set. */ -}}
{{- define "weldsuite.storefront.apiUrl" -}}
{{- default (printf "http://%s.%s.svc:%v" (include "weldsuite.fullname" .) .Release.Namespace .Values.service.port) .Values.storefront.renderer.apiUrl }}
{{- end }}

{{- /* Who may frame a preview (STOREFRONT_EDITOR_ORIGINS), the same for the server and the renderer: storefront.editorOrigins, else config.publicUrl. */ -}}
{{- define "weldsuite.storefront.editorOrigins" -}}
{{- if .Values.storefront.editorOrigins }}
{{- join "," .Values.storefront.editorOrigins }}
{{- else if .Values.config.publicUrl }}
{{- trimSuffix "/" .Values.config.publicUrl }}
{{- end }}
{{- end }}

{{- /* The server's WeldPanel collector (PANEL_COLLECTOR_URL), for the renderer: config.extraEnv's value when it names one, else config.publicUrl (as weldsuite.publicUrlEnv gives the server). */ -}}
{{- define "weldsuite.panelCollectorUrl" -}}
{{- $url := "" }}
{{- range .Values.config.extraEnv }}
{{- if and (eq (toString .name) "PANEL_COLLECTOR_URL") .value }}
{{- $url = toString .value }}
{{- end }}
{{- end }}
{{- if and (not $url) .Values.config.publicUrl }}
{{- $url = trimSuffix "/" .Values.config.publicUrl }}
{{- end }}
{{- $url }}
{{- end }}

{{- /* The sandbox pods' image; the admission policy admits only it. */}}
{{- define "weldsuite.sandbox.image" -}}
{{- printf "%s:%s" .Values.sandbox.image.repository (.Values.sandbox.image.tag | default .Chart.AppVersion) }}
{{- end }}

{{- /*
The scanner pods' image, pinned by digest: the scanner namespace's admission
policy admits exactly this reference.
*/}}
{{- define "weldsuite.scanner.image" -}}
{{- if not .Values.scanner.image.digest }}
{{- fail "scanner.image.digest is required with scanner.enabled: the scanner namespace admits its pods by image digest" }}
{{- end }}
{{- printf "%s:%s@%s" .Values.scanner.image.repository (.Values.scanner.image.tag | default .Chart.AppVersion) .Values.scanner.image.digest }}
{{- end }}

{{- define "weldsuite.vulndb.fullname" -}}
{{- printf "%s-vulndb" (include "weldsuite.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "weldsuite.vulndb.selectorLabels" -}}
app.kubernetes.io/name: {{ include "weldsuite.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: vulndb
{{- end }}

{{- define "weldsuite.searxng.fullname" -}}
{{- printf "%s-searxng" (include "weldsuite.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "weldsuite.searxng.selectorLabels" -}}
app.kubernetes.io/name: {{ include "weldsuite.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: searxng
{{- end }}

{{- /*
config.publicUrl as PUBLIC_URL, and every URL setting that names the
install's own host (the platform, /api, /v1, the webhooks and the WeldPanel
collector are all served there) set to it, unless extraEnv names the setting:
extraEnv wins, without a duplicate entry in the container's env.
*/}}
{{- define "weldsuite.publicUrlEnv" -}}
{{- with .Values.config.publicUrl }}
{{- if not (regexMatch "^https?://[^/?#]+/?$" .) }}
{{- fail (printf "config.publicUrl must be an origin such as https://weldsuite.example.com, got %q" .) }}
{{- end }}
{{- $url := trimSuffix "/" . }}
{{- $named := dict }}
{{- range $.Values.config.extraEnv }}
{{- $_ := set $named (toString .name) true }}
{{- end }}
- name: PUBLIC_URL
  value: {{ $url | quote }}
{{- range list "PUBLIC_APP_URL" "APP_URL" "PLATFORM_URL" "APP_API_PUBLIC_URL" "PUBLIC_API_URL" "CONNECT_API_URL" "CONNECTOR_WEBHOOK_BASE_URL" "WEBHOOK_BASE_URL" "PANEL_COLLECTOR_URL" }}
{{- if not (hasKey $named .) }}
- name: {{ . }}
  value: {{ $url | quote }}
{{- end }}
{{- end }}
{{- end }}
{{- end }}

{{- /*
The address system mail is sent from (SYSTEM_EMAIL_FROM): config.mail.from,
else notifications@<config.publicUrl's host>, so an install never sends as
WeldSuite's own mail.weldsuite.eu; empty when neither is set, or when
config.extraEnv names SYSTEM_EMAIL_FROM itself.
*/}}
{{- define "weldsuite.mail.from" -}}
{{- $named := false }}
{{- range .Values.config.extraEnv }}
{{- if eq (toString .name) "SYSTEM_EMAIL_FROM" }}{{ $named = true }}{{ end }}
{{- end }}
{{- if .Values.config.mail.from }}
{{- .Values.config.mail.from }}
{{- else if and .Values.config.publicUrl (not $named) }}
{{- printf "notifications@%s" (regexReplaceAll "^https?://([^/:?#]+).*$" .Values.config.publicUrl "${1}") }}
{{- end }}
{{- end }}

{{- /*
A portal's origin for the links the server mails: `url` when set, else the
first host of the portal's own ingress, over https (TLS may end in front of
the ingress), when the chart runs the portal; else empty (the server's
*.weldsuite.eu default, which it warns about at start).
*/}}
{{- define "weldsuite.portalUrl" -}}
{{- if .url }}
{{- trimSuffix "/" .url }}
{{- else if and .portal.enabled .portal.ingress.enabled .portal.ingress.hosts }}
{{- with (first .portal.ingress.hosts).host }}
{{- printf "https://%s" . }}
{{- end }}
{{- end }}
{{- end }}

{{- define "weldsuite.cronLabels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
app.kubernetes.io/name: {{ include "weldsuite.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: cron
app.kubernetes.io/version: {{ .Values.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: weldsuite
{{- end }}

{{/*
The migration Job's labels: the release's, with its own component, so the
Service, the PodDisruptionBudget and the NetworkPolicy (which select the api
component) never pick its pod.
*/}}
{{- define "weldsuite.migrateLabels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
app.kubernetes.io/name: {{ include "weldsuite.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: migrate
app.kubernetes.io/version: {{ .Values.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: weldsuite
{{- end }}

{{- define "weldsuite.signPortal.fullname" -}}
{{- printf "%s-sign-portal" (include "weldsuite.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "weldsuite.signPortal.selectorLabels" -}}
app.kubernetes.io/name: {{ include "weldsuite.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: sign-portal
{{- end }}

{{- define "weldsuite.signPortal.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{ include "weldsuite.signPortal.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.signPortal.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: weldsuite
{{- end }}

{{- define "weldsuite.formsPortal.fullname" -}}
{{- printf "%s-forms-portal" (include "weldsuite.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "weldsuite.formsPortal.selectorLabels" -}}
app.kubernetes.io/name: {{ include "weldsuite.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: forms-portal
{{- end }}

{{- define "weldsuite.formsPortal.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{ include "weldsuite.formsPortal.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.formsPortal.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: weldsuite
{{- end }}

{{- define "weldsuite.presentPortal.fullname" -}}
{{- printf "%s-present-portal" (include "weldsuite.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "weldsuite.presentPortal.selectorLabels" -}}
app.kubernetes.io/name: {{ include "weldsuite.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: present-portal
{{- end }}

{{- define "weldsuite.presentPortal.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{ include "weldsuite.presentPortal.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.presentPortal.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: weldsuite
{{- end }}

{{- define "weldsuite.meetPortal.fullname" -}}
{{- printf "%s-meet-portal" (include "weldsuite.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "weldsuite.meetPortal.selectorLabels" -}}
app.kubernetes.io/name: {{ include "weldsuite.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: meet-portal
{{- end }}

{{- define "weldsuite.meetPortal.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{ include "weldsuite.meetPortal.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.meetPortal.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: weldsuite
{{- end }}

{{- define "weldsuite.bookingPortal.fullname" -}}
{{- printf "%s-booking-portal" (include "weldsuite.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "weldsuite.bookingPortal.selectorLabels" -}}
app.kubernetes.io/name: {{ include "weldsuite.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: booking-portal
{{- end }}

{{- define "weldsuite.bookingPortal.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{ include "weldsuite.bookingPortal.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.bookingPortal.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: weldsuite
{{- end }}

{{- define "weldsuite.boundPortal.fullname" -}}
{{- printf "%s-bound-portal" (include "weldsuite.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "weldsuite.boundPortal.selectorLabels" -}}
app.kubernetes.io/name: {{ include "weldsuite.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: bound-portal
{{- end }}

{{- define "weldsuite.boundPortal.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{ include "weldsuite.boundPortal.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.boundPortal.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: weldsuite
{{- end }}

{{- define "weldsuite.payPortal.fullname" -}}
{{- printf "%s-pay-portal" (include "weldsuite.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "weldsuite.payPortal.selectorLabels" -}}
app.kubernetes.io/name: {{ include "weldsuite.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: pay-portal
{{- end }}

{{- define "weldsuite.payPortal.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{ include "weldsuite.payPortal.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.payPortal.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: weldsuite
{{- end }}

{{- define "weldsuite.docs.fullname" -}}
{{- printf "%s-docs" (include "weldsuite.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "weldsuite.docs.selectorLabels" -}}
app.kubernetes.io/name: {{ include "weldsuite.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: docs
{{- end }}

{{- define "weldsuite.docs.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{ include "weldsuite.docs.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.docs.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: weldsuite
{{- end }}

{{- define "weldsuite.apiDocs.fullname" -}}
{{- printf "%s-api-docs" (include "weldsuite.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "weldsuite.apiDocs.selectorLabels" -}}
app.kubernetes.io/name: {{ include "weldsuite.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: api-docs
{{- end }}

{{- define "weldsuite.apiDocs.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{ include "weldsuite.apiDocs.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.apiDocs.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: weldsuite
{{- end }}

{{- define "weldsuite.admin.fullname" -}}
{{- printf "%s-admin" (include "weldsuite.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "weldsuite.admin.selectorLabels" -}}
app.kubernetes.io/name: {{ include "weldsuite.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: admin
{{- end }}

{{- define "weldsuite.admin.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{ include "weldsuite.admin.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.admin.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: weldsuite
{{- end }}

{{- /* Where the admin console reaches the server (its outbound-mail API): the server's Service. */ -}}
{{- define "weldsuite.admin.serverUrl" -}}
{{- printf "http://%s.%s.svc:%v" (include "weldsuite.fullname" .) .Release.Namespace .Values.service.port }}
{{- end }}

{{- define "weldsuite.objectStorage.fullname" -}}
{{- printf "%s-s3" (include "weldsuite.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "weldsuite.objectStorage.selectorLabels" -}}
app.kubernetes.io/name: {{ include "weldsuite.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: object-storage
{{- end }}

{{- define "weldsuite.objectStorage.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{ include "weldsuite.objectStorage.selectorLabels" . }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: weldsuite
{{- end }}

{{- /* Restate's URLs: config.jobs.restate's, else the bundled Restate's. */}}
{{- define "weldsuite.restate.ingressUrl" -}}
{{- if .Values.config.jobs.restate.ingressUrl }}
{{- .Values.config.jobs.restate.ingressUrl }}
{{- else if .Values.bundle.restate }}
{{- printf "http://%s:8080" (include "weldsuite.restate.host" .) }}
{{- end }}
{{- end }}

{{- /* The bundled Restate's Service: its chart names it after nameOverride
(restate-helm's own default), without the release name. */}}
{{- define "weldsuite.restate.host" -}}
{{- default "restate" .Values.restate.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "weldsuite.restate.adminUrl" -}}
{{- if .Values.config.jobs.restate.adminUrl }}
{{- .Values.config.jobs.restate.adminUrl }}
{{- else if .Values.bundle.restate }}
{{- printf "http://%s:9070" (include "weldsuite.restate.host" .) }}
{{- end }}
{{- end }}

{{- /*
The settings of the bundled dependencies (bundle in values.yaml), from the
generated Secret. Explicit env entries, so they win over the same keys in the
release's Secret.
*/}}
{{- define "weldsuite.bundleEnv" -}}
{{- $bundle := .Values.bundle }}
{{- if and (or $bundle.valkey $bundle.nats $bundle.objectStorage) (not .Values.secret.generate) }}
{{- fail "bundle.valkey, bundle.nats and bundle.objectStorage take their credentials from the generated Secret: set secret.generate" }}
{{- end }}
{{- $secret := .Values.secret.generatedName }}
{{- if $bundle.postgres }}
{{- $cluster := include "weldsuite.postgres.fullname" . }}
{{- include "weldsuite.masterDatabaseEnv" . }}
- name: POSTGRES_TENANT_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ $cluster }}-tenant
      key: password
{{- /* One shard, the same cluster; workspaces reach its primary directly. */}}
- name: TENANT_SHARDS
  value: {{ printf `[{"name":"%s","adminUrl":"postgres://tenant:$(POSTGRES_TENANT_PASSWORD)@%s-rw:5432/postgres?sslmode=require","poolerHost":"%s-rw"}]` $cluster $cluster $cluster | quote }}
{{- end }}
{{- if $bundle.valkey }}
- name: VALKEY_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ $secret }}
      key: VALKEY_PASSWORD
- name: VALKEY_URL
  value: {{ printf "redis://default:$(VALKEY_PASSWORD)@%s:6379" (include "weldsuite.subchartHost" (list . "valkey")) | quote }}
{{- end }}
{{- if $bundle.nats }}
- name: NATS_TOKEN
  valueFrom:
    secretKeyRef:
      name: {{ $secret }}
      key: NATS_TOKEN
- name: NATS_URL
  value: {{ printf "nats://%s:4222" (include "weldsuite.subchartHost" (list . "nats")) | quote }}
{{- end }}
{{- if $bundle.objectStorage }}
- name: S3_ENDPOINT
  value: {{ printf "http://%s:9000" (include "weldsuite.objectStorage.fullname" .) | quote }}
- name: S3_REGION
  value: "us-east-1"
- name: S3_BUCKET_PRIVATE
  value: {{ .Values.objectStorage.buckets.private | quote }}
- name: S3_BUCKET_PUBLIC
  value: {{ .Values.objectStorage.buckets.public | quote }}
{{- with .Values.objectStorage.buckets.panel }}
- name: S3_BUCKET_PANEL
  value: {{ . | quote }}
{{- end }}
- name: S3_FORCE_PATH_STYLE
  value: "true"
- name: S3_ACCESS_KEY_ID
  valueFrom:
    secretKeyRef:
      name: {{ $secret }}
      key: S3_ACCESS_KEY_ID
- name: S3_SECRET_ACCESS_KEY
  valueFrom:
    secretKeyRef:
      name: {{ $secret }}
      key: S3_SECRET_ACCESS_KEY
- name: S3_ENSURE_BUCKETS
  value: "true"
{{- if not .Values.config.files.publicUrl }}
{{- /* No public endpoint of its own: this server serves the public bucket (S3_PUBLIC_URL: weldsuite.files.publicUrl). */}}
- name: S3_PUBLIC_VIA_SERVER
  value: "true"
{{- end }}
{{- end }}
{{- end }}

{{- /*
Where browsers read public objects (avatars, product images, chat
attachments): config.files.publicUrl; else, when this server serves the
public bucket itself (the bundled store, or a publicBucket on an endpoint
without a public URL of its own), <config.publicUrl>/api/storage/public.
Empty without a public bucket.
*/}}
{{- define "weldsuite.files.publicUrl" -}}
{{- $files := .Values.config.files }}
{{- if $files.publicUrl }}
{{- trimSuffix "/" $files.publicUrl }}
{{- else if and .Values.config.publicUrl (or .Values.bundle.objectStorage (and $files.endpoint $files.publicBucket)) }}
{{- printf "%s/api/storage/public" (trimSuffix "/" .Values.config.publicUrl) }}
{{- end }}
{{- end }}

{{- /*
A bundled subchart's Service name: its chart's usual fullname (the release
name, or <release>-<name> when the release name doesn't contain it).
Called with (list $ "valkey").
*/}}
{{- define "weldsuite.subchartHost" -}}
{{- $root := index . 0 }}
{{- $name := index . 1 }}
{{- if contains $name $root.Release.Name }}
{{- $root.Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" $root.Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}

{{- /* The keys the generated Secret makes (secret-generated.yaml), as JSON. */}}
{{- define "weldsuite.generatedHexKeys" -}}
{{- toJson (list "DATABASE_ENCRYPTION_KEY" "DATABASE_ENCRYPTION_KEY_V2" "WELDPASS_ROOT_KEY" "WELDREACH_WARMUP_KEY" "ADMIN_SESSION_SECRET" "AI_KEYS_ENCRYPTION_KEY") }}
{{- end }}

{{- define "weldsuite.generatedSecretKeys" -}}
{{- $keys := list "SIGN_SESSION_SECRET" "SIGN_PORTAL_SECRET" "STORAGE_SIGNING_KEY" "REALTIME_INTERNAL_SECRET" "WIDGET_TOKEN_SECRET" "COLLAB_ROOMS_SECRET" "INTERNAL_API_SECRET" "MAIL_INBOUND_SECRET" "OUTBOUND_ADMIN_SECRET" "SANDBOX_TOKEN_SECRET" "BILLING_PAY_LINK_KEY" "PRESENT_TOKEN_SECRET" "FORMS_PORTAL_SECRET" "FORMS_SESSION_SECRET" "ALTCHA_HMAC_KEY" }}
{{- /* Only with the renderer: the server tells the platform a renderer exists when it has this key. */}}
{{- if .Values.storefront.enabled }}
{{- $keys = append $keys "STOREFRONT_RENDERER_SECRET" }}
{{- end }}
{{- /* The bearer between the server and the call worker. */}}
{{- if include "weldsuite.callWorker.enabled" . }}
{{- $keys = append $keys "CALL_WORKER_SECRET" }}
{{- end }}
{{- /* WeldBound's link tokens, with its link domain. */}}
{{- if .Values.boundPortal.enabled }}
{{- $keys = append $keys "BOUND_LINK_KEY" }}
{{- end }}
{{- /* WeldMerge security scanning: the scanner pods' token key, the secret fingerprint key and merge-vulndb's bearer token. */}}
{{- if .Values.scanner.enabled }}
{{- $keys = concat $keys (list "MERGE_SCANNER_TOKEN_SECRET" "MERGE_SECRET_FINGERPRINT_KEY" "MERGE_VULNDB_TOKEN") }}
{{- end }}
{{- toJson $keys }}
{{- end }}

{{- /*
A secretKeyRef for one key, for the pods that take single keys rather than
the whole environment (the sign portal, the admin console, collab-rooms). It
names the Secret the server's value comes from, as weldsuite.envFrom orders
them: the release's Secret when it has the key (secret.values, or the
existing Secret as lookup sees it), else the generated one for a key it
makes. Called with (dict "root" $ "key" "NAME" "optional" true).
*/}}
{{- define "weldsuite.secretKeyRef" -}}
{{- $root := .root }}
{{- $key := .key }}
{{- $name := include "weldsuite.secretName" $root }}
{{- $made := concat (include "weldsuite.generatedHexKeys" $root | fromJsonArray) (include "weldsuite.generatedSecretKeys" $root | fromJsonArray) }}
{{- if and $root.Values.secret.generate (has $key $made) }}
{{- if hasKey ($root.Values.secret.values | default dict) $key }}
{{- else if $root.Values.secret.existingSecret }}
{{- $existing := lookup "v1" "Secret" $root.Release.Namespace $root.Values.secret.existingSecret }}
{{- if not (and $existing $existing.data (hasKey $existing.data $key)) }}
{{- $name = $root.Values.secret.generatedName }}
{{- end }}
{{- else }}
{{- $name = $root.Values.secret.generatedName }}
{{- end }}
{{- end }}
secretKeyRef:
  name: {{ $name }}
  key: {{ $key }}
  {{- if .optional }}
  optional: true
  {{- end }}
{{- end }}

{{- /*
Every pod that runs the binary loads the generated Secret (when there is
one) before the release's own, so a key set in the latter wins.
*/}}
{{- define "weldsuite.envFrom" -}}
{{- if .Values.secret.generate }}
- secretRef:
    name: {{ .Values.secret.generatedName }}
    optional: true
{{- end }}
{{- if include "weldsuite.hasSecret" . }}
- secretRef:
    name: {{ include "weldsuite.secretName" . }}
{{- end }}
{{- end }}

{{- /* Whether the release has a Secret of its own (existing or chart-made). */}}
{{- define "weldsuite.hasSecret" -}}
{{- if or .Values.secret.existingSecret .Values.secret.values }}true{{ end }}
{{- end }}

{{- /*
Whether the migrations run in an init container of the server's pods
instead of the pre-install/pre-upgrade hook Job: with the bundled Postgres,
which doesn't exist yet when the hooks run. Each pod migrates before it
serves; migrate's advisory lock lets one run at a time.
*/}}
{{- define "weldsuite.migrateInPod" -}}
{{- if and .Values.migrations.enabled .Values.bundle.postgres }}true{{ end }}
{{- end }}

{{- /*
DATABASE_URL_MASTER for any pod that opens the master database (the
server's environment, the admin console, collab-rooms): the bundled
Postgres's, from its owner password, else the release's Secret's key.
*/}}
{{- define "weldsuite.masterDatabaseEnv" -}}
{{- if .Values.bundle.postgres }}
{{- $cluster := include "weldsuite.postgres.fullname" . }}
- name: POSTGRES_OWNER_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ $cluster }}-owner
      key: password
- name: DATABASE_URL_MASTER
  value: {{ printf "postgres://weldsuite:$(POSTGRES_OWNER_PASSWORD)@%s-rw:5432/weldsuite_master?sslmode=require" $cluster | quote }}
{{- else }}
- name: DATABASE_URL_MASTER
  valueFrom:
    secretKeyRef:
      name: {{ include "weldsuite.secretName" . }}
      key: DATABASE_URL_MASTER
{{- end }}
{{- end }}

{{- define "weldsuite.postgres.fullname" -}}
{{- printf "%s-pg" (include "weldsuite.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- /* "true" (a non-empty string) when the call worker is on, else empty. */}}
{{- define "weldsuite.callWorker.enabled" -}}
{{- if ((.Values.config.telephony | default dict).callWorker | default dict).enabled }}true{{ end }}
{{- end }}

{{- define "weldsuite.callWorker.fullname" -}}
{{- printf "%s-call-worker" (include "weldsuite.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "weldsuite.callWorker.selectorLabels" -}}
app.kubernetes.io/name: {{ include "weldsuite.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: call-worker
{{- end }}

{{- define "weldsuite.callWorker.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{ include "weldsuite.callWorker.selectorLabels" . }}
app.kubernetes.io/version: {{ ((.Values.config.telephony).callWorker.image.tag) | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: weldsuite
{{- end }}

{{- define "weldsuite.collabRooms.fullname" -}}
{{- printf "%s-collab-rooms" (include "weldsuite.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "weldsuite.collabRooms.selectorLabels" -}}
app.kubernetes.io/name: {{ include "weldsuite.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: collab-rooms
{{- end }}

{{- define "weldsuite.collabRooms.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{ include "weldsuite.collabRooms.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.collabRooms.image.tag | default .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/part-of: weldsuite
{{- end }}

{{- /* Every collab-rooms pod's URL, comma separated: the server routes rooms over them. */ -}}
{{- define "weldsuite.collabRooms.urls" -}}
{{- $svc := include "weldsuite.collabRooms.fullname" . -}}
{{- $urls := list -}}
{{- range $i := until (int .Values.collabRooms.replicaCount) -}}
{{- $urls = append $urls (printf "http://%s-%d.%s.%s.svc:8090" $svc $i $svc $.Release.Namespace) -}}
{{- end -}}
{{- join "," $urls -}}
{{- end }}

{{- /* Where the portal reaches the server: its Service, unless set. */ -}}
{{- define "weldsuite.signPortal.backendUrl" -}}
{{- default (printf "http://%s.%s.svc:%v" (include "weldsuite.fullname" .) .Release.Namespace .Values.service.port) .Values.signPortal.backendUrl }}
{{- end }}

{{- define "weldsuite.presentPortal.backendUrl" -}}
{{- default (printf "http://%s.%s.svc:%v" (include "weldsuite.fullname" .) .Release.Namespace .Values.service.port) .Values.presentPortal.backendUrl }}
{{- end }}

{{- define "weldsuite.meetPortal.backendUrl" -}}
{{- default (printf "http://%s.%s.svc:%v" (include "weldsuite.fullname" .) .Release.Namespace .Values.service.port) .Values.meetPortal.backendUrl }}
{{- end }}

{{- /* The origins a meeting's media connects to, space separated (the portal's
       connect-src): meetPortal.mediaOrigins, else LiveKit's URL from
       config.video. Empty with the realtimekit provider and no list. */ -}}
{{- define "weldsuite.meetPortal.mediaOrigins" -}}
{{- $origins := .Values.meetPortal.mediaOrigins | default list -}}
{{- $video := .Values.config.video | default dict -}}
{{- if and (not $origins) (ne ($video.provider | default "") "realtimekit") -}}
{{- with ($video.livekit | default dict).url }}{{ $origins = list . }}{{ end -}}
{{- end -}}
{{- join " " $origins -}}
{{- end }}

{{- define "weldsuite.bookingPortal.backendUrl" -}}
{{- default (printf "http://%s.%s.svc:%v" (include "weldsuite.fullname" .) .Release.Namespace .Values.service.port) .Values.bookingPortal.backendUrl }}
{{- end }}

{{- define "weldsuite.boundPortal.backendUrl" -}}
{{- default (printf "http://%s.%s.svc:%v" (include "weldsuite.fullname" .) .Release.Namespace .Values.service.port) .Values.boundPortal.backendUrl }}
{{- end }}

{{- define "weldsuite.payPortal.backendUrl" -}}
{{- default (printf "http://%s.%s.svc:%v" (include "weldsuite.fullname" .) .Release.Namespace .Values.service.port) .Values.payPortal.backendUrl }}
{{- end }}

{{- define "weldsuite.formsPortal.backendUrl" -}}
{{- default (printf "http://%s.%s.svc:%v" (include "weldsuite.fullname" .) .Release.Namespace .Values.service.port) .Values.formsPortal.backendUrl }}
{{- end }}

{{/*
The Secret the migration Job reads. A hook runs before the release's own
resources exist, so a chart-made Secret (secret.values) gets a hook copy.
*/}}
{{- define "weldsuite.migrateSecretName" -}}
{{- if .Values.secret.existingSecret }}
{{- .Values.secret.existingSecret }}
{{- else }}
{{- printf "%s-migrate" (include "weldsuite.fullname" .) }}
{{- end }}
{{- end }}

{{/*
METRICS_ADDR for the server and consume: /metrics on every address at the
metrics port, apart from the API's, or off. The MTA sets its own: it runs on
the host network, so it listens on the node's private address only.
*/}}
{{- define "weldsuite.metricsEnv" -}}
- name: METRICS_ADDR
  value: {{ ternary (printf "0.0.0.0:%v" .Values.metrics.port) "off" .Values.metrics.enabled | quote }}
{{- end }}

{{/* The container port Prometheus scrapes, with metrics.enabled. */}}
{{- define "weldsuite.metricsPort" -}}
{{- if .Values.metrics.enabled -}}
- name: metrics
  containerPort: {{ .Values.metrics.port }}
  protocol: TCP
{{- end }}
{{- end }}

{{/* The metrics port on a Service, with metrics.enabled. */}}
{{- define "weldsuite.metricsServicePort" -}}
{{- if .Values.metrics.enabled -}}
- name: metrics
  port: {{ .Values.metrics.port }}
  targetPort: metrics
  protocol: TCP
{{- end }}
{{- end }}
