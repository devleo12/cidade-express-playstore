-- Public storefront projection. No merchant identity, contact or payment details.
-- Applied transactionally by Supabase migrations. Never restore the public true policy.
CREATE ROLE ce_catalog_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
GRANT ce_catalog_reader TO postgres;
GRANT USAGE ON SCHEMA public, auth TO ce_catalog_reader;
GRANT EXECUTE ON FUNCTION auth.uid(), public.owns_company(uuid), public.is_admin(), public.my_courier_id() TO ce_catalog_reader;

ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
DROP POLICY companies_select_public ON public.companies;
CREATE POLICY companies_select_authorized ON public.companies FOR SELECT TO authenticated
  USING (owner_id = (SELECT auth.uid()) OR (SELECT public.is_admin()));
-- This non-login role can only read the columns below, and only through the views.
CREATE POLICY companies_catalog_projection ON public.companies FOR SELECT TO ce_catalog_reader USING (true);
CREATE POLICY companies_select_anon_storefront ON public.companies FOR SELECT TO anon USING (status = 'aprovado');
REVOKE ALL PRIVILEGES ON public.companies FROM anon, PUBLIC;
-- Remove historical column grants as well as table grants.
DO $$ DECLARE cols text; BEGIN
  SELECT string_agg(quote_ident(attname), ',') INTO cols FROM pg_attribute
  WHERE attrelid='public.companies'::regclass AND attnum>0 AND NOT attisdropped;
  EXECUTE format('REVOKE SELECT (%s), INSERT (%s), UPDATE (%s), REFERENCES (%s) ON public.companies FROM anon, PUBLIC',cols,cols,cols,cols);
END $$;
GRANT SELECT (id,name,description,category,city,state,city_id,rating,review_count,is_open,delivery_time,delivery_fee,
  opening_time,closing_time,days_open,status,logo_url,banner_url,min_order,accept_orders_outside_hours,created_at)
  ON public.companies TO anon;
GRANT SELECT (id,name,description,category,city,state,city_id,rating,review_count,is_open,delivery_time,delivery_fee,
  opening_time,closing_time,days_open,status,logo_url,banner_url,min_order,accept_orders_outside_hours,created_at,
  owner_id,address,cep,phone,latitude,longitude) ON public.companies TO ce_catalog_reader;

-- RLS still applies to the view owner, which has no BYPASSRLS or private financial-column grants.
CREATE VIEW public.public_companies WITH (security_barrier=true,security_invoker=false) AS
SELECT id,name,description,category,city,state,city_id,rating,review_count,is_open,delivery_time,delivery_fee,
  opening_time,closing_time,days_open,status,logo_url,banner_url,min_order,accept_orders_outside_hours,created_at
FROM public.companies WHERE status='aprovado';

-- Contacts needed for a real order are not part of the storefront.
GRANT SELECT (company_id,client_id,courier_id) ON public.orders TO ce_catalog_reader;
CREATE POLICY orders_catalog_contact_participant ON public.orders FOR SELECT TO ce_catalog_reader
USING (client_id=(SELECT auth.uid()) OR public.owns_company(company_id)
  OR courier_id=(SELECT public.my_courier_id()) OR (SELECT public.is_admin()));
CREATE VIEW public.order_companies WITH (security_barrier=true,security_invoker=false) AS
SELECT c.id,c.owner_id,c.name,c.logo_url,c.address,c.city,c.state,c.cep,c.phone,c.latitude,c.longitude
FROM public.companies c WHERE (SELECT auth.uid()) IS NOT NULL AND
  (c.owner_id=(SELECT auth.uid()) OR (SELECT public.is_admin()) OR
    EXISTS(SELECT 1 FROM public.orders o WHERE o.company_id=c.id));

-- Products contain catalog fields, not CPF/Pix/bank credentials. Limit public rows.
DROP POLICY products_select_public ON public.products;
CREATE POLICY products_select_published ON public.products FOR SELECT TO anon,authenticated
USING (is_available IS TRUE AND EXISTS(SELECT 1 FROM public.public_companies c WHERE c.id=company_id));
CREATE POLICY products_select_private ON public.products FOR SELECT TO authenticated
USING (public.owns_company(company_id) OR (SELECT public.is_admin())
  OR EXISTS(SELECT 1 FROM public.order_items oi JOIN public.orders o ON o.id=oi.order_id
    WHERE oi.product_id=products.id));
