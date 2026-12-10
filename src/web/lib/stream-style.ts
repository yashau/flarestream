import { PRESET_TEMPLATES, type StreamFormat, type StreamStyle } from "@shared/stream-format.ts";

/**
 * The format after picking a style in the editor. Switching style keeps any custom templates
 * (so switching back loses nothing); switching to Custom with none yet starts from the style
 * that was shown, so the person edits what they already see.
 */
export function nextFormat(current: StreamFormat | undefined, style: StreamStyle): StreamFormat {
  if (style !== "custom") return { ...current, style };
  const shown = current?.style && current.style !== "custom" ? current.style : "default";
  return {
    style,
    name: current?.name || PRESET_TEMPLATES[shown].name,
    description: current?.description || PRESET_TEMPLATES[shown].description,
  };
}
