# Daily Dial

A personal cold-call planner that installs on your phone (PWA). You import your lists, set your daily limits and calling sessions, and each day it hands you who to call: follow-ups first, then the next calls of each round, then new contacts. You call from your own phone (`tel:` links), tap how it went, and it schedules the next step.

## What it does

- **Today**: follow-ups due, tries for this morning or afternoon, new contacts, progress ring and streak. Change today's calls and new contacts with − and +, for today only or for every day.
- **Session mode**: one contact at a time, big Call button, script, one-tap outcomes, undo, skip. Each result button says where the contact goes; tapping it saves the call, moves the contact in the pipeline and brings up the next one. A call-back that comes due goes next. Places that are closed right now (from the opening hours in your file) are moved to the end.
- **Follow-ups**: Call back / Gatekeeper / Interested / Meeting ask for a date (presets or exact time). No answer moves the contact along its round (see below).
- **Lists**: import CSV or Excel (`.xlsx`), several files at once. Every sheet with leads is found and ticked; summaries, repeated sheets and removed leads are not. Columns are matched by title (EN/ES/RO), second numbers are kept, numbers are normalised to +34…, and numbers that are not Spanish and have no country code are left out and counted. Duplicates are merged across lists, and a business that refused stays blocked under all its numbers. Each list is for **Clinics**, **Contractors** or **Partners** (guessed, and editable), which decides the call script and the default deal value. Export a Numbers file to Excel first. Pause a list or pick which lists feed today's new contacts. A script per list.
- **Sessions in your calendar**: downloads an `.ics` with repeating events and a 10-minute reminder.
- **Pipeline**: who you are trying to reach, then open deals by stage (Interested, Test, Loom, Meeting, Proposal, Client) with counts and € a month per stage. Each deal is worth 2,497 € a month unless Settings has another value for its kind of list or the contact has its own.
- **Stats**: calls per day vs target, answer rate, meetings, outcomes, pipeline.
- **Data**: CSV export, JSON backup and restore, erase a contact (GDPR request), erase everything.
- Works offline. Sync between phone and laptop through Supabase (optional).

## Calling rules

- **Time zone**: every date and time is Spain's (Europe/Madrid), whatever zone the phone or laptop is set to.
- **Calling days**: the weekdays of your calling sessions (Tuesday to Friday by default; Monday is for preparing lists), minus the days off in Settings. Spain's national holidays for 2026–2028 are preset; add regional ones there.
- **Rounds**: a contact who doesn't answer gets up to 5 calls (Settings → Calls per round) over two weeks: call 2 the next calling day, then every other calling day. Calls 1, 3 and 5 are planned for the morning session, 2 and 4 for the afternoon. After the last one it is **Paused** for 90 days, then comes back as a new contact for a new round.
- **Daily limits**: 100 calls a day, 25 of them new, by default. Promised follow-ups and calls after the Loom come first, then tries; new contacts fill what is left. Tries that don't fit move to the next calling day, and Today says how many.
- **After the Loom**: the clinic gets 3 calls: the next calling day in the morning, then two calling days later in the afternoon, then two calling days later in the morning. They come first in the session, with the "after the Loom" opener. After the 3rd unanswered call (no answer, busy or reception only) the clinic is **Paused** for 90 days and then starts again as a new contact, with the first opener; the reply, the Loom link and its date stay on the clinic. A call-back keeps it after the Loom; Meeting set moves it on.
- **Pipeline stages**: Interested (asked for a call-back or is interested), Test, Loom, Meeting, Proposal, Client; closed ones are Lost, Do not call and Wrong number. *Wants the proposal* plans a call two calling days later; *Follow up in 2 days* moves it on again. Stored stage names are unchanged (a meeting is still `demo`, a client `won`); `loom` and `proposal` are new.
- **Upgrading**: data from the earlier version is upgraded on each device when the app starts. Old default settings (30 calls, 4 tries, one Monday–Friday session) become the new defaults; values you changed are kept. Contacts the old version closed after their last unanswered try are paused instead, 90 days from their last call.

## On the call

- **Script for the step**: the call screen shows the Spanish opener for where the clinic is (first call, next call of the round, a promised call-back, after the Loom), then the question for the person who decides, led by the clinic's **opening detail** (a real detail from their website or ads; import it with a column named *Opening detail*, *Hook* or *Gancho*). Edit the wording in Settings → Scripts, separately for clinics, contractors and partners. Add your name and company in Settings → On the call.
- **Last note on top**, then the last calls. **Quick notes** add common facts with a tap (edit them in Settings).
- **Seven results**: No answer, Reception only (both count as a call of the round), Call back, Accepts the test, Meeting set, Refused, Wrong number. Call back and Meeting set offer one-tap times on the next calling days.
- **Test as a patient**: *Accepts the test* asks who agreed and where the video goes, and saves it with the date and time. The test then shows on Today until you mark the message sent.
- **The Loom**: two days after the test message the clinic moves to *Looms to send* on Today (sooner from its page if you like). Write what they replied and when, paste the Loom link (only `http` and `https` links are kept) and tap *I sent the Loom*. Today then shows the clinic under *After the Loom*.
- **Meetings**: after *Meeting set*, on the call screen or the clinic's page, a banner offers *Add to calendar*: a `.ics` file in Spain's time with the clinic's phone, a 15-minute reminder and the Loom link. The clinic's page keeps the button while the meeting is ahead. The call screen shows what to ask in the meeting (totals only, never lists of patients) and the next step: *Wants the proposal*, *Became a client* or *Didn't sign*.
- **Stage and value on each clinic**: the clinic's page shows its pipeline stage; tap a stage to move it (Test and Meeting open the call result, since they need consent or a time). Each move is noted with its date at the top of the notes and can be undone. The value field takes 2497, 2.497 or 2,497; empty means the default from Settings.
- **On the phone**: tap the number to call; when you come back to the app, the results are highlighted. If the phone closed the app during the call, it opens again on the same contact with your note kept (for up to three hours, the same day).
- **On a computer**: Alt+1–7 (⌥ on a Mac) picks a result, Ctrl/⌘+Enter saves a form, Alt+C copies the number, Alt+S skips, Alt+0 undoes. After each call the next number is copied, ready to paste into a softphone (turn this off in Settings).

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
- When someone says not to call again, pick **Refused**: they never come back in the queue. The reason is kept with the call.
- The scripts say who is calling, that it is a sales call, and that they can ask not to be called again. Keep that if you edit them.
- The test as a patient needs their agreement on the call, to the test, the video and a call after; the app keeps who agreed and when. Don't invent symptoms or book real appointments.
- When someone asks to be deleted, use **Erase contact**.
- Sole traders (autónomos) count as individuals: Spain's Ley 11/2022 (art. 66) restricts unsolicited commercial calls to them, and the Lista Robinson applies. Check with a lawyer before calling them at scale.
