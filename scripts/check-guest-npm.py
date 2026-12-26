"""Exercise Sugar's npm, npx and pnpm launchers with local fixtures only."""
import argparse
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile
from threading import Thread
import zipfile


def local_package(root):
    archive = root / "sugar-npm-qa.tgz"
    package = {"name": "sugar-npm-qa", "version": "1.0.0", "bin": {"sugar-npm-qa": "qa.js"}}
    with tarfile.open(archive, "w:gz") as tar:
        for name, data in (("package.json", json.dumps(package).encode()),
                           ("qa.js", b'#!/usr/bin/env node\nconsole.log("sugar-npx-ok")\n')):
            info = tarfile.TarInfo("package/" + name)
            info.size = len(data)
            info.mode = 0o755 if name == "qa.js" else 0o644
            tar.addfile(info, io.BytesIO(data))
    return archive


def check(assets):
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Node is required for the npm CLI smoke test")
    repo = Path(__file__).resolve().parents[1]
    guest = repo / "app/src/main/assets/guest"
    rows = {entry["path"]: entry for entry in json.loads((assets / "network-tools/manifest.json").read_bytes())}
    # Windows TEMP can leave too little room for npm's 128-character cache object names.
    scratch = repo / ".build"
    scratch.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="npm-test-", dir=scratch) as tmp:
        root = Path(tmp)
        with zipfile.ZipFile(assets / "network-tools/tools.zip") as package:
            def verified(path):
                data = package.read(path[1:])
                row = rows[path]
                assert len(data) == row["bytes"] and hashlib.sha256(data).hexdigest() == row["sha256"], path
                return data

            cli = {}
            payload = None
            for command in ("npm", "npx"):
                path = "/usr/bin/" + command
                source = verified(path).decode("ascii")
                entry = re.search(r"^process\.argv\[1\] = '(/opt/sugar/npm/[0-9.]+/bin/[a-z-]+\.js)'$", source, re.M)
                assert entry and rows[path]["executable"], source
                assert source.startswith("#!/usr/bin/node\n") and "require(process.argv[1])" in source
                # Run the actual APK wrappers, relocating only the guest's absolute paths.
                target = root / entry[1][1:]
                if payload is None:
                    payload = target.parent.parent
                assert payload == target.parent.parent
                cli[command] = root / (command + ".cjs")
                cli[command].write_text(source.replace(entry[1], target.as_posix()), encoding="utf-8")
            prefix = "/" + payload.relative_to(root).as_posix() + "/"
            for path in rows:
                if path.startswith(prefix):
                    target = root / path[1:]
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(verified(path))
            version = json.loads((payload / "package.json").read_bytes())["version"]
        pnpm = root / "pnpm.cjs"
        pnpm.write_text((guest / "pnpm-launcher.cjs").read_text(encoding="utf-8").replace(
            "@PNPM_ROOT@", (assets / "pnpm/files").resolve().as_posix()), encoding="utf-8")

        # pnpm itself prepends cwd/node_modules/.bin and the host Node directory to PATH.
        # Keep its npm delegate on our fixture even on machines that have their own npm.
        launchers = root / "node_modules/.bin"
        launchers.mkdir(parents=True)
        if os.name == "nt":
            (launchers / "npm.cmd").write_text(f'@"{node}" "{cli["npm"]}" %*\n', encoding="utf-8")
        else:
            import shlex
            launcher = launchers / "npm"
            launcher.write_text(f'#!/bin/sh\nexec {shlex.quote(node)} {shlex.quote(str(cli["npm"]))} "$@"\n')
            launcher.chmod(0o755)
        user_agent = []

        class Registry(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path != "/sugar-npm-qa":
                    self.send_error(404)
                    return
                user_agent.append(self.headers.get("User-Agent", ""))
                response = json.dumps({
                    "name": "sugar-npm-qa", "versions": {"1.0.0": {"name": "sugar-npm-qa", "version": "1.0.0"}},
                    "dist-tags": {"latest": "1.0.0"}, "time": {"1.0.0": "2026-01-01T00:00:00.000Z"},
                }).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(response)))
                self.end_headers()
                self.wfile.write(response)

            def log_message(self, *args):
                pass

        with ThreadingHTTPServer(("127.0.0.1", 0), Registry) as registry:
            Thread(target=registry.serve_forever, daemon=True).start()
            home = root / "home"
            home.mkdir()
            # An ordinary file prevents even elevated test processes from using the home cache.
            (home / ".npm").write_bytes(b"blocked")
            package_home = root / "tmp/sugar-packages"
            env = {k: v for k, v in os.environ.items()
                   if not k.upper().startswith(("NPM_", "PNPM_", "XDG_", "SUGAR_"))}
            env.update(PATH=str(launchers) + os.pathsep + os.environ["PATH"], HOME=str(home),
                       USERPROFILE=str(home), LOCALAPPDATA=str(home), APPDATA=str(home),
                       SUGAR_PACKAGE_HOME=str(package_home),
                       npm_config_registry=f"http://127.0.0.1:{registry.server_port}/",
                       npm_config_userconfig=str(home / ".npmrc"),
                       npm_config_globalconfig=str(root / "global.npmrc"), npm_config_update_notifier="false",
                       npm_config_fetch_retries="0",
                       NO_PROXY="127.0.0.1")
            def call(script, *args, **overrides):
                return subprocess.run([node, script, *args], cwd=tmp, env={**env, **overrides}, timeout=40,
                                      check=True, stdout=subprocess.PIPE, text=True, encoding="utf-8").stdout.strip()

            try:
                assert call(cli["npm"], "--version") == call(cli["npx"], "--version") == version
                # No --cache or npm_config_cache. npm install --prefix does not move the cache.
                cache = package_home / ".npm"
                fixture = str(local_package(root))
                dest = root / "tmp/svgrender"
                call(cli["npm"], "install", "--offline", "--prefix", dest, "--no-audit", "--no-fund", fixture)
                assert (dest / "node_modules/sugar-npm-qa/qa.js").is_file()
                assert (cache / "_cacache").is_dir()
                assert call(cli["npx"], "--offline", "--yes", "--package", fixture, "sugar-npm-qa") == "sugar-npx-ok"
                assert (cache / "_npx").is_dir()
                assert Path(call(pnpm, "store", "path")).is_relative_to(package_home)
                custom_data = root / "custom-data"
                assert Path(call(pnpm, "store", "path", XDG_DATA_HOME=str(custom_data))).is_relative_to(custom_data)
                data = json.loads(call(pnpm, "view", "sugar-npm-qa", "versions", "time", "dist-tags", "--json"))
                assert data["versions"] == ["1.0.0"] and data["dist-tags"]["latest"] == "1.0.0"
                assert "1.0.0" in data["time"] and any(f"npm/{version} " in s for s in user_agent), user_agent

                def check_cache(name, *args, **overrides):
                    call(cli["npm"], "cache", "verify", "--offline", *args, **overrides)
                    assert (root / name / "_cacache").is_dir(), name

                (home / ".npmrc").write_text(f'cache="{root.as_posix()}/user-cache"\n', encoding="utf-8")
                check_cache("user-cache")
                (root / ".npmrc").write_text(f'cache="{root.as_posix()}/project-cache"\n', encoding="utf-8")
                check_cache("project-cache")
                check_cache("env-cache", NPM_CONFIG_CACHE=str(root / "env-cache"))
                check_cache("cli-cache", "--cache", str(root / "cli-cache"), npm_config_cache=str(root / "env-cache"))

                # A shell without the workspace grant keeps its ordinary Linux home cache.
                (root / ".npmrc").unlink()
                (home / ".npmrc").unlink()
                (home / ".npm").unlink()
                del env["SUGAR_PACKAGE_HOME"]
                check_cache("home/.npm")
                print(f"Bundled npm/npx {version} install, cache precedence and pnpm store/registry checks passed")
            finally:
                registry.shutdown()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("assets", type=Path, help="Prepared sugarAssets folder")
    check(parser.parse_args().assets.resolve())
