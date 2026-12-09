-- FORCE ROW LEVEL SECURITY for the team tables (P1-06; see 0001).
ALTER TABLE "team_invitations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "team_invitation_stores" FORCE ROW LEVEL SECURITY;
