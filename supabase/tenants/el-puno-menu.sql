-- Menú de El Puño Guayanés (20/12/2026, pedido de Gustavo).
-- Pegar TODO en Supabase > proyecto de El Puño > SQL Editor > Run.
--
-- Deja la vitrina con solo 5 productos, precio fijo en bolívares:
--   Pastelito ............ Bs 2.000  (un solo cuadro, sin sabores)
--   Malta retornable ..... Bs 1.000
--   Malta desechable ..... Bs 1.100
--   Papelón con limón .... Bs 1.000
--   Pepsi ................ Bs ????   (cambiar el número abajo antes de correr)
-- y borra los demás productos (sabores de pastel, dulces, otras bebidas).
-- Las ventas viejas NO se tocan: guardan su nombre y su precio. Antes de
-- borrar, se guarda una copia de los productos y de sus movimientos de stock
-- en tablas *_respaldo_20261220, por si hace falta volver atrás.
-- El stock de cada producto se carga después desde la app ("Cargar pasteles"
-- y Reponer), como siempre.

BEGIN;

-- 1. Respaldo (si ya existe de una corrida anterior, no se pisa).
CREATE TABLE IF NOT EXISTS public.products_respaldo_20261220 AS
    SELECT * FROM public.products;
CREATE TABLE IF NOT EXISTS public.stock_movements_respaldo_20261220 AS
    SELECT * FROM public.stock_movements;

-- 2. Los 5 productos del menú (si ya existen, solo se corrige nombre,
--    categoría y precio; el stock que tengan se respeta).
WITH tasa AS (
    SELECT COALESCE(NULLIF((SELECT bcv_rate FROM public.app_config WHERE id = 1), 0), 1) AS bcv
), menu (id, name, category, unit, price_bs, max) AS (
    VALUES
        ('pastelito',          'Pastelito',          'pastelitos', 'unid.',    2000::numeric, 60),
        ('malta',              'Malta Retornable',   'bebidas',    'botellas', 1000::numeric, 24),
        ('malta_desechable',   'Malta Desechable',   'bebidas',    'unid.',    1100::numeric, 24),
        ('papelon_con_limon',  'Papelón con limón',  'bebidas',    'vasos',    1000::numeric, 24),
        ('pepsi',              'Pepsi',              'bebidas',    'unid.',    1000::numeric, 24)  -- <-- PRECIO DE LA PEPSI
)
INSERT INTO public.products (id, name, category, unit, price, price_bs, stock, min, max, initial_stock, updated_at)
SELECT m.id, m.name, m.category, m.unit,
       round(m.price_bs / t.bcv, 2), m.price_bs,
       0, 0, m.max, 0, now()
  FROM menu m CROSS JOIN tasa t
ON CONFLICT (id) DO UPDATE
   SET name       = EXCLUDED.name,
       category   = EXCLUDED.category,
       price      = EXCLUDED.price,
       price_bs   = EXCLUDED.price_bs,
       updated_at = now();

-- 3. Todo lo demás sale de la vitrina.
DELETE FROM public.products
 WHERE id NOT IN ('pastelito', 'malta', 'malta_desechable', 'papelon_con_limon', 'pepsi');

COMMIT;

-- 4. Así queda:
SELECT id, name, category, price_bs AS precio_bs, stock FROM public.products ORDER BY category DESC, name;
