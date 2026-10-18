-- Plan 5 · revisión final (I2, segunda parte): que el límite `proof:ip` de proof_precheck cuente de verdad.
--
-- En 0032 proof_precheck señala "sin apartados" con la excepción no_reserved_tickets. Una excepción revierte la
-- transacción y con ella el insert de hit_rate_limit, así que justo la consulta negativa (la que revela que un
-- teléfono NO tiene apartados) no contaba en `proof:ip` ni en `proof:phone`: una IP podía barrer teléfonos sin
-- gastar su cubeta. Ahora devuelve boolean (true = el teléfono tiene boletos reserved/in_review en la rifa) y
-- el handler /api/proofs, su único llamador, responde 422 no_reserved_tickets con false, igual que antes.
-- not_found / invalid_input siguen como excepción (no filtran nada y no deben contar); rate_limited también
-- (el contador ya está en el tope).
--
-- Copia exacta de 0032_public_limits_por_rifa.sql; únicos cambios: `returns boolean` y `return false` /
-- `return true` en vez de la excepción no_reserved_tickets. Cambiar el tipo de retorno exige drop + create;
-- security definer, search_path y grants iguales (se repiten al final).

drop function proof_precheck(uuid, uuid, text, text);

-- Antes de subir a Storage. Errores (P0001): not_found | invalid_input | rate_limited.
-- Devuelve false si el teléfono no tiene boletos reserved/in_review en la rifa.
create function proof_precheck(p_tenant_id uuid, p_raffle_id uuid, p_phone text, p_client_ip text)
returns boolean
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if not exists (select 1 from raffles where id = p_raffle_id and tenant_id = p_tenant_id) then
    raise exception using errcode = 'P0001', message = 'not_found';
  end if;
  if length(v_phone) <> 10 then
    raise exception using errcode = 'P0001', message = 'invalid_input';
  end if;
  if not hit_rate_limit('proof:ip:' || coalesce(nullif(btrim(p_client_ip), ''), 'unknown'), 20, interval '10 minutes') then
    raise exception using errcode = 'P0001', message = 'rate_limited';
  end if;
  if not hit_rate_limit('proof:phone:' || p_tenant_id || ':' || v_phone, 5, interval '10 minutes') then
    raise exception using errcode = 'P0001', message = 'rate_limited';
  end if;
  if not exists (
    select 1 from tickets t
    join contacts c on c.id = t.contact_id
    where c.tenant_id = p_tenant_id and c.phone = v_phone
      and t.raffle_id = p_raffle_id and t.status in ('reserved', 'in_review')
  ) then
    return false;
  end if;
  return true;
end;
$$;

revoke execute on function proof_precheck(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function proof_precheck(uuid, uuid, text, text) to service_role;
