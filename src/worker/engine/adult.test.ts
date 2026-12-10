import { describe, expect, it } from "vite-plus/test";
import type { MediaMeta } from "../core/types.ts";
import { isAdult, isAdultRelease, titleWordsOf } from "./adult.ts";
import { ruleDropReason } from "./filter.ts";
import { candidate, movieMeta, movieReq, profile } from "./testing.ts";

describe("isAdultRelease", () => {
  it("spots XXX tags, 'porn' and known adult studios / sites", () => {
    expect(isAdultRelease("SiteName.24.01.15.Jane.Doe.XXX.1080p.MP4-GRP")).toBe(true);
    expect(isAdultRelease("Some Title [Porn] 720p")).toBe(true);
    expect(isAdultRelease("Brazzers.24.03.02.Scene.Name.1080p")).toBe(true);
    expect(isAdultRelease("Reality.Kings.24.03.02.Scene.1080p")).toBe(true);
    expect(isAdultRelease("X-Art.Scene.Name.1080p")).toBe(true);
  });

  it("keeps the xXx films and ordinary titles", () => {
    expect(isAdultRelease("xXx.2002.1080p.BluRay.x264-GRP")).toBe(false);
    expect(isAdultRelease("XXX.Return.of.Xander.Cage.2017.2160p.WEB-DL")).toBe(false);
    expect(isAdultRelease("The.Hustler.1961.1080p.BluRay")).toBe(false);
    expect(isAdultRelease("Vixen.2023.1080p.WEB-DL")).toBe(false);
    expect(isAdultRelease("Porno.2019.1080p.WEB-DL")).toBe(false);
    expect(isAdultRelease("The.Penthouse.S01E01.1080p")).toBe(false);
    expect(isAdultRelease("Inception.2010.2160p.UHD.BluRay.REMUX")).toBe(false);
  });

  it("never hides the requested title itself", () => {
    const words = titleWordsOf({ title: "Blacked Out", aliases: [] });
    expect(isAdultRelease("Blacked.Out.2023.1080p", words)).toBe(false);
    expect(isAdultRelease("Blacked.Out.2023.1080p")).toBe(true);
  });

  it("a title TMDB flags as adult is adult whatever the release name", () => {
    expect(isAdult("Some.Film.2020.1080p", { ...movieMeta, adult: true })).toBe(true);
    expect(isAdult("Some.Film.2020.1080p", movieMeta)).toBe(false);
  });
});

describe("adult content in the filter rules", () => {
  const adultMeta: MediaMeta = { ...movieMeta, adult: true };
  const plain = candidate("Inception.2010.1080p.BluRay.x264-GRP");
  const tagged = candidate("Inception.2010.XXX.Parody.1080p.WEB-DL");

  it("hides adult releases and adult titles by default", () => {
    expect(ruleDropReason(tagged, profile(), movieReq, movieMeta)).toBe("adult");
    expect(ruleDropReason(plain, profile(), movieReq, adultMeta)).toBe("adult");
    expect(ruleDropReason(plain, profile(), movieReq, movieMeta)).toBeNull();
  });

  it("hides them even when already in the person's library", () => {
    const mine = { ...tagged, inLibrary: true };
    expect(ruleDropReason(mine, profile(), movieReq, movieMeta)).toBe("adult");
  });

  it("shows them when the addon switches adult content on", () => {
    const on = profile({ showAdult: true });
    expect(ruleDropReason(tagged, on, movieReq, movieMeta)).toBeNull();
    expect(ruleDropReason(plain, on, movieReq, adultMeta)).toBeNull();
  });
});
