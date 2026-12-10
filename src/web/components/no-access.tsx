import { LockIcon, LogOutIcon, ShieldIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import type { ReactNode } from "react";
import { SIGN_OUT_URL } from "@/lib/me";
import { isAdminOnlyPath } from "@/lib/nav";

/**
 * Full page for a signed-in email without an invite (403 NO_ACCESS_CODE from /api/me). No
 * sidebar: there is nothing this person may open.
 */
export function NoAccessScreen({ email }: { email: string | null }) {
  return (
    <div className="flex min-h-dvh items-center justify-center p-4">
      <Empty className="max-w-md border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <LockIcon aria-hidden />
          </EmptyMedia>
          <EmptyTitle>No access</EmptyTitle>
          <EmptyDescription>
            {email ? (
              <>
                You're signed in as <strong className="text-foreground">{email}</strong>, which
                hasn't been invited to this FlareStream.
              </>
            ) : (
              "The email you signed in with hasn't been invited to this FlareStream."
            )}{" "}
            Ask the admin for an invite, then reload this page.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" nativeButton={false} render={<a href={SIGN_OUT_URL} />}>
            <LogOutIcon data-icon="inline-start" aria-hidden />
            Sign out
          </Button>
        </EmptyContent>
      </Empty>
    </div>
  );
}

/**
 * A page, or the "admins only" notice when a user opens an admin page directly: the admin page
 * never mounts for them, so its admin-only requests never run.
 */
export function AdminRouteGate({
  admin,
  pathname,
  children,
}: {
  admin: boolean;
  pathname: string;
  children: ReactNode;
}) {
  return !admin && isAdminOnlyPath(pathname) ? <AdminOnlyNotice /> : children;
}

/** Shown in place of an admin-only page when a user opens it directly. */
export function AdminOnlyNotice() {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ShieldIcon aria-hidden />
        </EmptyMedia>
        <EmptyTitle>Admins only</EmptyTitle>
        <EmptyDescription>
          This page is for the admins of this FlareStream. Your addons, templates and debrid
          accounts are in the sidebar.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
