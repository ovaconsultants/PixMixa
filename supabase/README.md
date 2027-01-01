# PixMixa accounts

Deploy the React/Vite frontend and FastAPI API together. Existing projects stay in the original browser databases. PixMixa opens a separate IndexedDB database per authenticated UUID. There is no safe automatic way to determine ownership of pre-account projects on a shared computer. Local storage is accessible to someone with access to that browser profile. Use separate OS/browser profiles on shared devices.

## SQL execution order

For a new Supabase project, run these files once in order in the SQL Editor as the database owner. Wait for each script to succeed before starting the next one.

1. [1_accounts.sql](migrations/1_accounts.sql) creates the schema, account tables, roles, triggers and avatar bucket.
2. [2_reports.sql](migrations/2_reports.sql) adds reporting views, indexes, access policies and retention settings.
3. [3_cleanup.sql](migrations/3_cleanup.sql) schedules cleanup if Supabase Cron is enabled.
4. [4_pixmixa_table_names.sql](migrations/4_pixmixa_table_names.sql) upgrades the old schema and table names. It safely skips the rename on fresh installations.
5. [5_signup.sql](migrations/5_signup.sql) grants the project owner access to pix_api and imports names and optional phone on new registrations.

If you already ran timestamped scripts, see [Upgrading an existing installation](#upgrading-an-existing-installation) first.

## Installation

1. Use a staging Supabase project first. Back up the database and check for existing objects called pixmixa, pix_api and pixmixa-avatars. Check existing Storage policies for broad grants on all buckets. These migrations deliberately fail on a name collision. Never expose the pixmixa schema through the Data API.
2. Enable Supabase Cron before migration or schedule the cleanup call separately. For a new project using the CLI instead of the SQL Editor, from the repository root run `supabase link --project-ref PROJECT_REF`, review `supabase db push --dry-run`, then `supabase db push`. Use one migration workflow consistently. The Auth trigger backfills existing users and creates only USER assignments. Test registration after installing it. A failed Auth trigger can block registration.
3. In a secure database administration session create a dedicated database login. Set a unique generated password using your database client’s password command, for example psql’s `\password pix_server`. Never commit credentials.

```sql
create role pix_server login noinherit;
grant pix_api to pix_server;
```

Use this login for PIX_DATABASE_URL with the project’s transaction pooler host, TLS and URL-encoded password. The API explicitly runs SET LOCAL ROLE pix_api per transaction. Check role membership by connecting as pix_server and executing `begin; set local role pix_api; select count(*) from pixmixa.members; rollback;`. Use certificate validation with your project CA in production. Keep migrations and Cron on the owner connection.

4. Enable Supabase email/password, confirm email, minimum 12 characters and all four character classes, current password required for changes, secure password change and Auth rate limits. Set the maximum session time box to 72 hours where available. Configure SMTP and test both confirmation and recovery. Review [Supabase password security](https://supabase.com/docs/guides/auth/password-security) and [session settings](https://supabase.com/docs/guides/auth/sessions). Use time-limited access tokens. The API separately verifies the bearer with Auth, then checks session_id, user, account status, original auth.sessions.created_at, not_after, revocation and logout on every protected request.
5. Set Site URL to https://pixmixa.com. Allow https://pixmixa.com/login and https://pixmixa.com/reset and the same paths on http://localhost:5173 in development. Use the same browser for the PKCE confirmation link. Use the default confirmation URL for registration. **Customize the Reset Password email** with this link so the single-use recovery hash travels in the URL fragment. The reset page consumes it when the new password is submitted.

```html
<a href="{{ .RedirectTo }}#token_hash={{ .TokenHash }}">Reset your PixMixa password</a>
```

6. Copy frontend/.env.example to frontend/.env.local for local Vite. Configure VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY (public key) and VITE_API_BASE_URL (API origin without /api). Set the same frontend variables in Vercel, with the production API origin. Use frontend as the project root, npm ci, npm run build and dist. Rebuild after changing Vite variables.
7. Set SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (server-only service role JWT) and PIX_DATABASE_URL in the API process environment. See backend/.env.example. The API loads backend/.env without overriding process variables. Instead of PIX_DATABASE_URL you can set DB_SERVER (direct project hostname), DB_DATABASE, DB_USER, DB_PASSWORD, DB_PORT and DB_SSLMODE. For IPv4 or Vercel, also set DB_POOLER_HOST to the project pooler hostname and DB_PORT to 6543 (transaction) or 5432 (session). An unqualified username gets the project suffix automatically. Use the same settings as server-only variables in Vercel. Use verify-full with a trusted CA for production. Set PIX_GUEST_MODE and VITE_PIX_GUEST_MODE to false for account deployments. The service role JWT is needed for avatar storage and account purge. Install backend/requirements.txt in backend/.venv and run npm ci at the root and in frontend. Preserve the existing inference, media and FFmpeg configuration. Use backend as the separate API root and main:app as the ASGI application. Verify Vercel package size, memory, body and time limits with representative media. A persistent FastAPI host may be needed for large uploads and local models. Add only trusted production origins to the CORS list in backend/main.py. Do not log request bodies, authorization headers, email links or response tokens in proxies, tracing tools or hosting logs.
8. Register and verify the initial operator. Verify the UUID in Auth and grant the first SUPER_ADMIN once as database owner. Replace the UUID below. Later changes go through Roles and Permissions and User Management.

```sql
insert into pixmixa.tbl_user_role_assignments(user_id,role_id)
select u.id,r.id from auth.users u cross join pixmixa.tbl_user_roles r
where u.id='REPLACE_WITH_VERIFIED_UUID'::uuid and u.email_confirmed_at is not null
and r.role_code='SUPER_ADMIN' on conflict do nothing;
```

9. Confirm that Cron has one pixmixa-retention job. If Cron was unavailable during migration, enable it and execute `select cron.schedule('pixmixa-retention','17 3 * * *','select pixmixa.cleanup()');` as owner or run `select pixmixa.cleanup();` daily using an external scheduler. Review deletion windows in pixmixa.tbl_retention before rollout. Cleanup deletes expired PixMixa telemetry. It does not delete Auth accounts.

## Upgrading an existing installation

The numbered scripts correspond to the former versions `20270101000100` through `20270101000400` in order. If all four ran already, apply only migration 5. If the three original migrations ran, apply migrations 4 and 5 in the SQL Editor and deploy the updated API together. If the CLI recorded timestamped versions, reconcile that migration history before using the CLI to push again. Renaming files changes the version identifiers. It renames the existing pix schema and its 15 tables in place. Check any external SQL clients or schedulers for old references. For a partially migrated installation, finish the original migration series before upgrading.

## Data model

The four ordered SQL files are the schema reference including checks, indexes, grants and trigger bodies. UUIDs in session and audit records preserve event correlation after Auth sessions disappear. Timestamps use timestamptz and analytics use UTC.

| Objects in pixmixa | Purpose and ownership |
| --- | --- |
| tbl_profiles | One row per auth.users UUID, email mirror, contact details, avatar path, account status, revocation time and prompt consent. Email changes sync from Auth. |
| tbl_user_roles, tbl_permissions | Role and permission catalogs. USER is the baseline. ADMIN starts with operational access. SUPER_ADMIN alone manages elevated assignments, ADMIN permissions and permanent deletion. |
| tbl_role_permissions, tbl_user_role_assignments | Unique many-to-many links. members resolves effective permissions on each request. Self-management of elevated access is denied. |
| tbl_audit_log | Append-only for the API. Records privileged reads, mutation requests and role mapping changes. Database-owner bootstrap operations can have a null actor. |
| valid_sessions, tbl_user_sessions | Live Auth checks and historical session start, heartbeat and explicit end. Visible tabs heartbeat once a minute. Online is estimated over two minutes and duration uses last seen for abandoned sessions. |
| tbl_login_history | Password attempts through the PixMixa login endpoint. Recovery and confirmation sessions are separate. Direct Supabase Auth attempts belong in the provider’s Auth logs. |
| tbl_user_activity_logs, tbl_activity_types | Feature events keyed to user and session. Edit meaningful flags as owner to change active-user definitions. Page views, sign-ins and errors do not qualify by default. |
| tbl_ai_prompts | One assistant submission with category, outcome, latency, model and optional error FK. Server-side consent is required to retain text. Obvious secrets and contact patterns suppress text. Filtering cannot catch every secret. No training pipeline is enabled. |
| tbl_application_errors | Safe codes, correlation UUID, module, severity, environment and resolution. Uncaught server errors include frame names and line numbers without arguments. Anonymous faults accept enumerated values only. |
| tbl_contact_messages | Account-linked feedback with workflow and internal notes. The personal endpoint excludes admin notes and filters by authenticated owner. |
| tbl_rate_limits, tbl_retention | Atomic request counters and cleanup windows. Defaults are 30 days for prompts and 180 days for operational history. Contact and audit records need a separate organizational retention decision. |
| vw_* views | Dashboard, daily logins, daily/weekly/monthly active users, registrations, activity, errors, features and prompt analytics. Dashboard windows include today and the prior 6 or 29 UTC dates. Historical weeks start Monday. Returning users have an earlier meaningful day within retained data. |

The private schema denies browser roles access to all tables, views and functions. RLS admits the trusted API role. Per-person and permission checks run in FastAPI. Keep the database credential private. Avatars are private Storage objects written by the server at a UUID-derived path after decoding and re-encoding. The client cannot choose another user's path. No browser Storage policy is needed.

Status changes invalidate old sessions permanently. DELETED is reversible until a super administrator confirms permanent deletion with the target email. Purge marks the account, removes its avatar and deletes the Auth user, cascading to linked records. A failed external deletion can require retry or operator reconciliation. Audit entries, local projects and provider backups are separate. Never use a live user to test purge.

## Verification and limits

- Run `node --test frontend/*.test.mjs`, `node accounts.test.cjs` (Chrome, or set BROWSER_CHANNEL), and `npm --prefix frontend run build`. The browser smoke uses intercepted test responses. Existing standalone editor browser scripts need an authenticated browser context.
- In backend run `python -m unittest test_editor test_voice test_planner` with FFmpeg and ffprobe on PATH. These suites isolate media behavior from authentication.
- Run `python -m unittest test_accounts` in backend with PIX_TEST_DSN pointing to an **empty disposable local PostgreSQL cluster** on 127.0.0.1. It creates test roles, Auth and Storage stand-ins, installs every migration and exercises SQL and FastAPI with mocked remote Auth. Use a fresh cluster for each run.
- Before rollout verify real signup, duplicate email behavior, SMTP links, wrong-password rejection, password changes, avatar ownership, suspended access, refreshed sessions past 72 hours, permissions, consent withdrawal, purge, Cron and CORS against staging. Confirm the service key is absent from frontend builds.
- Analytics events are best effort. Interrupted requests can leave a PENDING prompt. Browser telemetry can be blocked or falsified. The planner verifies the browser submission ID once per session and records direct requests separately. The dashboard is for product analysis, not billing. Model labels describe the selected execution path. Retention and permanent deletion do not erase data held by an external inference provider. Review provider settings and privacy notices before launch.
