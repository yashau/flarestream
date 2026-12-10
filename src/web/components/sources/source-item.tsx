import { SOURCE_KIND_INFO, type Source, type SourceLastTest } from "@shared/api.ts";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  FlaskConicalIcon,
  LockIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
import { useId } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemTitle,
} from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { sourceSummary } from "@/lib/source-form";
import { formatDateTime, formatRelativeTime } from "@/lib/format";
import { useTestSource, useToggleSource } from "@/lib/sources-api";

const ORIGIN_LABEL: Record<Source["origin"], string> = {
  db: "Added here",
  env: "From Worker secrets",
  builtin: "Built in",
};

/** "API key ••••ab12"; URL secrets hint their host instead: "Addon URL: addon.example/…" */
function secretHint(label: string, hint: string): string {
  if (/url/i.test(label)) return `${label.replace(/\s*\(.*\)$/, "")}: ${hint}/…`;
  return `${label || "Key"} ••••${hint}`;
}

function TestResult({ result }: { result: SourceLastTest }) {
  const Icon = result.ok ? CircleCheckIcon : CircleAlertIcon;
  return (
    <div className="flex min-w-0 flex-col gap-1 text-sm" role="status">
      <p className={`flex items-start gap-1.5 ${result.ok ? "" : "text-destructive"}`}>
        <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {result.ok
            ? `Working: ${result.results} results (${result.withHash} with a hash) in ${result.latencyMs} ms`
            : `Failed after ${result.latencyMs} ms: ${result.error ?? "no details"}`}{" "}
          <span className="text-muted-foreground" title={formatDateTime(result.at)}>
            · tested {formatRelativeTime(result.at)}
          </span>
        </span>
      </p>
      {result.sample.length > 0 && (
        <ul className="ml-5.5 list-disc pl-4 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {result.sample.map((title) => (
            <li key={title}>{title}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface SourceItemProps {
  source: Source;
  onEdit: (source: Source) => void;
  onDelete: (source: Source) => void;
}

export function SourceItem({ source, onEdit, onDelete }: SourceItemProps) {
  const id = useId();
  const test = useTestSource();
  const toggle = useToggleSource();
  const lastTest = source.lastTest;
  const info = SOURCE_KIND_INFO[source.kind];
  const facts = sourceSummary(source);

  return (
    <Item variant="outline" className="flex-wrap">
      <ItemContent className="min-w-48">
        <div className="flex items-start justify-between gap-3">
          <ItemTitle id={`${id}-name`} className="min-w-0 break-words">
            {source.name}
          </ItemTitle>
          <Switch
            checked={source.enabled}
            disabled={source.readOnly || toggle.isPending}
            onCheckedChange={(enabled) => toggle.mutate({ id: source.id, enabled })}
            aria-labelledby={`${id}-name`}
            aria-describedby={source.readOnly ? `${id}-ro` : undefined}
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="secondary">{info?.label ?? source.kind}</Badge>
          <Badge variant="outline">
            {source.readOnly && <LockIcon data-icon="inline-start" aria-hidden />}
            {ORIGIN_LABEL[source.origin]}
          </Badge>
          {!source.enabled && <Badge variant="outline">Off</Badge>}
        </div>
        {(facts.length > 0 || source.keyHint) && (
          <ItemDescription className="line-clamp-none [overflow-wrap:anywhere]">
            {[...facts, source.keyHint ? secretHint(info?.secretLabel ?? "", source.keyHint) : null]
              .filter(Boolean)
              .join(" · ")}
          </ItemDescription>
        )}
        {source.readOnly && (
          <ItemDescription id={`${id}-ro`}>
            {source.origin === "env"
              ? "Set by the Worker's Prowlarr secrets; change it there."
              : "Always available; it can't be changed."}
          </ItemDescription>
        )}
      </ItemContent>
      <ItemActions className="w-full flex-wrap lg:w-auto">
        <Button
          variant="outline"
          size="sm"
          disabled={test.isPending}
          onClick={() => test.mutate(source.id)}
        >
          {test.isPending ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <FlaskConicalIcon data-icon="inline-start" aria-hidden />
          )}
          Test
        </Button>
        {!source.readOnly && (
          <>
            <Button variant="outline" size="sm" onClick={() => onEdit(source)}>
              <PencilIcon data-icon="inline-start" aria-hidden />
              Edit
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive"
              onClick={() => onDelete(source)}
            >
              <Trash2Icon data-icon="inline-start" aria-hidden />
              Delete
            </Button>
          </>
        )}
      </ItemActions>
      {lastTest && (
        <ItemFooter>
          <TestResult result={lastTest} />
        </ItemFooter>
      )}
    </Item>
  );
}
