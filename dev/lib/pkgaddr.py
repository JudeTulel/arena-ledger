#!/usr/bin/env python3
"""Print the bech32 address of a Gno package path.

Gno derives a package's address as the first 20 bytes of sha256("pkgPath:" +
path), bech32-encoded with the "g" human-readable prefix. Needed locally to
query the realm's bank balance and prove the arena's `backing` matches the
ugnot the realm actually holds.

    python3 dev/lib/pkgaddr.py gno.land/r/<addr>/arena
"""
import hashlib
import sys

CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"
GENERATOR = [0x3B6A57B2, 0x26508E6D, 0x1EA119FA, 0x3D4233DD, 0x2A1462B3]


def polymod(values):
    chk = 1
    for value in values:
        top = chk >> 25
        chk = (chk & 0x1FFFFFF) << 5 ^ value
        for i in range(5):
            chk ^= GENERATOR[i] if ((top >> i) & 1) else 0
    return chk


def hrp_expand(hrp):
    return [ord(c) >> 5 for c in hrp] + [0] + [ord(c) & 31 for c in hrp]


def convertbits(data, frombits, tobits, pad=True):
    acc = 0
    bits = 0
    ret = []
    maxv = (1 << tobits) - 1
    for value in data:
        acc = (acc << frombits) | value
        bits += frombits
        while bits >= tobits:
            bits -= tobits
            ret.append((acc >> bits) & maxv)
    if pad and bits:
        ret.append((acc << (tobits - bits)) & maxv)
    return ret


def encode(hrp, payload):
    data = convertbits(payload, 8, 5)
    values = hrp_expand(hrp) + data
    polymod_value = polymod(values + [0, 0, 0, 0, 0, 0]) ^ 1
    checksum = [(polymod_value >> 5 * (5 - i)) & 31 for i in range(6)]
    return hrp + "1" + "".join(CHARSET[d] for d in data + checksum)


def pkg_address(pkg_path):
    digest = hashlib.sha256(("pkgPath:" + pkg_path).encode()).digest()[:20]
    return encode("g", digest)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: pkgaddr.py <pkgpath>")
    print(pkg_address(sys.argv[1]))
