-- FORCE ROW LEVEL SECURITY for the theme tables (P3-04b; see 0001). A published version never
-- changes (see 0012): the app role may only read and add versions and their images.
ALTER TABLE "theme_drafts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "theme_versions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "theme_version_media" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'zkzok_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON "theme_versions" FROM zkzok_app;
    REVOKE UPDATE, TRUNCATE ON "theme_version_media" FROM zkzok_app;
  END IF;
END
$$;
