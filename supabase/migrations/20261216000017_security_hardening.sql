-- Fixes from the Supabase security advisor on the first live project.
--   * handle_new_user is a SECURITY DEFINER trigger function; nobody needs to
--     call it through the API (/rest/v1/rpc/handle_new_user).
--   * Pin search_path on the two helper functions that lacked it.
revoke execute on function public.handle_new_user() from public, anon, authenticated;
alter function public.set_updated_at() set search_path = public;
alter function public.jsonb_text_array(jsonb) set search_path = public;
