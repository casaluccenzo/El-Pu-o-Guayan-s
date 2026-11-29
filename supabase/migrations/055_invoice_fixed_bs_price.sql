-- Migration 055: la factura talonario respeta el precio fijo en Bs.
--
-- Problema (desde que hay products.price_bs, nov 2026): la caja cobra
-- price_bs / tasa en $ (ej. Bs 2.200 / 904,4485 = $2,4324...). issue_invoice
-- redondeaba ese precio unitario a 2 decimales ($2,43) y calculaba el total
-- en Bs como $ redondeado x tasa, así que el talonario decía Bs 2.197,81
-- mientras el ticket POS decía Bs 2.200,00.
--
-- Cambio: el precio unitario se guarda con 10 decimales y total_bs se
-- calcula con la suma sin redondear. total_usd sigue con 2 decimales y la
-- factura sigue mostrando el $ con 2. Las facturas ya emitidas NO se tocan.
--
-- Igual que 043 en todo lo demás. Además pasa a search_path = '' (regla del
-- repo) con los nombres calificados.
BEGIN;

CREATE OR REPLACE FUNCTION public.issue_invoice(
    p_sale_timestamp timestamptz,
    p_client_name    text,
    p_client_rif     text,
    p_client_address text,
    p_client_phone   text,
    p_client_email   text,
    p_payment_method text,
    p_bcv_rate       numeric,
    p_items          jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_role      text := public.get_user_role(auth.uid());
    v_location  uuid := coalesce(public.get_user_location(auth.uid()), '00000000-0000-0000-0000-000000000001');
    v_existing  public.invoices;
    v_new       public.invoices;
    v_items     jsonb := '[]'::jsonb;
    v_item      jsonb;
    v_qty       integer;
    v_price     numeric;
    v_desc      text;
    v_sum_usd   numeric := 0;
    v_total_usd numeric;
    v_base_usd  numeric;
    v_total_bs  numeric;
    v_base_bs   numeric;
    v_number    integer;
BEGIN
    IF v_role NOT IN ('venta', 'admin') THEN
        RAISE EXCEPTION 'Solo caja o administración pueden emitir facturas' USING ERRCODE = '42501';
    END IF;

    -- Bloquea el contador del local antes de mirar si ya hay factura: dos
    -- toques seguidos en "Emitir" para la misma cuenta quedan en fila y el
    -- segundo encuentra la factura del primero en vez de chocar.
    PERFORM 1 FROM public.invoice_counters WHERE location_id = v_location FOR UPDATE;

    SELECT * INTO v_existing FROM public.invoices
     WHERE location_id = v_location AND sale_timestamp = p_sale_timestamp
       AND status = 'emitida';
    IF FOUND THEN
        RETURN public.invoice_public_json(v_existing) || jsonb_build_object('reissued', true);
    END IF;

    IF p_sale_timestamp IS NULL THEN
        RAISE EXCEPTION 'Falta la cuenta a facturar' USING ERRCODE = '22023';
    END IF;
    IF length(trim(coalesce(p_client_name, ''))) = 0 OR length(p_client_name) > 200 THEN
        RAISE EXCEPTION 'Nombre o razón social inválido' USING ERRCODE = '22023';
    END IF;
    IF length(public.invoice_rif_key(p_client_rif)) < 5 OR length(p_client_rif) > 30 THEN
        RAISE EXCEPTION 'Cédula o RIF inválido' USING ERRCODE = '22023';
    END IF;
    IF p_bcv_rate IS NULL OR p_bcv_rate <= 0 THEN
        RAISE EXCEPTION 'Tasa BCV inválida' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 OR jsonb_array_length(p_items) > 100 THEN
        RAISE EXCEPTION 'La factura necesita al menos un producto' USING ERRCODE = '22023';
    END IF;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
        v_desc  := trim(coalesce(v_item->>'desc', ''));
        v_qty   := (v_item->>'qty')::integer;
        v_price := round((v_item->>'price')::numeric, 10);
        IF v_desc = '' OR length(v_desc) > 200 OR v_qty IS NULL OR v_qty <= 0 OR v_qty > 9999
           OR v_price IS NULL OR v_price < 0 THEN
            RAISE EXCEPTION 'Producto inválido en la factura' USING ERRCODE = '22023';
        END IF;
        v_items := v_items || jsonb_build_object(
            'desc', v_desc, 'qty', v_qty, 'price', v_price, 'total', round(v_qty * v_price, 10));
        v_sum_usd := v_sum_usd + v_qty * v_price;
    END LOOP;

    -- Bs sale de la suma sin redondear: así un pastelito de Bs 2.200 fijo
    -- queda en Bs 2.200,00 y no en 2,43 x tasa.
    v_total_usd := round(v_sum_usd, 2);
    v_base_usd  := round(v_total_usd / 1.16, 2);
    v_total_bs  := round(v_sum_usd * p_bcv_rate, 2);
    v_base_bs   := round(v_total_bs / 1.16, 2);

    UPDATE public.invoice_counters
       SET next_number = next_number + 1
     WHERE location_id = v_location
    RETURNING next_number - 1 INTO v_number;
    IF v_number IS NULL THEN
        INSERT INTO public.invoice_counters (location_id, next_number) VALUES (v_location, 2);
        v_number := 1;
    END IF;

    INSERT INTO public.invoices (
        location_id, number, control_number, verify_code, sale_timestamp,
        client_name, client_rif, client_rif_key, client_address, client_phone, client_email,
        payment_method, bcv_rate, items,
        total_usd, base_usd, iva_usd, total_bs, base_bs, iva_bs
    ) VALUES (
        v_location, v_number, '00-' || lpad(v_number::text, 8, '0'),
        upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
        p_sale_timestamp,
        trim(p_client_name), upper(trim(p_client_rif)), public.invoice_rif_key(p_client_rif),
        nullif(trim(coalesce(p_client_address, '')), ''),
        nullif(trim(coalesce(p_client_phone, '')), ''),
        nullif(trim(coalesce(p_client_email, '')), ''),
        nullif(trim(coalesce(p_payment_method, '')), ''),
        p_bcv_rate, v_items,
        v_total_usd, v_base_usd, v_total_usd - v_base_usd,
        v_total_bs, v_base_bs, v_total_bs - v_base_bs
    )
    RETURNING * INTO v_new;

    RETURN public.invoice_public_json(v_new) || jsonb_build_object('reissued', false);
END;
$$;

COMMIT;
