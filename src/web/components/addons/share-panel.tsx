import type { Addon } from "@shared/api.ts";
import { ExternalLinkIcon, Share2Icon } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { CopyButton } from "../copy-button.tsx";

function UrlField({
  label,
  value,
  description,
}: {
  label: string;
  value: string;
  description?: string;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <InputGroup>
        <InputGroupInput
          id={id}
          readOnly
          value={value}
          className="font-mono text-xs"
          onFocus={(e) => e.currentTarget.select()}
        />
        <InputGroupAddon align="inline-end">
          <CopyButton
            value={value}
            label={`Copy ${label.toLowerCase()}`}
            iconOnly
            variant="ghost"
            size="icon-xs"
          />
        </InputGroupAddon>
      </InputGroup>
      {description && <FieldDescription>{description}</FieldDescription>}
    </Field>
  );
}

/** Everything the owner needs to hand an addon to its recipient. */
export function SharePanel({ addon }: { addon: Addon }) {
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        <CopyButton
          value={addon.pageUrl}
          label="Copy install link"
          variant="default"
          size="default"
        />
        {canShare && (
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              void navigator
                .share({ title: `${addon.name} for ${addon.recipient}`, url: addon.pageUrl })
                .catch(() => undefined)
            }
          >
            <Share2Icon data-icon="inline-start" aria-hidden />
            Share…
          </Button>
        )}
        <Button
          variant="outline"
          nativeButton={false}
          render={<a href={addon.pageUrl} target="_blank" rel="noreferrer" />}
        >
          <ExternalLinkIcon data-icon="inline-start" aria-hidden />
          Open install page
        </Button>
      </div>
      <UrlField
        label="Install page"
        value={addon.pageUrl}
        description={`Send this to ${addon.recipient}: it's their personal install page. Treat it like a password; anyone with the link can use the addon.`}
      />
      <UrlField
        label="Manifest URL"
        value={addon.manifestUrl}
        description="For adding the addon by URL (Nuvio, Stremio web)."
      />
      <UrlField
        label="Stremio link"
        value={addon.stremioUrl}
        description="Opens Stremio directly on a device where it's installed."
      />
    </div>
  );
}
