-- Second Visit: restrict business creation to the Super Admin invitation flow.
-- Existing businesses, memberships, programmes, cards and transactions are untouched.
begin;

-- The legacy browser-callable function allowed every authenticated user to create a workspace.
-- Keep the function for backwards compatibility, but remove client execution rights.
revoke all on function public.sv_create_business(text, text) from public, anon, authenticated;

commit;
