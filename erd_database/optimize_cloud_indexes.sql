-- ============================================================
-- bibitunggul.id - Optimasi Index PostgreSQL Cloud
-- Menambahkan index untuk mempercepat kueri filter, sorting,
-- dan agregasi statistik dasbor pada server produksi cloud.
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_products_active    ON public.products(is_active);
CREATE INDEX IF NOT EXISTS idx_products_price     ON public.products(price);
CREATE INDEX IF NOT EXISTS idx_products_created   ON public.products(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_created_at  ON public.orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status      ON public.orders(status);
