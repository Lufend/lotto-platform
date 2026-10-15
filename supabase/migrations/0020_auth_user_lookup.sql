-- Invitaciones del panel (plan 3, tarea 11): id del usuario de Auth por correo, para dar acceso a quien
-- ya tiene cuenta sin reenviarle una invitación. La API admin de Auth no busca por correo.
-- Solo service role (la Server Action la llama después de requireMember admin); nunca anon/authenticated.
create or replace function auth_user_id_by_email(p_email text)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select u.id from auth.users u
  where p_email is not null and lower(u.email) = lower(trim(p_email))
  order by u.created_at
  limit 1;
$$;

revoke execute on function auth_user_id_by_email(text) from public, anon, authenticated;
grant execute on function auth_user_id_by_email(text) to service_role;
