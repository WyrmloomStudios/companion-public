"""
Fail the image build unless it can run the graph.

ComfyUI catches a custom node that fails to import, logs it, and starts
anyway, so `main.py --quick-test-for-ci` exits zero on an image where the
sampler the graph needs never loaded. A reviewer found that in the first version
of this Dockerfile. An image like that builds, deploys, and fails every job.

So this starts ComfyUI the way a worker does, asks it which node classes it
actually has, and compares that with every class the graph names. Missing
ones fail the build by name, with any import errors ComfyUI logged.

    python check-nodes.py [comfyui directory] <workflow.json>...

Every .json argument is a graph and the one argument that is not is the
ComfyUI directory. A file with no node classes in it (models.json sits
beside the graphs) is skipped by name.
"""

import json
import subprocess
import sys
import tempfile
import time
import urllib.request

PORT = 8188
STARTUP_SECONDS = 300


def classes_in(graph):
    return sorted(
        {
            node["class_type"]
            for node in graph.values()
            if isinstance(node, dict) and isinstance(node.get("class_type"), str)
        }
    )


def installed(comfy_dir, log):
    """Start ComfyUI, read /object_info, stop it. None if it never answered."""
    server = subprocess.Popen(
        [sys.executable, "main.py", "--cpu", "--listen", "127.0.0.1",
         "--port", str(PORT)],
        cwd=comfy_dir,
        stdout=log,
        stderr=subprocess.STDOUT,
    )
    try:
        deadline = time.time() + STARTUP_SECONDS
        while time.time() < deadline:
            if server.poll() is not None:
                return None
            try:
                url = f"http://127.0.0.1:{PORT}/object_info"
                with urllib.request.urlopen(url, timeout=10) as res:
                    return json.load(res)
            except Exception:
                time.sleep(2)
        return None
    finally:
        server.terminate()
        try:
            server.wait(30)
        except subprocess.TimeoutExpired:
            server.kill()


def main():
    graphs = [a for a in sys.argv[1:] if a.endswith(".json")]
    others = [a for a in sys.argv[1:] if not a.endswith(".json")]
    comfy_dir = others[0] if others else "/comfyui"
    if not graphs:
        print("No graph given: check-nodes.py [comfyui dir] <graph.json>...")
        return 1

    wanted = set()
    for path in graphs:
        with open(path, encoding="utf-8") as f:
            classes = classes_in(json.load(f))
        if not classes:
            print(f"{path} names no node classes; skipped.")
            continue
        print(f"{path}: {len(classes)} node classes")
        wanted.update(classes)
    needed = sorted(wanted)

    with tempfile.TemporaryFile(mode="w+", encoding="utf-8") as log:
        info = installed(comfy_dir, log)
        log.seek(0)
        output = log.read()

    if info is None:
        print(output[-4000:])
        print("ComfyUI never answered, so nothing could be checked.")
        return 1

    missing = [name for name in needed if name not in info]
    if missing:
        failures = [
            line for line in output.splitlines()
            if "IMPORT FAILED" in line or "Cannot import" in line
        ]
        if failures:
            print("ComfyUI reported these import failures:")
            print("\n".join(failures))
        print(
            "This image cannot run the graph. Node classes it names that are "
            "not installed: " + ", ".join(missing)
        )
        return 1

    print(f"All {len(needed)} node classes the graphs name are installed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
