"""Replay two block-device cut points on disposable ext4 image files in a dedicated Linux runner."""
import argparse
from contextlib import ExitStack
import json
import os
from pathlib import Path
import shutil
import signal
import stat
import subprocess
import tempfile
import time
import uuid

ROOT = Path(__file__).resolve().parents[1]
SYSTEM = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LC_ALL": "C"}


def run(*args):
    return subprocess.check_output(args, env=SYSTEM, text=True, timeout=30).strip()


def loop(stack, image):
    device = run("losetup", "--direct-io=on", "--find", "--show", image)
    stack.callback(run, "losetup", "--detach", device)
    if Path(run("losetup", "--list", "--noheadings", "--output", "BACK-FILE", device)).resolve() != image.resolve():
        raise RuntimeError("loop backing file mismatch")
    return device


def mount(stack, device, destination):
    run("mount", "-t", "ext4", "-o", "noatime,nodev,nosuid", device, destination)
    stack.callback(run, "umount", destination)
    if run("findmnt", "-n", "-o", "FSTYPE", "--mountpoint", destination) != "ext4":
        raise RuntimeError("expected an ext4 mount")


def await_stage(process, marker):
    deadline = time.monotonic() + 30
    while process.poll() is None and time.monotonic() < deadline:
        try:
            if stat.S_ISREG(marker.lstat().st_mode):
                return
        except FileNotFoundError:
            pass
        time.sleep(0.05)
    raise RuntimeError(f"missing fixture checkpoint {marker.name}; child exit={process.poll()}")


def exercise(node, uid, gid, boundary):
    with tempfile.TemporaryDirectory(prefix="usl-ext4-cut-") as directory, ExitStack() as live, ExitStack() as recovered:
        root = Path(directory).resolve()
        # The unprivileged Node process may write only in its fixtures and requests directories.
        root.chmod(0o711)
        mnt, requests, acks = (root / name for name in ("mount", "requests", "acks"))
        for path in (mnt, requests, acks):
            path.mkdir()
        os.chown(requests, uid, gid)
        image, cut = root / "live.img", root / "cut.img"
        with image.open("xb") as f:
            f.truncate(48 * 1024 * 1024)
        run("mkfs.ext4", "-q", "-F", "-E", "lazy_itable_init=0,lazy_journal_init=0", image)
        original = loop(live, image)
        name = "usl-cut-" + uuid.uuid4().hex
        run("dmsetup", "create", name, "--table", f"0 {run('blockdev', '--getsz', original)} linear {original} 0")
        live.callback(run, "dmsetup", "remove", name)
        mount(live, "/dev/mapper/" + name, mnt)
        fixtures = mnt / "fixtures"
        fixtures.mkdir()
        os.chown(fixtures, uid, gid)
        # Run the repository code with the original runner uid, never as root.
        env = {**SYSTEM, "PATH": f"{node.parent}:{SYSTEM['PATH']}", "HOME": str(requests), "TSX_DISABLE_CACHE": "1",
               "USL_SQLITE_DISK_FIXTURE": str(root)}
        command = [str(node), "--import", "tsx", "--test", "--test-name-pattern", boundary,
                   "--test-reporter=tap", "test/sqlite-owner.integration.ts"]
        with tempfile.TemporaryFile(mode="w+") as log:
            process = subprocess.Popen(command, cwd=ROOT, env=env, user=uid, group=gid, extra_groups=[],
                                       start_new_session=True, stdout=log, stderr=subprocess.STDOUT, text=True)
            try:
                await_stage(process, requests / "baseline")
                run("sync", "-f", mnt)
                (acks / "baseline").touch()
                await_stage(process, requests / "cut")
                # Hold new block I/O without requesting a filesystem freeze or a cache flush.
                run("dmsetup", "suspend", "--nolockfs", "--noflush", name)
                try:
                    shutil.copyfile(image, cut)
                finally:
                    run("dmsetup", "resume", name)
                (acks / "cut").touch()
                await_stage(process, requests / "remount")
                live.close()  # Cleanly unmount only the original, after isolating the cut image.
                features = next(line.split(":", 1)[1].split() for line in run("dumpe2fs", "-h", cut).splitlines()
                                if line.startswith("Filesystem features:"))
                if "needs_recovery" not in features:
                    raise RuntimeError("ext4 copy did not require journal recovery")
                mount(recovered, loop(recovered, cut), mnt)
                (acks / "remount").touch()
                if process.wait(timeout=30) != 0:
                    raise RuntimeError("SQLite/USL recovery assertions failed")
            finally:
                if process.poll() is None:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait(timeout=5)
                log.seek(0)
                output = log.read()
                print(output, flush=True)
        if f"ok 1 - SQLite WAL and USL owner recover {boundary}" not in output or "# pass 1\n" not in output:
            raise RuntimeError("expected recovery assertion did not run")
        recovered.close()
        run("e2fsck", "-fn", cut)
        print(json.dumps({"boundary": boundary, "media": "DISPOSABLE_LOOP_IMAGE", "ext4JournalRecovery": True,
                          "sqliteAndOwnerRestore": "PASS", "offlineFsck": "PASS", "physicalPowerLoss": "NOT_RUN"}), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("node", type=Path, help="absolute Node executable for the unprivileged fixture process")
    args = parser.parse_args()
    uid, gid = int(os.environ.get("SUDO_UID", "0")), int(os.environ.get("SUDO_GID", "0"))
    if os.geteuid() != 0 or not uid or not gid or not args.node.is_absolute():
        parser.error("run via sudo from an unprivileged user on a dedicated disposable Linux runner")
    print(run("uname", "-sr"), run("dmsetup", "version"), flush=True)
    for boundary in ("before-commit", "after-commit"):
        exercise(args.node, uid, gid, boundary)
