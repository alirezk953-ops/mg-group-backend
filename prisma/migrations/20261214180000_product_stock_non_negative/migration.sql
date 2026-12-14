-- Prevent negative inventory values at DB level (09-C)
ALTER TABLE "Product"
  ADD CONSTRAINT "Product_stock_non_negative" CHECK ("stock" >= 0),
  ADD CONSTRAINT "Product_showroom_stock_non_negative" CHECK ("showroomStock" >= 0),
  ADD CONSTRAINT "Product_warehouse_stock_non_negative" CHECK ("warehouseStock" >= 0);
