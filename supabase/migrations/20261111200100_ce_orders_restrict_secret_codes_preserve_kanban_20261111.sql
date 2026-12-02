DO $$
DECLARE v_columns text;
BEGIN
 SELECT string_agg(format('%I',column_name),', ' ORDER BY ordinal_position) INTO v_columns
 FROM information_schema.columns
 WHERE table_schema='public' AND table_name='orders'
 AND column_name NOT IN ('pickup_code','delivery_code','customer_pickup_code');
 IF v_columns IS NULL THEN RAISE EXCEPTION 'Nenhuma coluna autorizada'; END IF;
 REVOKE SELECT ON TABLE public.orders FROM authenticated;
 REVOKE SELECT (pickup_code,delivery_code,customer_pickup_code) ON TABLE public.orders FROM authenticated;
 EXECUTE format('GRANT SELECT (%s) ON TABLE public.orders TO authenticated',v_columns);
END;$$;
