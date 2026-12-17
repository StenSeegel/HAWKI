#!/usr/bin/env python3
"""Compare a PHPUnit JUnit report against the known-failures baseline.

Exit 1 when a test fails that is not listed in the baseline, so a PR is only
blocked by failures it introduced. Known failures that now pass are reported
as notices (remove them from the baseline).

Usage:
    check-known-failures.py <junit.xml> <baseline.txt>
    check-known-failures.py --write <junit.xml> <baseline.txt>   # rewrite the baseline
"""
import sys
import xml.etree.ElementTree as ET


def test_id(tc):
    return f"{tc.get('class')}::{tc.get('name')}"


def parse(junit_path):
    tests, failed, passed, messages = 0, set(), set(), {}
    for tc in ET.parse(junit_path).iter("testcase"):
        tests += 1
        problem = tc.find("failure")
        if problem is None:
            problem = tc.find("error")
        if problem is not None:
            failed.add(test_id(tc))
            messages[test_id(tc)] = (problem.text or problem.get("message") or "").strip()
        elif tc.find("skipped") is None:
            passed.add(test_id(tc))
    return tests, failed, passed, messages


def read_baseline(path):
    header, known = [], set()
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.rstrip("\n")
            if line.startswith("#"):
                header.append(line)
            elif line.strip():
                known.add(line.strip())
    return header, known


def main(argv):
    write = argv[:1] == ["--write"]
    if write:
        argv = argv[1:]
    if len(argv) != 2:
        print(__doc__, file=sys.stderr)
        return 2
    junit_path, baseline_path = argv

    tests, failed, passed, messages = parse(junit_path)
    if tests == 0:
        print("::error::JUnit report contains no tests - did PHPUnit crash?")
        return 1

    header, known = read_baseline(baseline_path)

    if write:
        with open(baseline_path, "w", encoding="utf-8") as fh:
            fh.write("\n".join(header + sorted(failed)) + "\n")
        print(f"Wrote {len(failed)} known failures to {baseline_path}")
        return 0

    new = sorted(failed - known)
    # Only an observed pass counts as fixed; skipped or vanished tests don't.
    fixed = sorted((known & passed) - failed)
    print(f"{tests} tests, {len(failed)} failed, {len(known)} known failures, "
          f"{len(new)} new, {len(fixed)} known failures now passing")

    for tid in fixed:
        print(f"::notice::Now passing, remove from {baseline_path}: {tid}")
    for tid in new:
        first_lines = " | ".join(messages.get(tid, "").splitlines()[:3])
        print(f"::error::New test failure: {tid}: {first_lines[:500]}")
    return 1 if new else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
