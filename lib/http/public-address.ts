import { BlockList, isIP } from "node:net";

/**
 * Whether an IP address is out on the public internet, for requests to an
 * address somebody typed (the importer, §5).
 *
 * **IPv6 is a list of what is allowed, not of what is refused.** An IPv4
 * address can be written inside an IPv6 one in several ways: `new URL()` turns
 * `[::ffff:127.0.0.1]` into `::ffff:7f00:1`, which a pattern for the dotted
 * form missed, so the importer could be pointed at this server's own services
 * (D124). Every such form is outside `2000::/3` or refused by name below.
 */
const PUBLIC_V6 = new BlockList();
PUBLIC_V6.addSubnet("2000::", 3, "ipv6");

const SPECIAL_V6 = new BlockList();
for (const [net, bits] of [
  ["2001::", 23], // protocol assignments, Teredo among them, which carries an IPv4 address
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4, which carries an IPv4 address
  ["3fff::", 20], // documentation
] as const) {
  SPECIAL_V6.addSubnet(net, bits, "ipv6");
}

const SPECIAL_V4 = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], // this network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, cloud metadata among it
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24], // 6to4 relays
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, broadcast among it
] as const) {
  SPECIAL_V4.addSubnet(net, bits, "ipv4");
}

export function isPublicAddress(ip: string): boolean {
  // A zone ("fe80::1%eth0") only ever names a link on this machine.
  if (ip.includes("%")) return false;
  switch (isIP(ip)) {
    case 4:
      return !SPECIAL_V4.check(ip, "ipv4");
    case 6:
      return PUBLIC_V6.check(ip, "ipv6") && !SPECIAL_V6.check(ip, "ipv6");
    default:
      return false;
  }
}
