# PH3020 Chapter 11 activity: Which substances do the most harm?

Students rate 15 substances on two 0–10 scales on their phones. The instructor view shows the live count and controls reset and CSV export. Reveal screens come next, after the reference and legal-status tables are approved.

- **Student page:** `index.html`
- **Instructor page:** `instructor.html` (not linked from the student page; every action checks the passcode server-side)
- **Backend:** `apps-script/Code.gs`, deployed as a Google Apps Script web app bound to a private Google Sheet
- **Editable data:** `data/substances.json` (names, spoke order), `data/reference.json` (expert scores and provenance), `data/legal.json` (access labels, sources, and verification date)

The instructor passcode is stored only in the Apps Script project's Script Properties. It is not in this repository.

## Backend setup (one time)

1. In your personal Google account, create a Google Sheet named **PH3020 Substance Harm Responses**.
2. In the Sheet, choose **Extensions → Apps Script**. Delete the starter code, paste in all of `apps-script/Code.gs`, and click **Save**.
3. Click **Project Settings** (gear icon) → **Script properties** → **Add script property**:
   - Property: `INSTRUCTOR_PASSCODE`
   - Value: a passphrase you'll use only for this activity (12+ characters)

   Click **Save script properties**.
4. Back in the **Editor**, choose `setup` in the function menu and click **Run**. Approve the authorization prompts (choose your account → Advanced → Go to project → Allow). The log should say "Setup complete" and "Instructor passcode is set." The Sheet now has **Responses** and **Archive** tabs.
5. Click **Deploy → New deployment**. Gear icon → **Web app**. Set **Execute as: Me** and **Who has access: Anyone**. Click **Deploy** and copy the **Web app URL** (it ends in `/exec`).
6. Send that URL to Claude, or paste it into `config.js` in place of `PASTE_YOUR_APPS_SCRIPT_EXEC_URL_HERE`.

If you change `Code.gs` later: **Deploy → Manage deployments → pencil icon → Version: New version → Deploy**. The URL stays the same.

## How it behaves

- Each device gets its own random substance order, kept (with its answers) through Back, refresh, and a dropped connection.
- Each slider starts empty, so a tap is always a real choice, including 0. "I don't know enough to rate this" covers the whole substance; skipped ratings are left out of that substance's averages, and the number who rated it is reported.
- Each submission carries a one-time ID. A retry after a weak connection is counted once.
- **Reset** (type RESET to confirm) moves current responses to the Archive tab and starts a new session. Any device that submitted in a rehearsal can submit again in the new session.
- CSV export downloads the current session's raw ratings, one row per student.

## Testing

`test/server.js` runs `Code.gs` in Node against in-memory fakes of the Google services. `test/e2e.py` drives the real pages in headless Chromium: 18 students on phone-size screens, rehearsal → reset → rejoin, a dropped reply with a retry, refresh mid-activity, explicit zeros, skips, export, and passcode checks.

```
python3 test/e2e.py
```
