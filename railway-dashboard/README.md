# Smart Coach - Monitoring Reports

Next.js site showing Brake Binding, Bad Odour, ACP and Hot Axle reports for any date range, computed live from Supabase with the corrected alert logic. No login.

## Run locally

```
npm install
npm run dev
```

Needs `.env.local` with:

```
OLD_SUPABASE_URL=...
OLD_SUPABASE_SERVICE_ROLE_KEY=...
ACP_SUPABASE_URL=...
ACP_SUPABASE_SERVICE_KEY=...
```

## Deploy to Vercel

1. Import this folder as a project (framework: Next.js).
2. In Project Settings -> Environment Variables, add the four variables above.
3. Deploy.

The service-role keys are only used in the API routes (server side) and never reach the browser.

A report can be opened directly from a link, e.g. `/?module=brakeBinding&device=Raspberry4_5&from=2026-10-10&to=2026-10-16`.
