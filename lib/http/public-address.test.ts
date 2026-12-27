import { describe, expect, it } from "vitest";
import { isPublicAddress } from "./public-address";

describe("isPublicAddress", () => {
  it.each(["93.184.216.34", "8.8.8.8", "172.15.0.1", "172.32.0.1", "100.63.0.1", "2606:4700:4700::1111", "2a00:1450:4001:80e::200e"])(
    "allows %s",
    (ip) => expect(isPublicAddress(ip)).toBe(true),
  );

  it.each([
    "127.0.0.1", "0.0.0.0", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "198.18.0.1", "224.0.0.1", "255.255.255.255",
    "::", "::1", "fe80::1", "fe90::1", "febf::1", "fc00::1", "fd12::1", "fec0::1", "ff02::1", "fe80::1%eth0",
  ])("refuses %s", (ip) => expect(isPublicAddress(ip)).toBe(false));

  /** The hole: an internal IPv4 address written as an IPv6 one, in every spelling a URL can carry. */
  it.each(["::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "0:0:0:0:0:ffff:7f00:1", "::7f00:1", "64:ff9b::a9fe:a9fe", "64:ff9b:1::7f00:1", "2002:7f00:1::", "2001:0:7f00:1::"])(
    "refuses %s, which leads to an IPv4 address",
    (ip) => expect(isPublicAddress(ip)).toBe(false),
  );

  it.each(["", "example.com", "127.1", "0x7f000001", "1.2.3"])("refuses %j, which is not an address", (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });
});
