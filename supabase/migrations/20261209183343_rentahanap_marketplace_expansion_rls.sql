-- Rentahanap additive marketplace expansion and RLS optimization
-- Existing records are preserved; this migration adds new tables and nullable listing attributes.
CREATE TABLE public.property_favorites (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  property_id uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT property_favorites_pkey PRIMARY KEY (user_id, property_id)
);
ALTER TABLE public.property_favorites ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, DELETE ON public.property_favorites TO authenticated;
CREATE POLICY "Users manage their own favorites" ON public.property_favorites
  FOR ALL TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);
CREATE INDEX property_favorites_property_idx ON public.property_favorites(property_id);

CREATE TABLE public.property_import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  source_name text NOT NULL CHECK (char_length(btrim(source_name)) BETWEEN 2 AND 120),
  source_url text,
  permission_reference text NOT NULL CHECK (char_length(btrim(permission_reference)) BETWEEN 3 AND 500),
  status text NOT NULL DEFAULT 'uploaded' CHECK (status IN ('uploaded','processing','completed','failed','cancelled')),
  total_rows integer NOT NULL DEFAULT 0 CHECK (total_rows >= 0),
  accepted_rows integer NOT NULL DEFAULT 0 CHECK (accepted_rows >= 0),
  rejected_rows integer NOT NULL DEFAULT 0 CHECK (rejected_rows >= 0),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
ALTER TABLE public.property_import_batches ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON public.property_import_batches TO authenticated;
CREATE POLICY "Admins manage authorized import batches" ON public.property_import_batches
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = (SELECT auth.uid()) AND pr.role = 'admin'))
  WITH CHECK (EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = (SELECT auth.uid()) AND pr.role = 'admin'));
CREATE INDEX property_import_batches_created_idx ON public.property_import_batches(created_by, created_at DESC);
CREATE INDEX property_import_batches_status_idx ON public.property_import_batches(status);

CREATE TABLE public.property_import_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.property_import_batches(id) ON DELETE CASCADE,
  external_listing_id text,
  row_number integer NOT NULL CHECK (row_number > 0),
  row_data jsonb NOT NULL CHECK (jsonb_typeof(row_data) = 'object'),
  normalized_title text,
  normalized_address text,
  monthly_rent numeric CHECK (monthly_rent IS NULL OR monthly_rent > 0),
  duplicate_key text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected','duplicate','needs_review')),
  matched_property_id uuid REFERENCES public.properties(id) ON DELETE SET NULL,
  review_notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT property_import_rows_batch_row_unique UNIQUE(batch_id, row_number)
);
ALTER TABLE public.property_import_rows ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.property_import_rows TO authenticated;
CREATE POLICY "Admins manage imported listing rows" ON public.property_import_rows
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = (SELECT auth.uid()) AND pr.role = 'admin'))
  WITH CHECK (EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = (SELECT auth.uid()) AND pr.role = 'admin'));
CREATE INDEX property_import_rows_batch_idx ON public.property_import_rows(batch_id, status);
CREATE INDEX property_import_rows_duplicate_idx ON public.property_import_rows(duplicate_key) WHERE duplicate_key IS NOT NULL;
CREATE UNIQUE INDEX property_import_rows_external_id_idx ON public.property_import_rows(batch_id, external_listing_id) WHERE external_listing_id IS NOT NULL;

ALTER TABLE public.properties
  ADD COLUMN floor_area_sqm numeric CHECK (floor_area_sqm IS NULL OR floor_area_sqm > 0),
  ADD COLUMN advance_months smallint CHECK (advance_months IS NULL OR advance_months BETWEEN 0 AND 12),
  ADD COLUMN amenities text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN house_rules text,
  ADD COLUMN utilities_included boolean,
  ADD COLUMN parking_available boolean,
  ADD COLUMN pet_friendly boolean,
  ADD COLUMN internet_available boolean,
  ADD COLUMN air_conditioning boolean,
  ADD COLUMN rental_duration text,
  ADD COLUMN listing_provider_type text,
  ADD COLUMN source_name text,
  ADD COLUMN source_url text,
  ADD COLUMN source_listing_id text,
  ADD COLUMN permission_reference text,
  ADD COLUMN imported_at timestamptz,
  ADD COLUMN import_batch_id uuid REFERENCES public.property_import_batches(id) ON DELETE SET NULL,
  ADD COLUMN expires_at timestamptz,
  ADD COLUMN last_confirmed_at timestamptz;
