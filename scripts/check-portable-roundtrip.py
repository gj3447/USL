"""Create, relay or verify a synthetic pinned-file bundle using the USL CLIs."""
import argparse
import hashlib
import json
import subprocess
import tempfile
from pathlib import Path


OWNER = "urn:example:roundtrip"
CHUNK = 65536
ROLE_GRAPH = {
    "schema": "usl-resource-graph/v1",
    "resources": [
        {"id": key, "types": ["urn:example:file"], "locator": "https://example.invalid/" + key}
        for key in ("note", "source")
    ],
    "meanings": [{"id": "cites", "description": "Note cites source"}],
    "links": [{"id": "citation", "meaning": "cites", "participants": [
        {"role": "memory", "resource": "note"}, {"role": "source", "resource": "source"},
    ]}],
}


def fixture(total, source=None):
    """Generate expectations from block positions, independent of any incoming bundle."""
    graph = json.dumps(ROLE_GRAPH, ensure_ascii=False).encode("utf-8")
    sizes = [len(graph), 0, 1, CHUNK - 1, CHUNK, CHUNK + 1]
    sizes.append(total - sum(sizes))
    files = []
    for index, size in enumerate(sizes):
        name = "roles.json" if index == 0 else f"라운드 {index % 2}/data-{index}.bin"
        digest = hashlib.sha256()
        output = None
        if source is not None:
            path = source / name
            path.parent.mkdir(parents=True, exist_ok=True)
            output = path.open("xb")
        try:
            for offset in range(0, size, CHUNK):
                # Repetition compresses well in CI artifacts. Every block has its own tag.
                tag = hashlib.sha256(f"{index}/{offset}".encode("ascii")).digest()
                block = graph if index == 0 else (tag * (CHUNK // len(tag)))[:min(CHUNK, size - offset)]
                digest.update(block)
                if output is not None:
                    output.write(block)
        finally:
            if output is not None:
                output.close()
        files.append(dict(nativeId=f"file-{index}", revisionId=f"urn:revision:{index}",
                          representationId=f"urn:rep:{index}", sourcePath=name, payloadPath=f"data/{index}",
                          expectedByteLength=size, expectedByteDigest="sha256:" + digest.hexdigest()))
    return files


def node(*args, data=None):
    result = subprocess.run(["node", "--import", "tsx", *map(str, args)], input=data,
                            stdout=subprocess.PIPE, encoding="utf-8", check=True, timeout=360)
    return json.loads(result.stdout)


def produce(source, output, files, stage, temp):
    closure = node("--input-type=module", "-e",
                   "import {readFileSync} from 'node:fs';"
                   "import {portableTransferClosureDigest as digest} from './src/addons/portable-transfer-export.ts';"
                   "console.log(JSON.stringify(digest('PINNED_FILES',JSON.parse(readFileSync(0,'utf8')),[])))",
                   data=json.dumps(files))
    spec = temp / "export.json"
    spec.write_text(json.dumps(dict(schema="usl-portable-transfer-export/v1", sourceRoot=str(source),
                                    ownerNamespace=OWNER, issuer="urn:issuer:roundtrip", snapshotId=stage,
                                    observedAt="2026-12-09T00:00:00Z", snapshotProfile="PINNED_BYTE_SET",
                                    restoreProfile="PINNED_FILES", expectedClosureDigest=closure,
                                    dependencies=[], files=files)), encoding="utf-8")
    output.mkdir()
    receipt = node("scripts/usl-transfer-export.ts", "--spec", spec, "--destination-parent", output)
    assert receipt["selfContained"] and receipt["files"] == len(files)
    assert receipt["bytes"] == sum(f["expectedByteLength"] for f in files)
    Path(receipt["bundlePath"]).rename(output / "bundle")
    return receipt["receiptDigest"]


def consume(bundle, pin, files, temp):
    spec = temp / "import.json"
    spec.write_text(json.dumps(dict(schema="usl-portable-transfer-import/v1", bundlePath=str(bundle),
                                    expectedReceiptDigest=pin, allowedOwnerNamespace=OWNER)), encoding="utf-8")
    dest = temp / "restored"
    dest.mkdir()
    result = node("scripts/usl-transfer-import.ts", "--spec", spec,
                  "--destination-parent", dest, "--destination-name", "selected")
    workspace = Path(result["destinationPath"])
    assert result["bundleDigest"] == pin and result["reusedExisting"] is False
    assert result["executionCalls"] == 0
    actual = {p.relative_to(workspace).as_posix() for p in workspace.rglob("*") if p.is_file()}
    assert actual == {f["sourcePath"] for f in files}
    identities = {(f["restorePath"], f["nativeId"], f["revisionId"], f["representationId"]) for f in result["restored"]}
    assert identities == {(f["sourcePath"], f["nativeId"], f["revisionId"], f["representationId"]) for f in files}
    for f in files:
        path = workspace / f["sourcePath"]
        assert path.stat().st_size == f["expectedByteLength"]
        with path.open("rb") as stream:
            assert "sha256:" + hashlib.file_digest(stream, "sha256").hexdigest() == f["expectedByteDigest"]
    assert json.loads((workspace / "roles.json").read_bytes()) == ROLE_GRAPH
    return workspace


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=["start", "relay", "verify"])
    parser.add_argument("--mib", required=True, type=int, choices=[1, 512])
    parser.add_argument("--bundle", type=Path)
    parser.add_argument("--receipt-digest")
    parser.add_argument("--output", type=Path, help="New directory for the outgoing bundle")
    args = parser.parse_args()
    if (args.stage != "start") != bool(args.bundle) or bool(args.bundle) != bool(args.receipt_digest):
        parser.error("relay and verify require --bundle and --receipt-digest")
    if (args.stage != "verify") != bool(args.output):
        parser.error("start and relay require --output")
    total = args.mib * 1024**2
    with tempfile.TemporaryDirectory(prefix="usl-roundtrip-") as scratch:
        temp = Path(scratch).resolve()
        source = temp / "source"
        files = fixture(total, source if args.stage == "start" else None)
        if args.bundle:
            source = consume(args.bundle.resolve(), args.receipt_digest, files, temp)
        result = dict(stage=args.stage, payloadBytes=total, files=len(files))
        if args.output:
            result["receiptDigest"] = produce(source, args.output.resolve(), files, args.stage, temp)
            if args.stage == "relay":
                assert result["receiptDigest"] != args.receipt_digest
        print(json.dumps(result))


if __name__ == "__main__":
    main()
