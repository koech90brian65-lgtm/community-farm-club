# Community Farm & Production Club

A responsive community website for farm activities, member teams, and a local points-and-levels demo.

## Run locally

Install Node.js 20.6 or newer. Copy `.env.example` to `.env`, add the adult organizer's private test credentials and the agreed KES membership fee, then run:

```powershell
node --env-file=.env server.mjs
```

Open `http://localhost:3000`.

## Payments

The server supports IntaSend recurring card subscriptions, one-time hosted checkout, and M-Pesa STK Push. Payment records and verified webhook status are stored in Supabase. Configure all environment variables in `.env` locally and as private environment variables on the Node hosting provider. Never commit `.env` or put secret keys in browser code.

Run `supabase/membership_schema.sql` in the organizer's Supabase SQL Editor. Configure an IntaSend webhook at `/api/intasend/webhook` for `subscription_event` and `collection_event`, using the matching private challenge value.

## GitHub Pages

GitHub Pages can publish this website as a static preview. It cannot run `server.mjs`, handle payment API requests, or receive IntaSend webhooks. To enable payments, deploy the Node server to a host that supports HTTPS and private environment variables, then set `SITE_URL` to the public site URL.

See [PAYMENTS.md](PAYMENTS.md) for the organizer's setup steps.
