drop trigger if exists validate_service_appointment_trigger on public.orders;
create trigger validate_service_appointment_trigger
before insert or update of company_id, fulfillment_type, scheduled_start_at, scheduled_end_at
on public.orders
for each row execute function public.validate_service_appointment();

