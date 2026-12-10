import { DEVICE_RETENTION_DAYS } from "@shared/api.ts";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { addonDevicesQuery } from "@/lib/api";
import { deviceApp, deviceLocation } from "@/lib/device-labels";
import { formatCount, formatDateTime, formatRelativeTime } from "@/lib/format";
import { QueryError } from "../query-error.tsx";

/** The devices (client IPs) that used this addon's URLs, newest first. */
export function DevicesCard({ addonId }: { addonId: string }) {
  const devices = useQuery(addonDevicesQuery(addonId));
  const now = new Date();

  return (
    <Card>
      <CardHeader>
        <CardTitle>Devices</CardTitle>
        <CardDescription>
          Players and apps that used this addon in the last {DEVICE_RETENTION_DAYS} days, by IP
          address. Request counts are approximate.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {devices.isPending ? (
          <Skeleton className="h-24" aria-busy />
        ) : devices.isError ? (
          <QueryError
            error={devices.error}
            title="Couldn't load devices"
            onRetry={() => void devices.refetch()}
          />
        ) : devices.data.devices.length === 0 ? (
          <p className="text-sm text-muted-foreground">No device has used this addon yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>IP address</TableHead>
                <TableHead>Location</TableHead>
                <TableHead className="hidden md:table-cell">App</TableHead>
                <TableHead className="hidden lg:table-cell">First seen</TableHead>
                <TableHead>Last seen</TableHead>
                <TableHead className="text-right">Requests</TableHead>
                <TableHead className="text-right">Plays</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {devices.data.devices.map((d) => (
                <TableRow key={d.ip}>
                  <TableCell className="max-w-48 align-top font-mono text-xs break-all whitespace-normal">
                    {d.ip}
                    <div className="mt-0.5 font-sans text-muted-foreground md:hidden">
                      {deviceApp(d.userAgent)}
                    </div>
                  </TableCell>
                  <TableCell className="align-top whitespace-normal">
                    {deviceLocation(d)}
                    {d.asOrg && (
                      <div className="text-xs text-muted-foreground">
                        {d.asOrg}
                        {d.asn !== null && ` (AS${d.asn})`}
                      </div>
                    )}
                  </TableCell>
                  <TableCell
                    className="hidden align-top whitespace-normal md:table-cell"
                    title={d.userAgent ?? undefined}
                  >
                    {deviceApp(d.userAgent)}
                  </TableCell>
                  <TableCell
                    className="hidden align-top whitespace-nowrap text-muted-foreground lg:table-cell"
                    title={formatDateTime(d.firstSeen)}
                  >
                    {formatRelativeTime(d.firstSeen, now)}
                  </TableCell>
                  <TableCell
                    className="align-top whitespace-nowrap text-muted-foreground"
                    title={formatDateTime(d.lastSeen)}
                  >
                    {formatRelativeTime(d.lastSeen, now)}
                  </TableCell>
                  <TableCell className="text-right align-top tabular-nums">
                    {formatCount(d.requests)}
                  </TableCell>
                  <TableCell className="text-right align-top tabular-nums">
                    {formatCount(d.plays)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
