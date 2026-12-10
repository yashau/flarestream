import type { Addon } from "@shared/api.ts";
import { Link } from "@tanstack/react-router";
import { ExternalLinkIcon } from "lucide-react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { ADDON_LABELS } from "@/lib/addon-labels";
import { formatDateTime, formatRelativeTime } from "@/lib/format";
import { useIsAdmin } from "@/lib/me";
import { ownerLabel } from "@/lib/users";
import { AddonStatusBadge } from "../addons/addon-status-badge.tsx";
import { CopyButton } from "../copy-button.tsx";
import { PageHeader } from "../page-header.tsx";

export function AddonDetailHeader({ addon }: { addon: Addon }) {
  const admin = useIsAdmin();
  const person = ownerLabel(addon.owner);
  return (
    <div className="flex flex-col gap-3">
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink render={<Link to="/addons" />}>Addons</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>{addon.recipient}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 break-words">{addon.recipient}</span>
            <AddonStatusBadge enabled={addon.enabled} accountUsable={addon.accountUsable} />
          </span>
        }
        description={
          <>
            {admin && person && `${ADDON_LABELS.person}: ${person} · `}
            {addon.name} ·{" "}
            {addon.lastSeenAt ? (
              <span title={formatDateTime(addon.lastSeenAt)}>
                last seen {formatRelativeTime(addon.lastSeenAt)}
              </span>
            ) : (
              "not used yet"
            )}
          </>
        }
        actions={
          <>
            <CopyButton
              value={addon.pageUrl}
              label="Copy install link"
              variant="default"
              size="default"
            />
            <Button
              variant="outline"
              nativeButton={false}
              render={<a href={addon.pageUrl} target="_blank" rel="noreferrer" />}
            >
              <ExternalLinkIcon data-icon="inline-start" aria-hidden />
              Install page
            </Button>
          </>
        }
      />
    </div>
  );
}
