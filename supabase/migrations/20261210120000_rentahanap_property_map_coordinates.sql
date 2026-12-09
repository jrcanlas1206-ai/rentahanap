alter table public.properties
  add column if not exists map_latitude double precision,
  add column if not exists map_longitude double precision,
  add column if not exists map_location_precision text not null default 'approximate';

alter table public.properties
  drop constraint if exists properties_map_coordinates_range_check;
alter table public.properties
  add constraint properties_map_coordinates_range_check
  check (
    (map_latitude is null and map_longitude is null)
    or (map_latitude between -90 and 90 and map_longitude between -180 and 180)
  );

alter table public.properties
  drop constraint if exists properties_map_location_precision_check;
alter table public.properties
  add constraint properties_map_location_precision_check
  check (map_location_precision in ('approximate', 'exact'));
