"""Bounded Linux CLI workload for the B4 evidence table; emits JSON, not a release verdict."""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import platform
import signal
import subprocess
import tempfile
import time


def process_tree(pid):
    """Sample live processes (not threads), including children spawned by worker threads."""
    pending, seen, rss = [pid], set(), 0
    while pending:
        current = pending.pop()
        if current in seen:
            continue
        proc = Path("/proc") / str(current)
        try:
            status = proc.joinpath("status").read_text()
            for line in status.splitlines():
                if line.startswith("VmRSS:"):
                    rss += int(line.split()[1]) * 1024
            seen.add(current)
            for task in proc.joinpath("task").iterdir():
                pending.extend(map(int, task.joinpath("children").read_text().split()))
        except FileNotFoundError:
            pass  # A process may exit between samples.
    return rss, len(seen)


def measure(command, root):
    with tempfile.TemporaryFile() as stdout, tempfile.TemporaryFile() as stderr:
        start = time.monotonic()
        child = subprocess.Popen(command, cwd=root, stdin=subprocess.DEVNULL,
                                 stdout=stdout, stderr=stderr, start_new_session=True)
        peak_rss, peak_processes = 0, 0
        try:
            while child.poll() is None:
                if time.monotonic() - start > 30:
                    raise TimeoutError("CLI workload exceeded the unchanged 30-second deadline")
                rss, processes = process_tree(child.pid)
                peak_rss, peak_processes = max(peak_rss, rss), max(peak_processes, processes)
                time.sleep(0.01)
            elapsed = (time.monotonic() - start) * 1000
            stdout.seek(0); stderr.seek(0)
            output, errors = stdout.read(1048577), stderr.read(1048577)
            if child.returncode or len(output) + len(errors) > 1048576:
                raise RuntimeError(f"CLI failed or exceeded output budget: exit={child.returncode}")
            value = json.loads(output)
            assert value["result"]["context"]["target"]["status"] == "FOUND"
            assert value["result"]["context"]["mode"] == "FULL"
            assert json.loads(errors) == value["result"]["stats"]
            return {"latencyMs": round(elapsed, 3), "stdoutBytes": len(output),
                    "stderrBytes": len(errors), "sampledPeakRssBytes": peak_rss,
                    "sampledPeakProcesses": peak_processes}
        finally:
            try:
                os.killpg(child.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            child.wait(timeout=5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--samples", type=int, default=20, choices=range(2, 101), metavar="2..100")
    args = parser.parse_args()
    if platform.system() != "Linux":
        parser.error("this /proc measurement supports Linux only")
    root = Path(__file__).resolve().parents[1]
    fixture = "examples/fixtures/resource-graph.json"
    command = ["node", "dist/src/cli.js", "adapt", "--format", "resource-graph",
               "--graph", fixture, "--namespace", "core.benchmark", "--operation", "context",
               "--focus", "example:spec", "--target", "example:sensor",
               "--compact", "--max-bytes", "60000", "--stats"]
    warmup = measure(command, root)
    samples = [measure(command, root) for _ in range(args.samples)]
    summary = {}
    for key in samples[0]:
        values = sorted(item[key] for item in samples)
        summary[key] = {f"p{percent}": values[math.ceil(percent / 100 * len(values)) - 1]
                        for percent in (50, 95)}
    print(json.dumps({"workload": "built adapt/context, fixed resource graph, FULL compact, sequential fresh Node processes",
                      "node": subprocess.check_output(["node", "--version"], text=True).strip(),
                      "sourceCommit": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip(),
                      "fixtureSha256": hashlib.sha256(root.joinpath(fixture).read_bytes()).hexdigest(),
                      "inputBytes": root.joinpath(fixture).stat().st_size, "command": command,
                      "method": "one excluded warmup; nearest-rank percentiles; /proc tree RSS/process count sampled every 10 ms; latency includes observation overhead",
                      "limitations": "small warm-cache local fixture; sampled peaks can miss short events; no heap, cold-cache, production-load or cross-OS claim",
                      "warmup": warmup, "samples": samples, "summary": summary}, indent=2))


if __name__ == "__main__":
    main()
