-- المرحلة الأولى لنظام المندوب الميداني: معارض، زيارات، حضور وانصراف.

CREATE TABLE "zones" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "zones_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "sub_zones" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "zone_id" INTEGER NOT NULL,
    CONSTRAINT "sub_zones_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "merchants" (
    "id" SERIAL NOT NULL,
    "business_name" TEXT NOT NULL,
    "owner_name" TEXT,
    "phone" TEXT NOT NULL,
    "whatsapp_phone" TEXT,
    "city" TEXT,
    "address" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "status" TEXT NOT NULL DEFAULT 'LEAD_PENDING_REVIEW',
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "notes" TEXT,
    "custom_field_values" JSONB,
    "zone_id" INTEGER,
    "sub_zone_id" INTEGER,
    "assigned_rep_id" INTEGER,
    "created_by_rep_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "merchants_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "visits" (
    "id" SERIAL NOT NULL,
    "client_id" TEXT NOT NULL,
    "merchant_id" INTEGER NOT NULL,
    "rep_id" INTEGER NOT NULL,
    "visit_date" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "notes" TEXT,
    "order_amount" DOUBLE PRECISION,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "accuracy_m" DOUBLE PRECISION,
    "distance_m" DOUBLE PRECISION,
    "gps_verified" BOOLEAN NOT NULL DEFAULT false,
    "photo_url" TEXT,
    "next_visit_at" TIMESTAMP(3),
    "visited_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "visits_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "rep_attendance" (
    "id" SERIAL NOT NULL,
    "rep_id" INTEGER NOT NULL,
    "date" TEXT NOT NULL,
    "start_at" TIMESTAMPTZ(6),
    "start_lat" DOUBLE PRECISION,
    "start_lng" DOUBLE PRECISION,
    "start_accuracy" DOUBLE PRECISION,
    "end_at" TIMESTAMPTZ(6),
    "end_lat" DOUBLE PRECISION,
    "end_lng" DOUBLE PRECISION,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    CONSTRAINT "rep_attendance_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "zones_name_city_key" ON "zones"("name", "city");
CREATE UNIQUE INDEX "sub_zones_zone_id_name_key" ON "sub_zones"("zone_id", "name");
CREATE UNIQUE INDEX "merchants_phone_key" ON "merchants"("phone");
CREATE INDEX "merchants_assigned_rep_id_status_idx" ON "merchants"("assigned_rep_id", "status");
CREATE INDEX "merchants_zone_id_sub_zone_id_idx" ON "merchants"("zone_id", "sub_zone_id");
CREATE UNIQUE INDEX "visits_client_id_key" ON "visits"("client_id");
CREATE UNIQUE INDEX "visits_merchant_id_rep_id_visit_date_key" ON "visits"("merchant_id", "rep_id", "visit_date");
CREATE INDEX "visits_rep_id_visited_at_idx" ON "visits"("rep_id", "visited_at");
CREATE UNIQUE INDEX "rep_attendance_rep_id_date_key" ON "rep_attendance"("rep_id", "date");

ALTER TABLE "sub_zones" ADD CONSTRAINT "sub_zones_zone_id_fkey" FOREIGN KEY ("zone_id") REFERENCES "zones"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_zone_id_fkey" FOREIGN KEY ("zone_id") REFERENCES "zones"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_sub_zone_id_fkey" FOREIGN KEY ("sub_zone_id") REFERENCES "sub_zones"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_assigned_rep_id_fkey" FOREIGN KEY ("assigned_rep_id") REFERENCES "Staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_created_by_rep_id_fkey" FOREIGN KEY ("created_by_rep_id") REFERENCES "Staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "visits" ADD CONSTRAINT "visits_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "visits" ADD CONSTRAINT "visits_rep_id_fkey" FOREIGN KEY ("rep_id") REFERENCES "Staff"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "rep_attendance" ADD CONSTRAINT "rep_attendance_rep_id_fkey" FOREIGN KEY ("rep_id") REFERENCES "Staff"("id") ON DELETE CASCADE ON UPDATE CASCADE;
