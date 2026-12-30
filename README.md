# Kerala Non-IT Job Outreach Tracker

Track WhatsApp outreach, replies, emails, CVs, interviews, and follow-ups across 110 Kerala Non-IT companies — with **free Vercel hosting** and **mobile ↔ laptop sync via Google Sheets (Apps Script)**.

## 1. Deploy on Vercel (1 minute)
1. Go to [vercel.com/new](https://vercel.com/new) and sign in with GitHub.
2. Import this repository (`kerala-job-tracker`).
3. Leave Framework Preset as **Other** (no build command needed) and click **Deploy**.
4. Open the live `https://...vercel.app` link on both mobile and laptop.
   - On mobile, tap **Add to Home Screen** to use it like a native app!

## 2. Enable Mobile ↔ Laptop Sync via Google Sheets (Free)
1. Open your Google Sheet (`Kerala Non-IT Companies - WhatsApp Chance Numbers`).
2. Click **Extensions → Apps Script**.
3. Replace everything in `Code.gs` with the contents of [`Code.gs`](./Code.gs) from this repo.
4. Change `SYNC_PIN` at the top to your own secret PIN (e.g. `"9482"`).
5. Click **Deploy → New deployment**:
   - Type: **Web app**
   - Execute as: **Me**
   - Who has access: **Anyone**
6. Authorize permissions and copy the generated **Web app URL** (ends with `/exec`).
7. On your live Vercel website, click **Sheet Sync** → paste the **Web app URL** and your **PIN** → click **Save & Pull**.
8. Repeat step 7 on your other device (mobile/laptop). From then on, every mark/toggle auto-syncs to Google Sheets and auto-refreshes when you switch back to the tab!

## Tabs Created Automatically in Your Sheet
- `App_State`: Full chunked JSON backup for instant cross-device state restore
- `Tracker`: Clean readable mirror of all 110+ companies & outreach statuses
- `Activity_Log`: Chronological log of actions sent/received
