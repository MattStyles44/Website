import { describe, expect, it } from "vitest";

import { bezoekerIp, limietSleutel } from "@/lib/offerte/ip";

describe("bezoekerIp", () => {
  const koppen = new Headers({
    "x-real-ip": " 203.0.113.7 ",
    "x-forwarded-for": "198.51.100.1",
  });

  it("leest alleen de header die de proxy zet", () => {
    expect(bezoekerIp(koppen, "x-real-ip")).toBe("203.0.113.7");
  });

  it("vertrouwt geen header als er geen is ingesteld (geen proxy)", () => {
    expect(bezoekerIp(koppen, undefined)).toBeUndefined();
  });

  it("negeert een ongeldige waarde", () => {
    expect(
      bezoekerIp(new Headers({ "x-real-ip": "geen-ip" }), "x-real-ip"),
    ).toBeUndefined();
    expect(bezoekerIp(new Headers(), "x-real-ip")).toBeUndefined();
  });
});

describe("limietSleutel", () => {
  it("laat een IPv4-adres zoals het is", () => {
    expect(limietSleutel("203.0.113.7")).toBe("203.0.113.7");
  });

  it("telt IPv6 per /64-blok, ook bij verkorte schrijfwijze", () => {
    const sleutel = "2001:db8:aa:1::/64";
    expect(limietSleutel("2001:db8:aa:1::1")).toBe(sleutel);
    expect(limietSleutel("2001:0db8:00aa:0001:ffff:1:2:3")).toBe(sleutel);
    expect(limietSleutel("2001:DB8:AA:1:abcd::9")).toBe(sleutel);
    expect(limietSleutel("::1")).toBe("0:0:0:0::/64");
    expect(limietSleutel("2001:db8::")).toBe("2001:db8:0:0::/64");
  });
});
