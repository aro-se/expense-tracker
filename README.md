# Expense Tracker

A small, self-hosted expense tracker for my own household, built as an installable
PWA for the iPhone. Snap a receipt, let Claude read it, check the result, done.
The data ends up in a Google Sheet I own, and the receipt itself in my document
archive.

The UI is in German, because that's who uses it.

## Features

- **Receipt scanning** – a photo of a receipt goes to Claude (Haiku 4.5), which
  returns merchant, amount, date and a category from my own category list.
- **Multi-item extraction** – a screenshot with several transactions (e.g. a bank
  statement) becomes several expense entries in one go.
- **Google Sheets as the database** – after signing in with Google the app creates
  its own spreadsheet and keeps it in sync, including custom categories. The sheet
  is the source of truth: a fresh install restores everything from it.
- **Recurring expenses** – templates for rent, subscriptions and the like, also
  synced to the sheet.
- **Receipt archiving** – the original receipt can be filed into
  [Paperless-ngx](https://docs.paperless-ngx.com), and the entry keeps a link to the
  archived document.
- **Offline-first** – entries are stored in IndexedDB and synced when the app opens;
  a service worker makes it installable and usable without a connection.

## Stack

- **Frontend:** vanilla JavaScript, HTML and CSS, no framework, no build step.
- **Backend:** Node.js + Express (`server.js`) – Google OAuth, the Sheets API, the
  Anthropic SDK and the Paperless API.
- **Runs** in Docker on a mini PC at home, published through a Cloudflare Tunnel with
  Cloudflare Access in front, so only my accounts can reach it.

## Configuration

Secrets live in `.env` (not committed):

| Variable | Purpose |
|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Google OAuth for the Sheets API |
| `ANTHROPIC_API_KEY` | receipt and screenshot recognition |
| `PAPERLESS_URL`, `PAPERLESS_API_TOKEN` | receipt archiving (optional) |

OAuth tokens are stored in `data/`, which is not committed either.

```bash
docker build -t expense-app .
docker run -d --env-file .env -v "$PWD/data:/app/data" -p 3000:3000 expense-app
```

## Notes

This is a personal tool, not a product: there is no user management beyond the
Google sign-in and the access control in front of it. If you want to run it
yourself, put it behind something that does authentication.
