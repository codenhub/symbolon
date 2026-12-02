import { describe, expect, it } from "vitest";

import { clientNetwork } from "./limits";

describe("clientNetwork", () => {
  it.each([
    [undefined, undefined],
    ["", undefined],
    ["203.0.113.7", "203.0.113.7"],
    // Node.js reports an IPv4 client of a dual-stack socket as an IPv4-mapped IPv6 address.
    ["::ffff:203.0.113.7", "203.0.113.7"],
    ["::FFFF:203.0.113.7", "203.0.113.7"],
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"],
    ["2001:0DB8:0001:0002:ffff:ffff:ffff:ffff", "2001:db8:1:2::/64"],
    ["2001:db8:1:2::1", "2001:db8:1:2::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["2001:db8::", "2001:db8:0:0::/64"],
    ["::1", "0:0:0:0::/64"],
    ["fe80::1%eth0", "fe80:0:0:0::/64"],
  ])("shouldGroup %s as %s", (ip, network) => {
    expect(clientNetwork(ip)).toBe(network);
  });

  // An address no runtime reports is counted as itself rather than merged with others.
  it.each(["1::2::3", "2001:db8:zz::1", "2001:db8"])("shouldKeepTheUnreadable %s", (ip) => {
    expect(clientNetwork(ip)).toBe(ip);
  });
});
