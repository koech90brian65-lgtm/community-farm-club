import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { timingSafeEqual } from "node:crypto";

const root = fileURLToPath(new URL(".", import.meta.url));
const port = Number(process.env.PORT || 3000);
const secretKey = process.env.INTASEND_SECRET_KEY;
const publicKey = process.env.INTASEND_PUBLIC_KEY;
const supabaseUrl = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const webhookChallenge = process.env.INTASEND_WEBHOOK_CHALLENGE || "";
const amount = Number(process.env.INTASEND_PLAN_AMOUNT_KES || 0);
const siteUrl = (process.env.SITE_URL || `http://localhost:${port}`).replace(/\/$/, "");
const planName = process.env.INTASEND_PLAN_NAME || "Community Farm Club Monthly";

const sendJson = (res, status, data) => {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
};

async function intasend(path, payload) {
  const response = await fetch(`https://api.intasend.com/api/v1/${path}/`, {
    method: "POST",
    headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error(`IntaSend ${path} failed:`, response.status, JSON.stringify(data));
    throw new Error("IntaSend could not create the subscription. Check the server key and account setup.");
  }
  return data;
}

async function getIntaSendSubscription(id) {
  const response = await fetch(`https://api.intasend.com/api/v1/subscriptions/${encodeURIComponent(id)}/`, {
    headers: { Authorization: `Bearer ${secretKey}` }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error("Could not confirm subscription status with IntaSend.");
  return data;
}

async function supabaseUpsert(table, rows, conflictColumn) {
  if (!rows.length) return;
  const response = await fetch(`${supabaseUrl}/rest/v1/${table}?on_conflict=${conflictColumn}`, {
    method: "POST",
    headers: {
      apikey: supabaseKey,
      Authorization: `Bearer ${supabaseKey}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=minimal"
    },
    body: JSON.stringify(rows)
  });
  if (!response.ok) {
    const message = await response.text();
    console.error(`Supabase ${table} write failed:`, response.status, message.slice(0, 500));
    throw new Error("The membership database could not save this record. Ask the organizer to check setup.");
  }
}

const hasPaymentSetup = () => Boolean(secretKey && supabaseUrl && supabaseKey && webhookChallenge && Number.isFinite(amount) && amount > 0);
const hasOnlineCheckoutSetup = () => hasPaymentSetup() && Boolean(publicKey);
const challengeMatches = (candidate) => {
  const received = Buffer.from(String(candidate || ""));
  const expected = Buffer.from(webhookChallenge);
  return expected.length > 0 && received.length === expected.length && timingSafeEqual(received, expected);
};

async function saveSubscription(data) {
  const customer = data.customer || {};
  const plan = data.plan || {};
  await supabaseUpsert("memberships", [{
    subscription_id: data.subscription_id || data.id,
    reference: data.reference || null,
    customer_id: customer.customer_id || null,
    email: customer.email || null,
    first_name: customer.first_name || null,
    last_name: customer.last_name || null,
    status: data.status || "PENDING",
    amount_kes: Number(plan.amount || amount),
    currency: plan.currency || "KES",
    completed_cycles: Number(data.completed_cycles || 0),
    next_date: data.next_date || null,
    fail_reason: data.fail_reason || null,
    updated_at: new Date().toISOString()
  }], "subscription_id");
  const invoices = (data.payments || []).map((payment) => payment.invoice).filter((invoice) => invoice?.invoice_id).map((invoice) => ({
    invoice_id: invoice.invoice_id,
    subscription_id: data.subscription_id || data.id,
    state: invoice.state || null,
    amount_kes: Number(invoice.value || 0),
    currency: invoice.currency || "KES",
    provider_ref: invoice.provider_ref || invoice.mpesa_reference || null,
    created_at: invoice.created_at || null,
    updated_at: invoice.updated_at || null
  }));
  await supabaseUpsert("membership_payments", invoices, "invoice_id");
}

async function saveMpesaPayment(invoice, member = {}) {
  await supabaseUpsert("mpesa_payments", [{
    invoice_id: invoice.invoice_id,
    reference: invoice.api_ref || member.reference,
    member_name: member.name,
    email: member.email,
    phone_number: invoice.account || member.phone_number,
    state: invoice.state,
    amount_kes: Number(invoice.value || amount),
    currency: invoice.currency || "KES",
    provider_ref: invoice.provider_ref || invoice.mpesa_reference || null,
    failed_reason: invoice.failed_reason || null,
    updated_at: invoice.updated_at || new Date().toISOString()
  }], "invoice_id");
}

async function createOnlineCheckout(payload) {
  const response = await fetch("https://api.intasend.com/api/v1/checkout/", {
    method: "POST",
    headers: { "X-IntaSend-Public-API-Key": publicKey, "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("IntaSend checkout failed:", response.status, JSON.stringify(data));
    throw new Error("IntaSend could not create checkout. Check the publishable key and account setup.");
  }
  return data;
}

async function saveOnlinePayment(invoice) {
  const isEmail = String(invoice.account || "").includes("@");
  await supabaseUpsert("online_payments", [{
    invoice_id: invoice.invoice_id,
    reference: invoice.api_ref || null,
    email: isEmail ? invoice.account : null,
    payer_account: invoice.account || null,
    state: invoice.state,
    amount_kes: Number(invoice.value || amount),
    currency: invoice.currency || "KES",
    provider: invoice.provider || null,
    provider_ref: invoice.provider_ref || invoice.mpesa_reference || null,
    failed_reason: invoice.failed_reason || null,
    updated_at: invoice.updated_at || new Date().toISOString()
  }], "invoice_id");
}

async function readBody(req) {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 8_000) throw new Error("Request is too large.");
  }
  return JSON.parse(body || "{}");
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, siteUrl);
  if (req.method === "GET" && url.pathname === "/api/config") {
    if (!hasPaymentSetup()) return sendJson(res, 503, { error: "Payments are not configured." });
    return sendJson(res, 200, { amount, currency: "KES", frequency: "monthly", onlineCheckoutEnabled: hasOnlineCheckoutSetup() });
  }

  if (req.method === "POST" && url.pathname === "/api/intasend/webhook") {
    if (!hasPaymentSetup()) return sendJson(res, 503, { error: "Webhook is not configured." });
    try {
      const event = await readBody(req);
      if (!challengeMatches(event.challenge)) return sendJson(res, 401, { error: "Invalid challenge." });
      if (event.topic === "subscription_event" && (event.subscription_id || event.id)) {
        const verified = await getIntaSendSubscription(event.subscription_id || event.id);
        await saveSubscription(verified);
      } else if (event.topic === "collection_event" && /^(farmclub-mpesa-|farmclub-online-)/.test(String(event.api_ref || ""))) {
        if (!event.invoice_id) return sendJson(res, 400, { error: "Missing invoice ID." });
        const verifiedResult = await intasend("payment/status", { invoice_id: event.invoice_id });
        const invoice = verifiedResult.invoice;
        if (!invoice) return sendJson(res, 500, { error: "Could not confirm invoice." });
        if (invoice.currency !== "KES" || Number(invoice.value) !== amount) return sendJson(res, 400, { error: "Invoice amount or currency did not match." });
        if (String(invoice.api_ref || "").startsWith("farmclub-mpesa-")) await saveMpesaPayment(invoice);
        else if (String(invoice.api_ref || "").startsWith("farmclub-online-")) await saveOnlinePayment(invoice);
      }
      return sendJson(res, 200, { received: true });
    } catch (error) {
      console.error("IntaSend webhook could not be saved:", error);
      return sendJson(res, 500, { error: "Webhook processing failed." });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/subscribe") {
    if (!hasPaymentSetup()) return sendJson(res, 503, { error: "The club organizer has not configured payments and database yet." });
    try {
      const body = await readBody(req);
      const name = String(body.name || "").trim().replace(/\s+/g, " ");
      const email = String(body.email || "").trim().toLowerCase();
      if (name.length < 2 || name.length > 90) return sendJson(res, 400, { error: "Enter your name (2–90 characters)." });
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return sendJson(res, 400, { error: "Enter a valid email address." });

      const nameParts = name.split(" ");
      const firstName = nameParts.shift().slice(0, 45);
      const lastName = (nameParts.join(" ") || firstName).slice(0, 45);
      const reference = `farmclub-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
      const customer = await intasend("subscriptions-customers", {
        email, first_name: firstName, last_name: lastName, country: "KE", reference
      });
      const customerId = customer.id || customer.customer_id;
      if (!customerId) throw new Error("IntaSend did not return a customer ID.");

      const plan = await intasend("subscriptions-plans", {
        name: planName.slice(0, 32), amount, currency: "KES", frequency: 1,
        frequency_unit: "M", billing_cycles: 0,
        redirect_url: `${siteUrl}/?membership=setup`
      });
      const planId = plan.id || plan.plan_id;
      if (!planId) throw new Error("IntaSend did not return a plan ID.");

      const subscription = await intasend("subscriptions", {
        customer_id: customerId, plan_id: planId, reference,
        redirect_url: `${siteUrl}/?membership=setup`
      });
      if (!subscription.setup_url) throw new Error("IntaSend did not return a card setup link.");
      if (!subscription.subscription_id && !subscription.id) throw new Error("IntaSend did not return a subscription ID.");
      await saveSubscription({
        ...subscription,
        subscription_id: subscription.subscription_id || subscription.id,
        reference,
        status: subscription.status || "PENDING",
        customer: { customer_id: customerId, email, first_name: firstName, last_name: lastName },
        plan: { amount, currency: "KES" }
      });
      return sendJson(res, 200, { setup_url: subscription.setup_url });
    } catch (error) {
      console.error("Subscription setup failed:", error);
      return sendJson(res, 500, { error: error.message || "Could not start the subscription." });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/mpesa") {
    if (!hasPaymentSetup()) return sendJson(res, 503, { error: "The club organizer has not configured payments and database yet." });
    try {
      const body = await readBody(req);
      const inputPhone = String(body.phone_number || "").replace(/[\s+()-]/g, "");
      if (!/^(?:254[17]\d{8}|0[17]\d{8})$/.test(inputPhone)) return sendJson(res, 400, { error: "Enter a valid Kenyan Safaricom number, such as 0712345678." });
      const phone = inputPhone.startsWith("0") ? `254${inputPhone.slice(1)}` : inputPhone;
      const reference = `farmclub-mpesa-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
      const result = await intasend("payment/mpesa-stk-push", { amount, phone_number: phone, api_ref: reference });
      const invoice = result.invoice;
      if (!invoice?.invoice_id) throw new Error("IntaSend did not return a payment invoice.");
      if (invoice.currency !== "KES" || Number(invoice.value) !== amount) throw new Error("IntaSend returned a different amount or currency than configured.");
      await saveMpesaPayment(invoice, { phone_number: phone });
      return sendJson(res, 200, { amount, state: invoice.state || "PENDING" });
    } catch (error) {
      console.error("M-Pesa payment setup failed:", error);
      return sendJson(res, 500, { error: error.message || "Could not request an M-Pesa payment." });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/online-checkout") {
    if (!hasOnlineCheckoutSetup()) return sendJson(res, 503, { error: "The club organizer has not configured the IntaSend publishable key and database yet." });
    try {
      const body = await readBody(req);
      const name = String(body.name || "").trim().replace(/\s+/g, " ");
      const email = String(body.email || "").trim().toLowerCase();
      if (name.length < 2 || name.length > 90) return sendJson(res, 400, { error: "Enter your name (2–90 characters)." });
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return sendJson(res, 400, { error: "Enter a valid email address." });
      const [firstName, ...rest] = name.split(" ");
      const reference = `farmclub-online-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
      const checkout = await createOnlineCheckout({
        amount, currency: "KES", email, first_name: firstName.slice(0, 45),
        last_name: (rest.join(" ") || firstName).slice(0, 45),
        api_ref: reference, unique_api_ref: true,
        redirect_url: `${siteUrl}/?payment=online`, host: siteUrl
      });
      if (!checkout.url) throw new Error("IntaSend did not return a checkout URL.");
      return sendJson(res, 200, { url: checkout.url });
    } catch (error) {
      console.error("Online checkout setup failed:", error);
      return sendJson(res, 500, { error: error.message || "Could not start online checkout." });
    }
  }

  if (req.method !== "GET" || url.pathname.startsWith("/api/")) return sendJson(res, 404, { error: "Not found." });
  const requested = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
  const filePath = normalize(join(root, requested));
  if (!filePath.startsWith(root)) return sendJson(res, 403, { error: "Forbidden." });
  try {
    const content = await readFile(filePath);
    const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml" };
    res.writeHead(200, { "Content-Type": types[extname(filePath)] || "application/octet-stream" });
    res.end(content);
  } catch {
    sendJson(res, 404, { error: "Not found." });
  }
});

server.listen(port, () => console.log(`Community Farm Club running at ${siteUrl}`));
