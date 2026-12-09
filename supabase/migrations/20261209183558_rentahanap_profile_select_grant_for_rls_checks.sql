-- RLS admin-role predicates may read the current user's own profile.
-- profiles RLS remains enabled and exposes only the authenticated user's own row.
GRANT SELECT ON public.profiles TO authenticated;
