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
import { formatDateTime, formatRelativeTime } from "@/lib/format";
import { AddonStatusBadge } from "../addons/addon-status-badge.tsx";
import { CopyButton } from "../copy-button.tsx";
import { PageHeader } from "../page-header.tsx";

export function AddonDetailHeader({ addon }: { addon: Addon }) {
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
          <span className="flex items-center gap-2">
            {addon.recipient}
            <AddonStatusBadge enabled={addon.enabled} />
          </span>
        }
        description={
          <>
            {addon.name} · last seen{" "}
            <span title={addon.lastSeenAt ? formatDateTime(addon.lastSeenAt) : undefined}>
              {formatRelativeTime(addon.lastSeenAt)}
            </span>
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
