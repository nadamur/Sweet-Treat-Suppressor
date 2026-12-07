# Budget

A personal daily-allowance tracker. Three pages, no database, no build step: plain
HTML, CSS and JavaScript that can be dropped straight onto GitHub Pages.

- **Spend** (home) — a calculator. Type what you just spent, hit Subtract.
- **Calendar** — a month grid showing what each day gets.
- **Setup** — income, monthly expenses, savings goal, running savings total.

## How the daily number works

Each month the app works out a pot:

```
income this month − monthly expenses − monthly savings goal = pot
pot ÷ days in the month = number x
```

Income comes from the biweekly amount and one reference payday. Paydays repeat every
14 days from that date, so months holding three paychecks are worth more than months
holding two — the app counts them rather than averaging.

Every day then takes an equal share of whatever is still in the pot:

```
allowance for a day = pot remaining ÷ days remaining
```

At the start of a month that gives every day the same figure, number x. After that:

- **Today's number never moves.** It is fixed before the day's own spending comes
  off, so the figure you saw this morning is the figure you still see tonight.
- **Overspending shows up immediately** on the days after today — they drop to
  absorb it.
- **Underspending is released at the end of the day.** While a day is still running
  the app assumes you may yet spend the rest of it, so the surplus only reaches the
  later days once the day is over.
- Going far enough over pushes later days negative rather than hiding the shortfall.

Nothing needs to be told what day it is, and nothing needs to run overnight. Every
figure is recalculated from the log of amounts plus the current date, so the app is
correct whether you open it daily or once a fortnight.

### End of the month

When a month passes, it is finalised once: its figures are frozen, and
`savings goal + anything left unspent` is added to the running savings total. A
frugal month therefore saves more than the goal. Finished months are listed on the
Calendar page and keep the numbers they had, so editing your income later does not
rewrite history.

A month is only counted if you logged at least one amount in it. A month you never
used the app in is skipped rather than reported as a month where you saved
everything.

## Data

Everything lives in one JSON structure:

```jsonc
{
  "settings": {
    "currency": "$",
    "biweeklyIncome": 2000,
    "referencePayday": "2026-12-04",
    "savingsGoalPerMonth": 500,
    "totalSaved": 5538.25,
    "monthlyExpenses": [{ "id": "a", "label": "Rent", "amount": 1200 }]
  },
  "currentDaily": { "month": "2026-12", "numberX": 70.97, "allowanceToday": 75.25 },
  "months": {
    "2026-12": { "days": { "2026-12-07": [23.4, 5] }, "closed": false }
  },
  "history": [{ "month": "2026-11", "spent": 161.75, "saved": 2538.25 }]
}
```

The browser holds the live copy, so the app works offline and with no account. Use
**Export JSON** on the Setup page to pull a copy out, **Import JSON** to load one
back in.

### Keeping data.json in a repo

GitHub Pages only serves files; a page it hosts cannot write back to the repository
on its own. To have the app maintain a real `data.json`, give it a token.

**Point it at a private repository, not the one serving the site.** If this repo is
public so that Pages works on a free plan, syncing into it would publish your income,
rent and savings at a URL anyone could read. Make a second, private repo — say
`budget-data` — and name that one in the sync settings. The site stays public, the
numbers stay private, and nothing about the code needs to change.

Setting it up:

1. Create a **fine-grained personal access token** at
   <https://github.com/settings/personal-access-tokens/new>.
2. Under *Repository access* choose **Only select repositories** and pick the private
   data repo.
3. Under *Permissions → Repository permissions* set **Contents** to
   **Read and write**. Nothing else is needed.
4. Paste the token, plus `owner/repo` and the branch, into the GitHub sync section of
   the Setup page, on each device you want in sync.

Once it is on, the app pulls whenever it opens or returns to the foreground, and
pushes six seconds after your last change — a burst of entries becomes one commit
rather than several. Closing the app flushes a pending push immediately rather than
losing it.

Edits made while two devices are both carrying unsynced changes cannot be merged
automatically. Rather than silently discarding one side, the Setup page reports a
conflict and waits: **Push now** keeps this device's version, **Pull now** replaces it
with the copy on GitHub. Export first if you want to keep both.

The token is a credential even though the budget data is not. It grants write access
to whatever it is scoped to, which is why step 2 matters. It is kept in browser
storage on the device you typed it into, and is never written into `data.json` or
included in an export. Anyone who unlocks that device can read it, so revoke it from
the same settings page if you lose the phone.

Leave the sync section blank and the app simply stays local.

## Publishing

Push this folder to a repository, then in **Settings → Pages** set the source to
*Deploy from a branch*, branch `main`, folder `/ (root)`. The app is at
`https://<user>.github.io/<repo>/`.

On a phone, open that URL and use *Add to Home Screen*; it runs full screen with its
own icon.

## Local development

```sh
node server.js          # http://127.0.0.1:8099
node test-model.js      # checks the allowance and savings maths
```

Neither file is used by the deployed site.
