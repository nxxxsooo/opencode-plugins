#!/usr/bin/env python3
"""Scan repository text for machine-specific paths, identities, hosts and secrets."""

import ipaddress
import os
from pathlib import Path
import re
import subprocess
import sys


RULES = {
    "absolute-home-path": r"(?<!/xdg)/(?:Users|home)/[^/\s<>'\"`]+|(?i:[A-Z]:\\users\\)",
    "personal-documents-path": r"[~]/Documents/",
    "personal-name": r"\b" + "ming" + r"[\s_-]*" + "jian" + r"\b|邵明" + "健",
    "personal-tool": r"\b" + "mj" + r"-(?:files|team|writer|session|accounts)\b",
    "internal-host": r"\b(?:[\w-]+\.)+(?:lan|internal|local|ts\.net)(?=[/:?#\s)\"'`]|$)|\bhtmini\b",
    "personal-model": r"\bgpt-6\.2-(?:sol-ultrafast|astra)\b",
    "vault-reference": r"\bbitwarden\b|\bbw://",
    "private-key": r"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----",
    "access-token": r"\b(?:gh[pousr]_[A-Za-z0-9]{24,}|github_pat_[A-Za-z0-9_]{24,}|sk-[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{12,}|AKIA[A-Z0-9]{16})\b",
    "literal-credential": r"""(?:api[_-]?key|access[_-]?token|secret|password)["']?\s*[:=]\s*["'][A-Za-z0-9_+/=-]{16,}["']""",
}
IPV4 = re.compile(r"(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.])")
EMAIL = re.compile(r"(?<![\w@])[\w.%+-]+@(?:[\w-]+\.)+[a-z]{2,}(?![\w-])", re.IGNORECASE)
# Public project links, package scopes and author credits are intentional.
# Example addresses, the public GitHub SSH endpoint and an upstream npm
# deprecation notice kept in a lockfile are the only email exceptions.
ALLOWED_EMAILS = {"git@github.com", "user@example.com", "pass@gateway.example", "i@izs.me"}
AUTHOR_CREDIT = re.compile(r'''(?:©|Copyright \(c\) \d{4}) Ming''' r'''jian Shao|"author": "Ming''' r'''jian"''')


def main():
    root = Path(subprocess.check_output(["git", "rev-parse", "--show-toplevel"], text=True).strip())
    paths = subprocess.check_output(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], cwd=root)
    rules = {name: re.compile(expr, re.IGNORECASE) for name, expr in RULES.items()}
    found = False
    checked = 0
    for name in sorted({os.fsdecode(path) for path in paths.split(b"\0") if path}):
        path = root / name
        if path.is_symlink():
            data = os.fsencode(os.readlink(path))
        elif path.is_file():
            data = path.read_bytes()
        else:
            continue
        if b"\0" in data:
            continue
        checked += 1
        for number, line in enumerate(data.decode("utf-8", errors="replace").splitlines(), 1):
            uncredited = AUTHOR_CREDIT.sub("", line)
            matches = [key for key, rule in rules.items() if rule.search(uncredited)]
            if any(email.group().lower() not in ALLOWED_EMAILS for email in EMAIL.finditer(line)):
                matches.append("email-address")
            for match in IPV4.finditer(line):
                try:
                    first, second, *_ = ipaddress.IPv4Address(match.group()).packed
                    if first == 10 or (first == 172 and 16 <= second <= 31) or (first, second) == (192, 168):
                        matches.append("private-ipv4")
                        break
                except ValueError:
                    continue
            for rule in matches:
                print(f"{name}:{number}: {rule}")
            found |= bool(matches)
    if not found:
        print(f"Leak check passed ({checked} text files).")
    return int(found)


if __name__ == "__main__":
    sys.exit(main())
