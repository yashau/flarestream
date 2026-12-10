import { CheckIcon, CopyIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { Button } from "@/components/ui/button";
import { useCopy } from "@/hooks/use-copy";

type ButtonProps = ComponentProps<typeof Button>;

interface CopyButtonProps {
  value: string;
  /** Visible label; with `iconOnly` it becomes the accessible name. */
  label: string;
  iconOnly?: boolean;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
}

/**
 * Copy-to-clipboard button. Only the icon swaps on success, so the button never changes width;
 * the confirmation is announced to screen readers via a live region.
 */
export function CopyButton({
  value,
  label,
  iconOnly = false,
  variant = "outline",
  size,
  className,
}: CopyButtonProps) {
  const { copied, copy } = useCopy();
  const Icon = copied ? CheckIcon : CopyIcon;
  return (
    <Button
      type="button"
      variant={variant}
      size={size ?? (iconOnly ? "icon-sm" : "sm")}
      className={className}
      aria-label={iconOnly ? label : undefined}
      title={iconOnly ? label : undefined}
      onClick={() => void copy(value)}
    >
      <Icon data-icon="inline-start" aria-hidden />
      {!iconOnly && label}
      <span className="sr-only" aria-live="polite">
        {copied ? "Copied" : ""}
      </span>
    </Button>
  );
}
