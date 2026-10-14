-- Corrige 0002: los default privileges por esquema no pueden quitar el EXECUTE a PUBLIC
-- (es un default global). Forma global, sin "in schema".
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;

revoke execute on all functions in schema public from public, anon, authenticated;
-- Las políticas RLS evalúan estas dos con los privilegios del invocador.
grant execute on function auth_role(uuid), auth_seller_id(uuid) to authenticated;
