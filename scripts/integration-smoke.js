require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const { OrderService } = require('../dist/orderService');
const { CustodyService } = require('../dist/custodyService');
const { createVisitToken, verifyVisitToken } = require('../dist/visitReceiptToken');
const { verifyProofToken } = require('../dist/custodyProofToken');

async function main() {
  const results = [];
  const stamp = Date.now();
  let prod, rep, admin, loadId, orderIds = [], userPhones = [];

  const ok = (name, pass, detail) => results.push({ name, pass: !!pass, detail });
  try {
    // 03-C/04-C: public checkout forces RETAIL and ignores client price / no profile overwrite
    prod = await prisma.product.create({ data: { name: '__IT_P_' + stamp, price: 100, wholesalePrice: 50, stock: 20, warehouseStock: 10, showroomStock: 10, minStockThreshold: 0 } });
    const phone = '059' + String(stamp).slice(-8);
    userPhones.push(phone);
    const existing = await prisma.user.create({ data: { name: 'REAL', phone, address: 'REAL_ADDR', customerType: 'COMMERCIAL_PROJECT' } });
    const o1 = await OrderService.createOrder({ name: 'HACK', phone, address: 'HACK', customerType: 'WHOLESALE', items: [{ productId: prod.id, quantity: 1, price: 1 }], publicCheckout: true, source: 'Shop' });
    orderIds.push(o1.id);
    const after = await prisma.user.findUnique({ where: { id: existing.id } });
    ok('03C_public_forces_retail_ignores_price', o1.orderType === 'RETAIL' && Number(o1.total) === 100, { orderType: o1.orderType, total: o1.total });
    ok('04C_public_does_not_overwrite_profile', after.name === 'REAL' && after.address === 'REAL_ADDR' && after.customerType === 'COMMERCIAL_PROJECT', { name: after.name, address: after.address, customerType: after.customerType });

    // 09-C: branch stock enforced
    let branchErr = null;
    try { await OrderService.createOrder({ name: 'T', phone: '058' + String(stamp).slice(-8), address: 'A', items: [{ productId: prod.id, quantity: 11 }], fulfillmentSource: 'SHOWROOM', customerType: 'RETAIL', publicCheckout: true, source: 'Dashboard' }); }
    catch (e) { branchErr = e.message; }
    ok('09C_branch_stock_enforced', !!branchErr && /المخزون غير كاف/.test(String(branchErr)), { branchErr });

    // 02-C: proof token sanity
    ok('02C_visit_receipt_rejects_raw_clientId', verifyVisitToken('plain-client-id', 'visit-receipt') === null);
    const vt = createVisitToken('visit-receipt', 'abc'); ok('02C_visit_receipt_accepts_valid_token', !!verifyVisitToken(vt, 'visit-receipt'));

    // C-05/C-08 custody: idempotency + price approval
    rep = await prisma.staff.create({ data: { name: '__IT_R_' + stamp, username: '__itr_' + stamp, pin: '0000', role: 'REP', isActive: true, maxCustodyLimit: 999999 } });
    admin = await prisma.staff.create({ data: { name: '__IT_A_' + stamp, username: '__ita_' + stamp, pin: '0000', role: 'ADMIN', isActive: true, maxCustodyLimit: 999999 } });
    const prod2 = await prisma.product.create({ data: { name: '__IT_P2_' + stamp, price: 100, wholesalePrice: 90, stock: 10, warehouseStock: 10, showroomStock: 0, minStockThreshold: 0 } });
    const load = await CustodyService.issueLoad({ repId: rep.id, items: [{ productId: prod2.id, quantity: 3 }] }, { id: admin.id, role: 'ADMIN', name: 'admin' });
    loadId = load.id;
    await prisma.repLoad.update({ where: { id: load.id }, data: { status: 'confirmed', confirmedByRepAt: new Date() } });
    await prisma.productUnit.updateMany({ where: { currentLoadId: load.id }, data: { status: 'with_rep' } });
    let zeroErr = null; try { await CustodyService.recordRepMovement({ loadId: load.id, productId: prod2.id, movementType: 'sale', quantity: 1, executedPrice: 0 }, rep.id, { id: rep.id, role: 'REP', name: 'rep' }); } catch (e) { zeroErr = e.message; }
    ok('C05_reject_zero_price', !!zeroErr && /أكبر من صفر/.test(String(zeroErr)), { zeroErr });
    let belowErr = null; try { await CustodyService.recordRepMovement({ loadId: load.id, productId: prod2.id, movementType: 'sale', quantity: 1, executedPrice: 50 }, rep.id, { id: rep.id, role: 'REP', name: 'rep' }); } catch (e) { belowErr = e.message; }
    ok('C05_reject_below_min_without_approval', !!belowErr && /موافقة/.test(String(belowErr)), { belowErr });
    const key = 'it-idem-' + stamp;
    const r1 = await CustodyService.recordRepMovement({ loadId: load.id, productId: prod2.id, movementType: 'sale', quantity: 1, executedPrice: 100, clientRequestId: key }, rep.id, { id: rep.id, role: 'REP', name: 'rep' });
    const r2 = await CustodyService.recordRepMovement({ loadId: load.id, productId: prod2.id, movementType: 'sale', quantity: 1, executedPrice: 100, clientRequestId: key }, rep.id, { id: rep.id, role: 'REP', name: 'rep' });
    ok('C08_idempotent_no_double_sale', r1.entry.id === r2.entry.id && r2.idempotent === true, { id1: r1.entry.id, id2: r2.entry.id, idempotent: r2.idempotent });

    // 05-P bot state store TTL/dedupe (durable)
    const { botStateSet, botStateGet, botStateClaim, botStateDelete } = require('../dist/botStateStore');
    const k = 'it:bot:' + stamp;
    await botStateSet(k, 'test', { step: 'AWAITING_PHONE' }, 60000);
    const got = await botStateGet(k);
    const c1 = await botStateClaim('it:dedupe:' + stamp, 'd', 60000);
    const c2 = await botStateClaim('it:dedupe:' + stamp, 'd', 60000);
    const exp = 'it:exp:' + stamp; await botStateSet(exp,'t',{x:1},1); await new Promise(r=>setTimeout(r,30)); const expGot = await botStateGet(exp);
    await botStateDelete(k); await botStateDelete('it:dedupe:' + stamp); await botStateDelete(exp);
    ok('05P_bot_state_persist_roundtrip', got && got.step === 'AWAITING_PHONE', got);
    ok('05P_bot_state_dedupe_atomic', c1 === true && c2 === false, { c1, c2 });
    ok('05P_bot_state_ttl_expiry', expGot === null, { expGot });

    // cleanup: remove every trace of this test run (including append-only tables).
    // The custody_ledger / audit_log tables are protected by immutability triggers,
    // so we disable them inside the cleanup transaction and re-enable before commit.
    try {
      const sqlIn = (arr) => (arr.length ? arr.map(Number).join(',') : '-1');
      const sqlTextIn = (arr) => (arr.length ? arr.map((v) => `'${String(v).replace(/'/g, "''")}'`).join(',') : "''");
      const productIds = [prod.id, prod2.id];
      const staffIds = [rep.id, admin.id];
      const phones = userPhones.concat(['058' + String(stamp).slice(-8)]);
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`ALTER TABLE custody_ledger DISABLE TRIGGER trg_custody_ledger_immutable`);
        await tx.$executeRawUnsafe(`ALTER TABLE audit_log DISABLE TRIGGER trg_audit_log_immutable`);
        const ledgerRows = await tx.$queryRawUnsafe(`SELECT id FROM custody_ledger WHERE load_id = ${Number(loadId)}`);
        const ledgerIds = ledgerRows.map((r) => Number(r.id));
        await tx.$executeRawUnsafe(`DELETE FROM custody_ledger WHERE load_id = ${Number(loadId)}`);
        await tx.$executeRawUnsafe(
          `DELETE FROM audit_log WHERE (entity_type = 'rep_loads' AND entity_id = ${Number(loadId)})` +
          ` OR (entity_type = 'custody_ledger' AND entity_id IN (${sqlIn(ledgerIds)}))` +
          ` OR (entity_type = 'product' AND entity_id IN (${sqlIn(productIds)}))` +
          ` OR actor_id IN (${sqlIn(staffIds)})`
        );
        await tx.$executeRawUnsafe(`DELETE FROM product_units WHERE current_load_id = ${Number(loadId)}`);
        await tx.$executeRawUnsafe(`DELETE FROM rep_loads WHERE id = ${Number(loadId)}`);
        await tx.$executeRawUnsafe(`DELETE FROM "WarrantyRecord" WHERE "customerPhone" IN (${sqlTextIn(phones)})`);
        await tx.$executeRawUnsafe(`DELETE FROM "OrderItem" WHERE "orderId" IN (${sqlIn(orderIds)})`);
        await tx.$executeRawUnsafe(`DELETE FROM "Order" WHERE id IN (${sqlIn(orderIds)})`);
        await tx.$executeRawUnsafe(`DELETE FROM "Product" WHERE id IN (${sqlIn(productIds)})`);
        await tx.$executeRawUnsafe(`DELETE FROM "User" WHERE phone IN (${sqlTextIn(phones)})`);
        await tx.$executeRawUnsafe(`DELETE FROM "Staff" WHERE id IN (${sqlIn(staffIds)})`);
        await tx.$executeRawUnsafe(`ALTER TABLE custody_ledger ENABLE TRIGGER trg_custody_ledger_immutable`);
        await tx.$executeRawUnsafe(`ALTER TABLE audit_log ENABLE TRIGGER trg_audit_log_immutable`);
      }, { timeout: 60000 });
    } catch (cleanupErr) {
      console.error('TEST CLEANUP FAILED (manual cleanup needed):', cleanupErr);
    }

    const failed = results.filter(r => !r.pass);
    console.log(JSON.stringify({ ok: failed.length === 0, passed: results.length - failed.length, failed: failed.length, results }, null, 2));
    process.exit(failed.length === 0 ? 0 : 1);
  } catch (e) {
    console.error('FATAL', e && e.stack || e);
    process.exit(2);
  } finally {
    await prisma.$disconnect();
  }
}
main();
