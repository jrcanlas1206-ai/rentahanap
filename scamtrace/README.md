# ScamTrace Intelligence — MVP

A private, browser-based digital-forensics workspace for the Gridbot / grid-earn.com case.

## Current MVP
- Supabase Auth sign-in
- Administrator-only access enforced by Postgres RLS
- Gridbot case and primary domain seeded in the existing Supabase project
- Evidence records with source URL, observed time, description and reliability
- Findings with severity, confidence and review status
- Public-entity leads with explicit attribution status
- Scan-history view (passive collection integration is a later phase)

## Local preview
Serve this directory with any static web server. For example:

```bash
python -m http.server 8080
```

Then open http://localhost:8080.

## Supabase
This app uses the existing Rentahanap Supabase project. All new database objects are prefixed `scamtrace_`. Existing Rentahanap tables are not changed.

The browser uses the Supabase publishable key only. Never place a service-role key or secret in browser code. Access to ScamTrace records is restricted by RLS to authenticated users whose `public.profiles.role` is `admin`.

## Investigation rules
- Store source URLs and timestamps with observations.
- Separate facts, third-party alerts, leads and interpretations.
- Treat identity attribution as unverified until supported by reliable public records.
- Only add passive, read-only technical checks. No exploitation, credential attempts or unauthorized access.
