-- المرحلة 2A: خط سير يومي مستقل لكل مندوب.
-- تمت كتابة الـ DDL يدوياً لتجنب تضمين انحرافات قديمة بين الـ schema والداتابيز.

CREATE TABLE "rep_routes" (
    "id" SERIAL NOT NULL,
    "rep_id" INTEGER NOT NULL,
    "date" TEXT NOT NULL,
    "title" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "notes" TEXT,
    "created_by_id" INTEGER NOT NULL,
    "published_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rep_routes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "rep_route_items" (
    "id" SERIAL NOT NULL,
    "route_id" INTEGER NOT NULL,
    "merchant_id" INTEGER NOT NULL,
    "order_index" INTEGER NOT NULL,
    "planned_from" TIMESTAMPTZ(6),
    "planned_to" TIMESTAMPTZ(6),
    "note" TEXT,

    CONSTRAINT "rep_route_items_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "rep_routes_rep_id_status_idx" ON "rep_routes"("rep_id", "status");
CREATE INDEX "rep_routes_date_status_idx" ON "rep_routes"("date", "status");
CREATE UNIQUE INDEX "rep_routes_rep_id_date_key" ON "rep_routes"("rep_id", "date");
CREATE INDEX "rep_route_items_route_id_order_index_idx" ON "rep_route_items"("route_id", "order_index");
CREATE UNIQUE INDEX "rep_route_items_route_id_merchant_id_key" ON "rep_route_items"("route_id", "merchant_id");

ALTER TABLE "rep_routes" ADD CONSTRAINT "rep_routes_rep_id_fkey" FOREIGN KEY ("rep_id") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rep_routes" ADD CONSTRAINT "rep_routes_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rep_route_items" ADD CONSTRAINT "rep_route_items_route_id_fkey" FOREIGN KEY ("route_id") REFERENCES "rep_routes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "rep_route_items" ADD CONSTRAINT "rep_route_items_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
