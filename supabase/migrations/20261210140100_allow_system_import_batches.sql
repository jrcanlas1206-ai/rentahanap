-- Scheduled system imports do not belong to an interactive user account.
alter table public.property_import_batches alter column created_by drop not null;
