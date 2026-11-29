# Ideas for later

Features the owner has asked to park. Pick them up from here.

## Import trips automatically (parked Nov 28, 2026)
Goal: let every user do what was done by hand for the owner's 2026 trips. Find trips, show a review screen where each trip and place can be ticked or unticked and dates edited, then import (mark places visited, add trips with dates, keep the earliest "year first visited", never remove anything, no duplicates on re-run).
The owner's one-off version (Gmail connector, review page and generated SQL) is the model for the review screen.

Options, in the suggested order:
1. **Calendar file upload (.ics).** No Google approval needed. Works with Google, Apple and Outlook calendars, and TripIt. Read each event's place and dates and match them to countries, states and national parks.
2. **"Connect Google Calendar" button.** Reading calendar events is a Google *sensitive* scope: a one-time review (about 3–5 business days), no paid security assessment. Needs a privacy section on Help & About and a Google Cloud consent screen. Up to 100 test users before approval.
3. **Forward bookings to trips@whereihavebeen.com.** Resend Inbound plus a Supabase Edge Function. Accept only mail from the account's own address. Reading arbitrary airline and hotel emails reliably needs an AI call (about a cent or two per email, with a monthly cap).
- **Not recommended:** reading users' Gmail directly. Gmail read access is a *restricted* scope that needs an annual third-party security assessment.

## App Store and Google Play (parked Nov 28, 2026)
The installable web app shipped first (v1.25). If people ask for store listings: wrap the same site with Capacitor. Costs: Apple $99/year, Google Play $25 once (new personal Play accounts must first run a 12-tester, 14-day closed test). Apple often rejects website wrappers under guideline 4.2 (Minimum Functionality), so the store version needs real phone features: native photo picker and camera, native push, home-screen widgets (count, this year's trips), offline use, share to Instagram. Start with Google Play.

## Smaller ideas
- Badges for states and national parks; Share my map for states and parks.
- US territories on the States map (the owner said maybe later).
- Western Sahara: decide whether it stays under Africa.
- 6-digit email codes as an alternative to email links.
- Photo stats in the admin console.
- Year-in-review visual (map, route and headline numbers) built from a year's trips.