DROP POLICY addons_select ON public.product_addons;
CREATE POLICY addons_select_catalog ON public.product_addons FOR SELECT TO anon,authenticated
USING (EXISTS(SELECT 1 FROM public.products p WHERE p.id=product_id));
DROP POLICY variations_select ON public.product_variations;
CREATE POLICY variations_select_catalog ON public.product_variations FOR SELECT TO anon,authenticated
USING (EXISTS(SELECT 1 FROM public.products p WHERE p.id=product_id));
DROP POLICY product_images_select ON public.product_images;
CREATE POLICY product_images_select_catalog ON public.product_images FOR SELECT TO anon,authenticated
USING (EXISTS(SELECT 1 FROM public.products p WHERE p.id=product_id));

-- Preserve published media/advertising after restricting the base company rows.
ALTER POLICY ce_market_ads_read ON public.ce_market_ads USING
 ((is_active AND starts_at<=now() AND ends_at>now() AND
   EXISTS(SELECT 1 FROM public.public_companies c WHERE c.id=company_id)) OR public.owns_company(company_id));
ALTER POLICY ce_market_stories_read ON public.ce_market_stories USING
 ((is_active AND expires_at>now() AND EXISTS(SELECT 1 FROM public.public_companies c WHERE c.id=company_id))
   OR public.owns_company(company_id));
ALTER POLICY ce_product_media_read ON public.ce_product_media USING
 (EXISTS(SELECT 1 FROM public.products p WHERE p.id=product_id));

-- Reviews previously exposed order/client/courier identifiers to anonymous visitors.
DROP POLICY reviews_select ON public.reviews;
CREATE POLICY reviews_select_participant ON public.reviews FOR SELECT TO authenticated
USING (client_id=(SELECT auth.uid()) OR public.owns_company(company_id)
  OR courier_id=(SELECT public.my_courier_id()) OR (SELECT public.is_admin()));
CREATE POLICY reviews_catalog_projection ON public.reviews FOR SELECT TO ce_catalog_reader
USING (EXISTS(SELECT 1 FROM public.public_companies c WHERE c.id=company_id));
REVOKE SELECT ON public.reviews FROM anon,PUBLIC;
DO $$ DECLARE cols text; BEGIN
  SELECT string_agg(quote_ident(attname), ',') INTO cols FROM pg_attribute
  WHERE attrelid='public.reviews'::regclass AND attnum>0 AND NOT attisdropped;
  EXECUTE format('REVOKE SELECT (%s) ON public.reviews FROM anon,PUBLIC',cols);
END $$;
GRANT SELECT (id,company_id,company_rating,comment,created_at) ON public.reviews TO ce_catalog_reader;
CREATE VIEW public.public_reviews WITH (security_barrier=true,security_invoker=false) AS
SELECT id,company_id,company_rating,comment,created_at FROM public.reviews;

-- The role needs CREATE only to receive view ownership. No application inherits it.
GRANT CREATE ON SCHEMA public TO ce_catalog_reader;
ALTER VIEW public.public_companies OWNER TO ce_catalog_reader;
ALTER VIEW public.order_companies OWNER TO ce_catalog_reader;
ALTER VIEW public.public_reviews OWNER TO ce_catalog_reader;
REVOKE CREATE ON SCHEMA public FROM ce_catalog_reader;
REVOKE ALL ON public.public_companies,public.order_companies,public.public_reviews FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.public_companies,public.public_reviews TO anon,authenticated;
GRANT SELECT ON public.order_companies TO authenticated;
COMMENT ON VIEW public.public_companies IS 'Approved storefront allowlist. Non-login owner obeys RLS and has no merchant financial-column grants.';
COMMENT ON VIEW public.order_companies IS 'Order participant contacts only. Not a public directory. Owner obeys participant RLS on orders.';
COMMENT ON VIEW public.public_reviews IS 'Published reviews without account/order/courier identifiers.';
NOTIFY pgrst, 'reload schema';
