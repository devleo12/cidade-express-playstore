-- Corrige os 403 das telas administrativas sem reabrir os codigos
-- antifraude nem os documentos dos entregadores para outros perfis.

-- O painel usava orders.*, mas pickup_code e delivery_code foram
-- intencionalmente revogados. A consulta agora usa apenas estas colunas.
GRANT SELECT (id, client_id, company_id, courier_id, status, total_price,
  delivery_fee, delivery_address, delivery_city, delivery_state, notes,
  payment_method, payment_status, coupon_id, discount_amount,
  cancellation_reason, cancelled_by, cancelled_at, created_at, updated_at)
ON public.orders TO authenticated;
GRANT INSERT (client_id, company_id, status, total_price, delivery_fee,
  delivery_address, delivery_city, delivery_state, notes, payment_method,
  coupon_id) ON public.orders TO authenticated;
GRANT SELECT, INSERT ON public.order_items TO authenticated;
GRANT SELECT (id, name) ON public.companies TO authenticated;
GRANT SELECT (id, name, email, phone) ON public.users TO authenticated;

-- Atualizacoes administrativas continuam submetidas a RLS e aos triggers.
GRANT SELECT (id, user_id, approval_status) ON public.couriers TO authenticated;
GRANT UPDATE (approval_status, approved_at, availability_status, is_online)
ON public.couriers TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_list_couriers()
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE v_result JSONB;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Acesso restrito a administradores' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'user_id', c.user_id,
    'nome', COALESCE(c.nome, u.name),
    'telefone', COALESCE(c.telefone, u.phone),
    'cpf', c.cpf,
    'vehicle_type', COALESCE(c.vehicle_type, c.veiculo_tipo),
    'veiculo_tipo', COALESCE(c.veiculo_tipo, c.vehicle_type),
    'approval_status', c.approval_status,
    'availability_status', c.availability_status,
    'status', c.approval_status,
    'is_online', c.is_online,
    'rating', c.rating,
    'total_deliveries', c.total_deliveries,
    'cnh', c.cnh_number,
    'cnh_number', c.cnh_number,
    'cnh_category', c.cnh_category,
    'cnh_expiry', c.cnh_expiry,
    'foto_cnh', c.foto_cnh,
    'selfie', c.selfie,
    'placa', c.placa,
    'vehicle_model', c.vehicle_model,
    'vehicle_year', c.vehicle_year,
    'vehicle_color', c.vehicle_color,
    'bank_name', c.bank_name,
    'created_at', c.created_at,
    'user', jsonb_build_object('name', u.name, 'email', u.email, 'phone', u.phone)
  ) ORDER BY c.created_at DESC), '[]'::jsonb)
  INTO v_result
  FROM public.couriers c
  LEFT JOIN public.users u ON u.id = c.user_id;

  RETURN v_result;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.admin_list_couriers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_couriers() TO authenticated;

