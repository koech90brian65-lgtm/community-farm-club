# IntaSend monthly membership setup

This project now includes an IntaSend recurring **card** subscription, a one-time hosted online checkout, and a one-time M-Pesa STK Push option. A Supabase schema stores subscription records and confirmed card/online/M-Pesa invoices. The webhook confirms subscription or invoice status with IntaSend before saving it. M-Pesa members must make a new payment each month; it does not renew automatically.

## Account owner and credentials

An adult club organizer should own the IntaSend and Supabase accounts, complete account verification and payout setup, choose the monthly membership price, and enter private keys. Do not send keys in chat or place them in `index.html`.

1. Create/sign in to [IntaSend](https://payment.intasend.com/account/signup/) and start with a test secret key.
2. Open the club's Supabase project, go to **SQL Editor**, and run [`supabase/membership_schema.sql`](supabase/membership_schema.sql).
3. Copy `.env.example` to `.env` for local work. Fill in the IntaSend test secret, the agreed KES price, Supabase project URL, Supabase **service-role** key, and a long random webhook challenge. Keep `.env` out of GitHub; `.gitignore` already excludes it.
4. Run `node --env-file=.env server.mjs` with Node 20.6+. Open `http://localhost:3000` to use the local site. A tunnel or deployed HTTPS server is needed for IntaSend to reach the webhook.
5. Deploy this Node server (not just the HTML) on a host with private environment variables and persistent HTTPS. Set `SITE_URL` to the deployed site address.
6. In IntaSend, create a webhook for `https://YOUR-SITE/api/intasend/webhook`, subscribe to both `subscription_event` and `collection_event`, and enter the exact same challenge as `INTASEND_WEBHOOK_CHALLENGE`.
7. Test with IntaSend sandbox credentials. Once the adult organizer approves the amount and account verification is complete, switch to live credentials in the hosting provider's private settings.

## Environment settings

`INTASEND_SECRET_KEY` — private IntaSend server key.  
`INTASEND_PUBLIC_KEY` — IntaSend publishable key used to create hosted checkout sessions.  
`INTASEND_PLAN_AMOUNT_KES` — organizer-approved monthly amount; left blank until chosen.  
`INTASEND_WEBHOOK_CHALLENGE` — long random secret shared only between server and IntaSend webhook settings.  
`SUPABASE_URL` — the project's HTTPS URL.  
`SUPABASE_SERVICE_ROLE_KEY` — private server key; never use the public/anon key here.  
`SITE_URL` — public HTTPS site URL in production.

The browser cannot choose the payment amount. The M-Pesa option sends an STK Push to a Kenyan Safaricom number for the agreed fee. The webhook checks the challenge, fetches the subscription or payment status from IntaSend, and saves status records in Supabase. The database tables have row-level security enabled and no public access policies.

Official docs: [IntaSend subscriptions](https://developers.intasend.com/guides/subscriptions/) · [M-Pesa STK Push](https://developers.intasend.com/guides/collections/mpesa-stk-push/) · [webhooks and challenges](https://developers.intasend.com/guides/webhooks/).
