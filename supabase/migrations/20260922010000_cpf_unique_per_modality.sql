-- Um CPF pode existir em modalidades diferentes, mas somente uma vez em cada
-- modalidade (cliente, entregador ou responsável por empresa).
drop index if exists public.users_cpf_normalized_unique;
drop index if exists public.users_cpf_per_modality_unique;

create unique index users_cpf_per_modality_unique
  on public.users (
    user_type,
    regexp_replace(cpf, '[^0-9]', '', 'g')
  )
  where cpf is not null
    and length(regexp_replace(cpf, '[^0-9]', '', 'g')) = 11
    and user_type in ('client', 'courier', 'company');

-- Mantém a validação do gatilho de cadastro alinhada ao índice acima.
do $$
declare
  v_definition text;
  v_old text := 'select exists(select 1 from public.users where cpf = v_cpf and id <> new.id) into v_duplicate_cpf;';
  v_new text := 'select exists(select 1 from public.users where cpf = v_cpf and user_type = v_user_type and id <> new.id) into v_duplicate_cpf;';
begin
  v_definition := pg_get_functiondef('public.handle_new_user()'::regprocedure);

  if position(v_old in v_definition) > 0 then
    execute replace(v_definition, v_old, v_new);
  end if;
end
$$;

