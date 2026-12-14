-- السواقين والمندوبون الميدانيون كلاهما بدور DELIVERY; هذا الحقل يفرّقهم.
-- القيمة الافتراضية REP حتى لا يتأثر المندوبون الحاليون.
ALTER TABLE "Staff" ADD COLUMN "staff_type" TEXT NOT NULL DEFAULT 'REP';
