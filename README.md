# Daily Dial

A personal cold-call planner that installs on your phone (PWA). You import your lists, set a daily target and calling sessions, and each day it hands you who to call: follow-ups first, then second tries, then new contacts. You call from your own phone (`tel:` links), tap how it went, and it schedules the next step.

## What it does

- **Today**: follow-ups due, second tries, new contacts up to your daily target, progress ring and streak.
- **Session mode**: one contact at a time, big Call button, script, one-tap outcomes, undo, skip. Places that are closed right now (from the opening hours in your file) are moved to the end.
- **Follow-ups**: Call back / Gatekeeper / Interested / Meeting ask for a date (presets or exact time). No answer schedules a retry N working days later at a different time of day; after the max tries the contact is closed.
- **Lists**: import CSV or Excel (several files at once), automatic column matching (EN/ES/RO titles), phone numbers normalised to +34…, duplicates merged across lists. Pause a list or pick which lists feed today's new contacts. A script per list.
- **Sessions in your calendar**: downloads an `.ics` with repeating events and a 10-minute reminder.
- **Stats**: calls per day vs target, answer rate, meetings, outcomes, pipeline.
- **Data**: CSV export, JSON backup and restore, erase a contact (GDPR request), erase everything.
- Works offline. Sync between phone and laptop through Supabase (optional).

## Run locally

```bash
npm install
npm run dev
```

Tests: `npm test`. Type check: `npm run typecheck`.

## Live app

https://emanuellovin25.github.io/daily-dial/

Every push to `main` runs the tests and deploys to GitHub Pages (`.github/workflows/deploy.yml`). Without sync, all data stays in the browser of the device you use: install it to the home screen and download a backup now and then (Settings → Your data).

## Deploy elsewhere (free)

Any static host with HTTPS works (needed for the PWA). Cloudflare Pages or Netlify read `public/_headers` for the security headers; on GitHub Pages the build puts the Content-Security-Policy in a meta tag instead.

- Build command: `npm run build`
- Output folder: `dist`
- Environment variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (only if you use sync)

On the phone, open the site, then **Share → Add to Home Screen** (iPhone, Safari) or **Install app** (Android, Chrome).

## Sync setup (Supabase, free tier)

1. Create a project at supabase.com. Pick an **EU region** (e.g. Frankfurt).
2. SQL editor → paste and run `supabase/schema.sql`. It creates one table with row-level security so each user only sees their own rows.
3. Authentication → Email templates → **Magic Link**: make sure the body contains `{{ .Token }}` so the email shows a 6-digit code (codes work inside the installed iPhone app; links open in Safari instead).
4. Authentication → URL configuration → Site URL: your deployed URL.
5. Project Settings → API → copy the URL and anon key into the host's environment variables (on GitHub: Settings → Secrets and variables → Actions → Variables, named `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`), redeploy.
6. In the app: Settings → Sync → sign in with your email on the laptop, then on the phone.
7. After your own account exists: Authentication → Providers → Email → turn off **Allow new users to sign up**, so nobody else can create an account in your project.

## Notes on the law (not legal advice)

You call businesses (B2B), but the people behind them are still protected by GDPR: names and direct numbers are personal data.

- Keep a note of where each list came from (the list keeps the file name).
- When someone says not to call again, tap **Do not call**: they never come back in the queue.
- When someone asks to be deleted, use **Erase contact**.
- Sole traders (autónomos) count as individuals: Spain's Ley 11/2022 (art. 66) restricts unsolicited commercial calls to them, and the Lista Robinson applies. Check with a lawyer before calling them at scale.
