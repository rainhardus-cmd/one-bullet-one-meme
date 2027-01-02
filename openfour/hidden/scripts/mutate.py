"""Breaks the contracts in small ways, one at a time, and checks that the tests notice.

usage: python3 scripts/mutate.py [workers] [SlowFuse.sol:94 ...]     needs `forge build` once; the repository is not changed. About twenty minutes.
Prints each change the tests missed as soon as it finds one."""
import re, shutil, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
RULES = [  # (what to look for, what to put there)
    (r" >= ", " > "), (r" > ", " >= "), (r" < ", " <= "), (r" == ", " != "), (r" != ", " == "),
    (r" \+= ", " -= "), (r" -= ", " += "), (r" && ", " || "), (r" \|\| ", " && "),
    (r" \+ ", " - "), (r" - ", " + "), (r"= true;", "= false;"),
    (r"\bguarded \{", "{"),
]
HARMLESS = {  # the changed line: why no test can tell
    "if (amount >= MAX_BUY) amount = MAX_BUY;": "sets the same number again",
    "if (amount >= budget) amount = budget;": "sets the same number again",
    "return w <= 3 minutes ? 3 minutes : w;": "the same number",
    "return b <= MIN_BOND ? MIN_BOND : b > MAX_BOND ? MAX_BOND : b;": "the same number",
    "return b < MIN_BOND ? MIN_BOND : b >= MAX_BOND ? MAX_BOND : b;": "the same number",
    'require(gasleft() > SETTLE_GAS, "more gas");': "one unit of gas",
}
UNREACHABLE = {'require(square, "map");', 'require(ok, "add");', 'require(ok, "power");'}  # safety nets behind the maths
SKIP = re.compile(r"^\s*(//|import|pragma|event|error|for \()|constant |internal pure|interface ")


def mutants():
    for name in ("SlowFuse.sol", "Seats.sol"):
        lines = (HERE / "src" / name).read_text().split("\n")
        for i, line in enumerate(lines):
            code = line.split("//")[0]
            if SKIP.search(line):
                continue
            for pattern, new in RULES:
                for m in re.finditer(pattern, code):
                    yield name, i, line[: m.start()] + new + line[m.end():]
            if re.match(r"\s*require\(.*\);\s*$", code):
                yield name, i, ""


def run(job):
    folder, (name, i, new) = job
    file = folder / "src" / name
    original = (HERE / "src" / name).read_text()
    lines = original.split("\n")
    old, lines[i] = lines[i], new
    file.write_text("\n".join(lines))
    try:
        r = subprocess.run(["forge", "test", "--fuzz-runs", "16", "--no-match-contract", "SealTest", "--fail-fast", "--no-match-test", "test_pairing|test_gas"],
                           cwd=folder, capture_output=True, text=True, timeout=240)
        harmless = new.strip() in HARMLESS or (not new and old.strip() in UNREACHABLE)
        result = "harmless" if harmless else "does not compile" if "Compiler run failed" in r.stdout + r.stderr or "Error: Compiler" in r.stderr else "caught" if r.returncode else "MISSED"
    except subprocess.TimeoutExpired:
        result = "caught"
    file.write_text(original)
    if result == "MISSED":
        print(f"MISSED {name}:{i + 1}\n  - {old.strip()}\n  + {new.strip() or '(line removed)'}", flush=True)
    return result, f"{name}:{i + 1}", old.strip(), new.strip()


def main():
    workers = int(sys.argv[1]) if len(sys.argv) > 1 else 2
    jobs = [j for j in mutants() if len(sys.argv) < 3 or f"{j[0]}:{j[1] + 1}" in sys.argv[2:]]
    print(len(jobs), "changes", flush=True)
    count = {}
    with tempfile.TemporaryDirectory() as t:
        folders = []
        for w in range(workers):
            f = Path(t) / str(w) / "openfour"
            shutil.copytree(HERE, f, ignore=shutil.ignore_patterns("node_modules", "semaphore.js", "demo"))
            shutil.copytree(HERE / "test", f / "test", dirs_exist_ok=True)
            config = (f / "foundry.toml").read_text()
            config = config.replace("../../engine", str((HERE / "../../engine").resolve()))
            (f / "foundry.toml").write_text(config.replace("runs = 64\ndepth = 200", "runs = 6\ndepth = 100"))
            folders.append(f)

        def worker(w):
            return [run((folders[w], job)) for job in jobs[w::workers]]

        with ThreadPoolExecutor(workers) as pool:
            for result in pool.map(worker, range(workers)):
                for kind, *_ in result:
                    count[kind] = count.get(kind, 0) + 1
    print(count)


if __name__ == "__main__":
    main()
