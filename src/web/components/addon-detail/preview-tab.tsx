import { useQuery } from "@tanstack/react-query";
import { RotateCwIcon } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { previewQuery } from "@/lib/api";
import type { MediaType } from "@/lib/media-id";
import { useIsAdmin } from "@/lib/me";
import { QueryError } from "../query-error.tsx";
import { SwitchRow } from "../switch-row.tsx";
import { PreviewExplainTable } from "./preview-explain.tsx";
import { PreviewForm } from "./preview-form.tsx";
import { PreviewResults } from "./preview-results.tsx";

interface PreviewRequest {
  type: MediaType;
  streamId: string;
}

function PreviewOutput({
  addonId,
  request,
  explain,
}: {
  addonId: string;
  request: PreviewRequest;
  explain: boolean;
}) {
  const preview = useQuery(previewQuery(addonId, request.type, request.streamId, explain));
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
      {preview.data.explain && <PreviewExplainTable explain={preview.data.explain} />}
    </div>
  );
}

export function PreviewTab({ addonId }: { addonId: string }) {
  const [request, setRequest] = useState<PreviewRequest | null>(null);
  const admin = useIsAdmin();
  const [explain, setExplain] = useState(false);
  const id = useId();
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Preview</CardTitle>
          <CardDescription>
            See exactly what this person gets for a title, after their filters and sort order.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <PreviewForm onRun={(type, streamId) => setRequest({ type, streamId })} />
          {admin && (
            <SwitchRow
              id={`${id}-explain`}
              title="Explain every candidate"
              description="Also list what became of each release found: filtered out by which rule, capped at which place, a twin of which stream."
              checked={explain}
              onCheckedChange={setExplain}
            />
          )}
        </CardContent>
      </Card>
      {request && <PreviewOutput addonId={addonId} request={request} explain={admin && explain} />}
    </div>
  );
}
