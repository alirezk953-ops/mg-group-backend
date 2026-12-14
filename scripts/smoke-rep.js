const base = process.env.SMOKE_BASE || "http://localhost:3000";
async function req(path, opts) {
  opts = opts || {};
  const res = await fetch(base + path, opts);
  const text = await res.text();
  let body = text;
  try { body = JSON.parse(text); } catch (e) {}
  return { status: res.status, body: body };
}
(async function () {
  const login = await req("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "admin", pin: "1234" }) });
  console.log("login", login.status);
  if (login.status !== 200) process.exit(1);
  const token = login.body.token;
  const h = { Authorization: "Bearer " + token };
  const reps = await req("/api/rep-admin/reps", { headers: h });
  console.log("reps", reps.status, Array.isArray(reps.body.reps) ? reps.body.reps.length : reps.body);
  const drivers = await req("/api/rep-admin/reps?staffType=DRIVER", { headers: h });
  console.log("drivers", drivers.status, Array.isArray(drivers.body.reps) ? drivers.body.reps.length : drivers.body);
  const rid = reps.body.reps && reps.body.reps[0] ? reps.body.reps[0].id : null;
  const preview = rid ? await req("/api/rep-admin/reps/" + rid + "/preview", { headers: h }) : null;
  console.log("preview", preview ? preview.status : "n/a");
  const fieldMe = rid ? await req("/api/field/me", { headers: Object.assign({}, h, { "X-Preview-Rep-Id": String(rid) }) }) : null;
  console.log("field/me preview", fieldMe ? fieldMe.status : "n/a");
  const receipt = await req("/api/field/visit-receipt/nonexistent");
  console.log("visit-receipt 404", receipt.status);
  const invoice = await req("/api/custody/sale-proof/1/invoice");
  console.log("sale-invoice", invoice.status);
  const ordersRes = await req("/api/orders", { headers: h });
  const orders = Array.isArray(ordersRes.body) ? ordersRes.body : (ordersRes.body.orders || []);
  if (orders.length > 0) {
    const pdfRes = await fetch(base + "/api/orders/" + orders[0].id + "/invoice", { headers: h });
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    console.log("order-invoice-pdf", pdfRes.status, pdfRes.headers.get("content-type"), pdfBuf.slice(0, 5).toString());
  } else {
    console.log("order-invoice-pdf n/a (no orders)");
  }
  console.log("SMOKE DONE");
})().catch(function (e) { console.error("SMOKE ERROR", e.message); process.exit(1); });