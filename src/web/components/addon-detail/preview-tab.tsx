import { useQuery } from "@tanstack/react-query";
import { RotateCwIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { previewQuery } from "@/lib/api";
import type { MediaType } from "@/lib/media-id";
import { QueryError } from "../query-error.tsx";
import { PreviewForm } from "./preview-form.tsx";
import { PreviewResults } from "./preview-results.tsx";

interface PreviewRequest {
  type: MediaType;
  streamId: string;
}

function PreviewOutput({ addonId, request }: { addonId: string; request: PreviewRequest }) {
  const preview = useQuery(previewQuery(addonId, request.type, request.streamId));
  if (preview.isPending) {
    return (
      <div className="flex flex-col gap-2" aria-busy>
        <Skeleton className="h-5 w-64" />
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    );
  }
  if (preview.isError) {
    return (
      <QueryError
        error={preview.error}
        title="Preview failed"
        onRetry={() => void preview.refetch()}
      />
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <Button
          variant="outline"
          size="sm"
          disabled={preview.isFetching}
          onClick={() => void preview.refetch()}
        >
          <RotateCwIcon
            data-icon="inline-start"
            aria-hidden
            className={preview.isFetching ? "animate-spin" : undefined}
          />
          Run again
        </Button>
      </div>
      <PreviewResults result={preview.data} />
    </div>
  );
}

export function PreviewTab({ addonId }: { addonId: string }) {
  const [request, setRequest] = useState<PreviewRequest | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Preview</CardTitle>
          <CardDescription>
            See exactly what this person gets for a title, after their filters and sort order.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PreviewForm onRun={(type, streamId) => setRequest({ type, streamId })} />
        </CardContent>
      </Card>
      {request && <PreviewOutput addonId={addonId} request={request} />}
    </div>
  );
}
