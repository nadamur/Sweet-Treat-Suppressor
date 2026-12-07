# Budget

A personal daily-allowance tracker. Three pages of plain HTML, CSS and JavaScript,
with one serverless function in front of MongoDB. Deploys to Vercel with no build
step.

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

Everything lives in one document, stored in MongoDB as `budget.state` with the
fixed `_id` of `"state"`:

```jsonc
{
  "_id": "state",
  "updatedAt": 1796681708844,       // used to detect two devices disagreeing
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

### How the pieces fit

### How it syncs

The browser never talks to MongoDB — it cannot, since the driver needs a raw TCP
connection. Instead `api/data.js` runs on Vercel, holds the connection string, and
exposes two calls:

| Request | Does |
| --- | --- |
| `GET /api/data` | returns the stored document, or `null` if there is none yet |
| `PUT /api/data` | writes it, if the caller is not overwriting someone else's newer copy |

The app keeps a copy in browser storage too, so it opens instantly and keeps working
offline. It loads from the database when it starts and whenever it returns to the
foreground, and saves a couple of seconds after your last change. Closing the app
flushes a pending save rather than losing it.

`PUT` carries the `updatedAt` the client last saw. If the stored document is newer
than that, the write is refused with `409` and the stored copy comes back, so a
second device can never silently erase the first. The Setup page then reports a
conflict and waits: **Save to cloud** keeps this device, **Reload from cloud**
replaces it. Export first if you want to keep both.

### Protecting the endpoint

Set `APP_SECRET` and the API rejects anything without a matching `x-app-secret`
header; the app asks for the passphrase once per device and remembers it. Leave
`APP_SECRET` unset and the endpoint is open to anyone who finds the URL, which also
means anyone can overwrite your data.

## Deploying to Vercel

**1. MongoDB.** Create a free M0 cluster at <https://cloud.mongodb.com>. Add a
database user, and under *Network Access* allow `0.0.0.0/0` — Vercel's functions do
not have fixed IPs. Copy the connection string; it looks like
`mongodb+srv://user:password@cluster.xxxxx.mongodb.net/`.

**2. Vercel.** At <https://vercel.com/new>, import this GitHub repository. Framework
preset **Other**; leave the build and output settings empty, since there is nothing
to build. Before deploying, add the environment variables:

| Name | Value |
| --- | --- |
| `MONGODB_URI` | the connection string from step 1 |
| `APP_SECRET` | a passphrase you choose |
| `MONGODB_DB` | optional, defaults to `budget` |

Deploy. Open the URL, go to Setup, enter the passphrase when asked, and fill in your
income and expenses. On a phone, use *Add to Home Screen* for a full-screen icon.

Pushes to `main` redeploy automatically. Changing an environment variable needs a
redeploy to take effect.

## Local development

```sh
node server.js          # http://127.0.0.1:8099
node test-model.js      # checks the allowance and savings maths
```

`server.js` serves the static files and imitates `api/data.js`, keeping the document
in `.dev-data.json` so the app can be exercised without a cluster. Set `APP_SECRET`
first to exercise the passphrase path. Neither file is used by the deployment.
