"""Time one trusted repository example on Linux, retaining the normal 30-second process limit."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time


ROOT = Path(__file__).resolve().parents[1] / "lean"
CASES = ("Dash", "Connections", "Conformance", "ProofAudit", "ModelTheorems")


def sample(launcher):
    """Sample only this launcher's descendants. Count a wait once per sample, across threads."""
    pending = [launcher]
    seen = set()
    lean_seen = False
    rpc_wait = False
    for pid in pending:
        if pid in seen:
            continue
        seen.add(pid)
        try:
            process = Path(f"/proc/{pid}")
            is_lean = (process / "exe").readlink().name == "lean"
            lean_seen |= is_lean
            for task in (process / "task").iterdir():
                pending.extend(int(n) for n in (task / "children").read_text().split())
                if is_lean:
                    state = (task / "stat").read_text().rsplit(")", 1)[1].split()[0]
                    wait = (task / "wchan").read_text().strip()
                    rpc_wait |= state == "D" and ("rpc" in wait or "nfs" in wait)
        except (FileNotFoundError, ProcessLookupError):
            continue
    return lean_seen, rpc_wait


def diagnose(case, umbrella=False):
    source = ROOT / "Examples" / (case + ".lean")
    raw = source.read_bytes()
    lines = raw.decode().splitlines(keepends=True)
    header = 0
    while header < len(lines) and lines[header].startswith("import "):
        header += 1
    if not header:
        raise ValueError("expected a repository example with a leading Lean import header")
    imports_text = "".join(lines[:header])
    if umbrella:
        imports_text = "import Usl\n" + "".join(line for line in lines[:header] if line.startswith("import Examples."))
    with tempfile.TemporaryDirectory(prefix="usl-lean-timing-") as directory:
        scratch = Path(directory)
        def marker(name):
            target = json.dumps(str(scratch / name), ensure_ascii=False)
            return f"\n#eval show IO Unit from do IO.FS.writeFile {target} (toString (← IO.monoMsNow))\n"
        probe = scratch / source.name
        probe.write_text(imports_text + marker("imports") + "".join(lines[header:]) + marker("body"))
        start = time.monotonic_ns() // 1_000_000
        deadline = start + 30_000
        first_lean = None
        samples = rpc_samples = 0
        timed_out = False
        with (scratch / "output").open("wb") as output:
            proc = subprocess.Popen(["lake", "env", "lean", "--threads=1", str(probe)], cwd=ROOT,
                                    start_new_session=True, stdout=output, stderr=subprocess.STDOUT)
        try:
            while proc.poll() is None:
                now = time.monotonic_ns() // 1_000_000
                if now >= deadline:
                    timed_out = True
                    break
                lean, rpc = sample(proc.pid)
                if lean and first_lean is None:
                    first_lean = now - start
                rpc_samples += rpc
                samples += 1
                try:
                    remaining = (deadline - time.monotonic_ns() // 1_000_000) / 1000
                    proc.wait(timeout=max(0, min(0.1, remaining)))
                except subprocess.TimeoutExpired:
                    pass
        finally:
            if proc.poll() is None:
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                proc.wait(timeout=2)
        end = time.monotonic_ns() // 1_000_000
        def observed(name):
            path = scratch / name
            return int(path.read_text()) if path.exists() and path.stat().st_size else None
        imports, body = observed("imports"), observed("body")
        if any(value is not None and not start <= value <= end for value in (imports, body)):
            raise ValueError("Lean and host monotonic clocks are not comparable")
        status = "TIMEOUT" if timed_out else "OK" if proc.returncode == 0 and body is not None and imports is not None else "ERROR"
        if status == "ERROR":
            with (scratch / "output").open("rb") as output:
                output.seek(max(0, output.seek(0, os.SEEK_END) - 2048))
                print(output.read().decode(errors="replace"), file=sys.stderr)
        return {"case": case, "importMode": "umbrella" if umbrella else "declared",
                "sourceSha256": hashlib.sha256(raw).hexdigest(), "status": status,
                "exitCode": proc.returncode, "deadlineMs": 30_000, "elapsedMs": end - start,
                "firstLeanSampleMs": first_lean, "importsReadyMs": None if imports is None else imports - start,
                "bodyMs": None if body is None or imports is None else body - imports,
                "samples": samples, "leanRpcWaitSamples": rpc_samples}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("case", choices=CASES, default="Dash", nargs="?")
    parser.add_argument("--umbrella", action="store_true", help="compare the same example body using import Usl")
    args = parser.parse_args()
    if not sys.platform.startswith("linux"):
        parser.error("Linux /proc sampling is required")
    result = diagnose(args.case, args.umbrella)
    print(json.dumps(result))
    sys.exit(0 if result["status"] == "OK" else 1)
