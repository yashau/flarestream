import { describe, expect, it } from "vite-plus/test";
import { deviceApp, deviceLocation } from "./device-labels.ts";

describe("deviceApp", () => {
  it("names apps and players, with the system when it shows", () => {
    expect(
      deviceApp(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) StremioShell/4.4.168 Chrome/120.0 Safari/537.36",
      ),
    ).toBe("Stremio · Windows");
    expect(deviceApp("okhttp/4.12.0")).toBe("Android app");
    expect(deviceApp("VLC/3.0.20 LibVLC/3.0.20")).toBe("VLC");
    expect(deviceApp("ExoPlayerLib/2.19.1 (Linux; Android 12) ")).toBe("ExoPlayer · Android");
    expect(deviceApp("AppleCoreMedia/1.0.0.21A329 (iPhone; U; CPU OS 17_0 like Mac OS X)")).toBe(
      "Apple media player · iOS",
    );
    expect(
      deviceApp(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
      ),
    ).toBe("Safari · macOS");
    expect(
      deviceApp("Mozilla/5.0 (Linux; Android 9; SHIELD Android TV) AppleWebKit/537.36 Chrome/120"),
    ).toBe("Chrome · TV");
  });

  it("falls back to the first token, or Unknown", () => {
    expect(deviceApp("SomeTvPlayer/2.1 (custom)")).toBe("SomeTvPlayer");
    expect(deviceApp(null)).toBe("Unknown");
    expect(deviceApp("  ")).toBe("Unknown");
    expect(deviceApp("(weird)")).toBe("Unknown");
  });
});

describe("deviceLocation", () => {
  it("joins city and country", () => {
    expect(deviceLocation({ city: "Amsterdam", country: "NL" })).toBe("Amsterdam, NL");
    expect(deviceLocation({ city: null, country: "NL" })).toBe("NL");
    expect(deviceLocation({ city: null, country: null })).toBe("Unknown");
  });
});