ALTER TABLE public.properties
  ADD CONSTRAINT properties_rental_duration_check CHECK (rental_duration IS NULL OR rental_duration IN ('short_term','long_term','monthly')),
  ADD CONSTRAINT properties_provider_type_check CHECK (listing_provider_type IS NULL OR listing_provider_type IN ('direct_owner','authorized_agent','property_manager','partner_feed','admin_import'));
ALTER TABLE public.properties DROP CONSTRAINT properties_status_check;
ALTER TABLE public.properties ADD CONSTRAINT properties_status_check CHECK (status IN ('pending','approved','rejected','rented','expired','archived'));
CREATE INDEX properties_expiry_idx ON public.properties(expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX properties_import_batch_idx ON public.properties(import_batch_id) WHERE import_batch_id IS NOT NULL;
CREATE INDEX properties_source_listing_idx ON public.properties(source_name, source_listing_id) WHERE source_name IS NOT NULL AND source_listing_id IS NOT NULL;
CREATE INDEX properties_location_idx ON public.properties(province, city, barangay);

-- Consolidate overlapping SELECT policies without changing intended visibility.
DROP POLICY "Admins can view all properties" ON public.properties;
DROP POLICY "Owners can view own properties" ON public.properties;
DROP POLICY "Public can view approved properties" ON public.properties;
CREATE POLICY "Public can view approved properties" ON public.properties
  FOR SELECT TO anon USING (status = 'approved');
CREATE POLICY "Authenticated users can view relevant properties" ON public.properties
  FOR SELECT TO authenticated
  USING (
    status = 'approved'
    OR owner_id = (SELECT auth.uid())
    OR EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = (SELECT auth.uid()) AND pr.role = 'admin')
  );

DROP POLICY "Admins can moderate properties" ON public.properties;
DROP POLICY "Owners can update pending properties" ON public.properties;
CREATE POLICY "Owners and admins can update properties" ON public.properties
  FOR UPDATE TO authenticated
  USING (
    (owner_id = (SELECT auth.uid()) AND status = 'pending')
    OR EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = (SELECT auth.uid()) AND pr.role = 'admin')
  )
  WITH CHECK (
    (owner_id = (SELECT auth.uid()) AND status = 'pending')
    OR EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = (SELECT auth.uid()) AND pr.role = 'admin')
  );

DROP POLICY "Owners can view own property images" ON public.property_images;
DROP POLICY "Users can view approved property images" ON public.property_images;
CREATE POLICY "Public can view approved property images" ON public.property_images
  FOR SELECT TO anon
  USING (EXISTS (SELECT 1 FROM public.properties p WHERE p.id = property_images.property_id AND p.status = 'approved'));
CREATE POLICY "Authenticated users can view relevant property images" ON public.property_images
  FOR SELECT TO authenticated
  USING (
    owner_id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.properties p
      WHERE p.id = property_images.property_id
        AND (p.status = 'approved' OR p.owner_id = (SELECT auth.uid()))
    )
  );

DROP POLICY "Admins can view all reports" ON public.reports;
DROP POLICY "Users can view own reports" ON public.reports;
CREATE POLICY "Reporters and admins can view reports" ON public.reports
  FOR SELECT TO authenticated
  USING (
    reporter_id = (SELECT auth.uid())
    OR EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = (SELECT auth.uid()) AND pr.role = 'admin')
  );

DROP POLICY "Users can view own profile" ON public.profiles;
CREATE POLICY "Users can view own profile" ON public.profiles
  FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()));

DROP POLICY "Authenticated users can submit properties" ON public.properties;
CREATE POLICY "Authenticated users can submit properties" ON public.properties
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = (SELECT auth.uid()) AND status = 'pending');

DROP POLICY "Authenticated users can submit reports" ON public.reports;
CREATE POLICY "Authenticated users can submit reports" ON public.reports
  FOR INSERT TO authenticated
  WITH CHECK (reporter_id = (SELECT auth.uid()));
