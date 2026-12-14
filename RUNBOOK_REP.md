# Runbook — صفحة المندوب والسواق (Rep & Driver)

## 1) إعداد قاعدة البيانات
```bash
npm run db:migrate
# أو
npx prisma migrate deploy
```

## 2) تشغيل السيرفر
```bash
npm run dev
# الإنتاج:
npm run build && npm start
```
- السيرفر: http://localhost:3000
- `/uploads` يخدم صور الزيارات.

## 3) إعداد المستخدمين
- الأدمن: `admin / 1234` (dev).
- أنشئ مندوبين (REP) من Admin → RepsManagement (أو `/api/rep-admin/reps`).
- عيّن PIN (≥4) و zones و `allowedGpsRadiusMeters`.
- السواق (DRIVER): `ahmed`, `mohammed` (staffType=DRIVER) — يستخدمون DeliveryPortal.

## 4) صرف عهدة (Custody)
- Admin → CustodyManager: صرف حمولة (load) للمندوب.
- المندوب: تأكيد استلام (confirm) من RepCustodyTab.
- بيع: RepCustodyTab → “فاتورة بيع” → QR invoice.

## 5) نشر مسارات (Routes)
- Admin → RepRoutesPage: إنشاء/نشر route للمندوب (PUBLISHED) لظهور “مسار اليوم”.

## 6) اختبار على موبايل
- GPS permission must be granted.
- Camera for visit photo.
- QR scan → opens a real PDF invoice (order + sale-proof use server-side PDF with Arabic shaping).
- Invoices tab → “تحميل PDF” downloads `invoice-XXXXXXXX.pdf` directly (no print dialog needed).

## 7) Offline
- Queue stored in localStorage (`rep-offline-queue-v1`).
- Sync on `online` / `focus` / 45s.
- Sync log badge shows pending/failed.

## 8) Troubleshooting
- 403 on `/api/field/*` for driver → expected (drivers use DeliveryPortal).
- 404 on visit-receipt → visit not synced yet.
- Preview (admin) is read-only; writes return 403.
- If GPS radius check skipped, merchant has no coordinates.
```

## 9) Security
- Set strong `JWT_SECRET` (≥32 chars).
- Do not expose dev login buttons in production (`import.meta.env.DEV`).
- Keep `X-Preview-Rep-Id` ADMIN-only.
```