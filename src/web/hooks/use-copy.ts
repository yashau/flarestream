import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

/** Copy text; toasts on failure (and on success when a message is given). */
export async function copyText(text: string, successMessage?: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    if (successMessage) toast.success(successMessage);
    return true;
  } catch {
    toast.error("Couldn't copy automatically. Select the text and copy it by hand.");
    return false;
  }
}

/** `copied` flips to true for `resetMs` after a successful copy (for icon feedback). */
export function useCopy(resetMs = 1500) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = useCallback(
    async (text: string, successMessage?: string) => {
      const ok = await copyText(text, successMessage);
      if (ok) {
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), resetMs);
      }
      return ok;
    },
    [resetMs],
  );

  return { copied, copy };
}
