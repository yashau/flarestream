import { CircleAlertIcon, RotateCwIcon } from "lucide-react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api-client";

interface QueryErrorProps {
  error: unknown;
  title?: string;
  onRetry?: () => void;
}

/** Inline error state for a failed query, with a retry button. */
export function QueryError({ error, title = "Couldn't load this", onRetry }: QueryErrorProps) {
  return (
    <Alert variant="destructive">
      <CircleAlertIcon aria-hidden />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{errorMessage(error)}</AlertDescription>
      {onRetry && (
        <AlertAction>
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RotateCwIcon data-icon="inline-start" aria-hidden />
            Retry
          </Button>
        </AlertAction>
      )}
    </Alert>
  );
}
