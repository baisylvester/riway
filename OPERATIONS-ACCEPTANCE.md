# RIWAY staging, monitoring and backup rehearsal

## Staging release

The existing hosted staging Worker historically shared the production database. The revised staging build requires a separate Supabase project. It compiles its URL and publishable key into the app and records the target in a release manifest. The uploader checks the manifest, verifies the target database appears in the server and browser bundles, and refuses an artifact that contains the production URL.

1. Use an authorized RIWAY-owned Supabase staging project and separate test credentials. Apply the reviewed migrations to that project first. With project-owner database access, register `https://<staging-project-ref>.supabase.co/auth/v1` in `private.native_auth_issuers` and remove the copied production issuer from the *isolated staging database*. Configure staging Auth callback URLs and use synthetic identities and market records.
2. On the Linux build runner, set `RIWAY_STAGING_SUPABASE_URL` and `RIWAY_STAGING_SUPABASE_PUBLISHABLE_KEY`. Run `npm run build:cloudflare -- --env staging`, then `npx wrangler deploy --env staging --dry-run --outdir .cloudflare-bundle`. Package `.cloudflare-bundle/`, `.open-next/assets/`, and `.open-next/riway-release.json` from the same build.
3. The authorized operator sets the same staging variables and runs `node scripts/deploy-cloudflare-artifact.mjs <artifact-directory> --env staging`. Verify the staging origin, sign-in against test data, health response and production isolation. Payments, email, AI and compensation require their individual approved sandbox setup.
4. For rollback, restore the previous verified artifact from the same isolated target. Keep additive migrations and recorded consent, billing and audit history. If the previous hosted deployment uses the production database, suspend staging tests until the isolated Worker is restored.

## Monitoring

- `/api/health` checks database reachability. `/admin/monitoring` shows market-specific backlog, holds and recent failures for MFA administrators and operations staff. The connected database determines the counts.
- After the monitoring migration, `OPERATIONS_MONITORING=true` enables schedule observations for the deployment’s HTTPS hostname. Set it in the reviewed Worker configuration. `OPERATIONS_HEARTBEAT_STALE_MINUTES` sets the dashboard threshold, with a five-minute default.
- The four workers emit only name, outcome and timing. An MFA market operator can subscribe their verified email to one observed worker, set an approved threshold, and withdraw the subscription. Enable `OPERATIONS_INCIDENT_EMAIL=true` with the existing authorized sender. Repeated observations produce one alert until recovery. The sender checks role and incident status again before delivery.
- Exercise worker loss and recovery on the isolated target. Use an external availability/error probe for app, database, scheduler, and email failure. Record the approved alarm thresholds, escalations and owner coverage.

## Encrypted PostgreSQL backups

Use a scheduled runner with access to the approved libpq service. Keep its archive directory on separately protected storage. Give the runner the RSA public key and store the private key with the restore owner. The archive uses AES-256-GCM with a per-backup key wrapped by RSA-OAEP SHA-256. Keep the emitted SHA-256 in a separate operator-controlled record for restore verification.

```text
node scripts/database-backups.mjs backup <protected-directory> <series> <public.pem>
node scripts/database-backups.mjs prune-preview <protected-directory> <series>
node scripts/database-backups.mjs prune <protected-directory> <series>
node scripts/database-backups.mjs restore-loopback <archive> <private.pem> <recorded-sha256> <protected-scratch> <riway_restore_name> <port> <role>
```

Use a stable series name for each database and configure `PGSERVICEFILE` and `RIWAY_BACKUP_PG_SERVICE` through the runner’s existing secret store. PostgreSQL tools must be compatible with the source database. The daily command refuses to overwrite an archive from the same UTC day. Run pruning only after checking that the latest successful archive and independent digest are recorded. It preserves the newest archive and keeps 30 UTC calendar dates. The loopback restore requires an empty disposable database and equivalent PostgreSQL roles. It verifies the recorded digest and authenticated encryption before running a single-transaction restore. Use protected scratch storage for the temporary plaintext PostgreSQL archive.

The PostgreSQL test suite performs a disposable backup and restore, refuses altered archives and nonempty targets, and verifies restored order counts, row-level security and function grants. Hosted retention, geographic separation, object-storage backup, key custody, RPO/RTO, alert delivery and an operator-observed restore remain acceptance work.
