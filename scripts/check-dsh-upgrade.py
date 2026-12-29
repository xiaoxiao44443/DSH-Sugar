"""Check Sugar's settings, sessions, tool presets, local connection and recovery against the DSH rootfs."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from zipfile import BadZipFile, ZipFile


ROOT = Path(__file__).resolve().parents[1]
ANDROID = ROOT / "app/src/main"
KOTLIN = ANDROID / "kotlin/app/dsh/sugar"
RECOVERY = ANDROID / "assets/recovery"
MODULES = "opt/dsh/node_modules/"


def match(pattern, source, label):
    found = re.search(pattern, source)
    if not found:
        raise ValueError(f"Cannot locate {label}. Review this compatibility check against the current implementation.")
    return found[1]


def check_settings(bundle):
    patch = (KOTLIN / "runtime/SettingsDocumentPatch.kt").read_text(encoding="utf-8")
    editor = (KOTLIN / "SettingsDocumentEditor.kt").read_text(encoding="utf-8")
    directory = match(r'const val directory = "/([^"]+)"', patch, "the patched settings module")
    size = int(match(r'const val originalSize = (\d+)L', patch, "the settings size guard"))
    digest = match(r'const val originalDigest = "([\da-f]{64})"', patch, "the settings SHA-256 guard")
    delegate = json.loads(match(r'const val delegate = ("(?:\\.|[^"\\])*")', patch, "the upstream click handler"))
    selectors = match(r"b\.matches\('([^']+)'\)", editor, "the recovery button selectors")
    action = match(r"(?:^|,)\s*\.([\w-]+)\s*>\s*button(?:,|$)", selectors, "the original button selector")
    source = bundle.read(f"{directory}/client.js")
    actual = hashlib.sha256(source).hexdigest()
    if len(source) != size or actual != digest:
        raise ValueError(f"Normal settings patch would be skipped: {len(source)} bytes, SHA-256 {actual}. "
                         "Inspect the new upstream button and review the Android patch before updating its guards.")
    text = source.decode()
    # Verify that the compiled CSS module belongs to the wrapper which renders the config button.
    # The production guard also requires precisely one replaceable upstream handler.
    wrapper = match(r'(\w+)\s*=\s*\{\s*"action":\s*`' + re.escape(action) + '`', text, "the packaged button class")
    if text.count(delegate) != 1:
        raise ValueError("The normal-mode handler must match exactly once in the shipped bundle.")
    start = text.index("function SettingsDocumentAction(")
    body = text[start:text.index("var SettingsDocumentStore=", start)]
    if ("const openDocument=(0,react.useCallback)(()=>{controller.open()},[controller]);" not in body or
            f"className:{wrapper}.action,children:[" not in body or ".Button,{" not in body or
            delegate + 'children:t(`openDocument`)' not in body or f".{action}{{" not in text):
        raise ValueError("The original recovery selector no longer identifies the shipped open-config control.")
    print(f"Settings control OK: {size} bytes, SHA-256 {actual}, .{action} > button", flush=True)


def check_legacy_ui(bundle):
    # Very old Sugar installations may still need to restore stock UI modules
    # from the APK. Check the replacement bytes, leaving the old fingerprints intact.
    patch = (KOTLIN / "runtime/LegacyWorkspaceUi.kt").read_text(encoding="utf-8")
    modules = re.findall(r'Module\("([\w-]+)", "([\da-f]{64})"', patch)
    if not modules or len(modules) != patch.count('Module("'):
        raise ValueError("Review LegacyWorkspaceUi replacement guards in the upgrade check.")
    for name, digest in modules:
        source = bundle.read(f"{MODULES}@deepseek-ai/dsh-client-ui-{name}/lib/client.js")
        actual = hashlib.sha256(source).hexdigest()
        if actual != digest:
            raise ValueError(f"Legacy UI restoration would reject {name}/lib/client.js: SHA-256 {actual}.")
    print(f"Legacy UI replacement modules OK: {len(modules)} checked", flush=True)


def check_project_modules(bundle, unpacked):
    # The router rejects changed modules lazily. Check the actual patched guest
    # before packaging, including modules that a normal startup never imports.
    targets = set()
    for manifest in ("project-hooks.json", "project-creator-hooks.json"):
        recipes = json.loads((ANDROID / "assets/guest" / manifest).read_bytes())
        for name, recipe in recipes.items():
            path = "node_modules/@deepseek-ai/" + name
            source = bundle.read("opt/dsh/" + path)
            if hashlib.sha256(source).hexdigest() != recipe["hash"]:
                raise ValueError(f"Review {manifest} against the packaged {name} before updating its hash.")
            if unpacked and source != (unpacked / path).read_bytes():
                raise ValueError(f"Host project module differs from this rootfs: {name}")
            targets.add(name)
    print(f"Project adapter modules OK: {len(targets)} checked", flush=True)


def check_dependencies(bundle, unpacked):
    policy = (RECOVERY / "recovery.patch.yml").read_text(encoding="utf-8")
    registry = (RECOVERY / "preset-registry.mjs").read_text(encoding="utf-8")
    packages = set(re.findall(r"^\s*name:\s*'(@deepseek-ai/[\w-]+)'\s*$", policy, re.MULTILINE))
    if not packages:
        raise ValueError("The recovery policy declares no packaged DSH plugins.")
    paths = {match(r"from '/opt/dsh/node_modules/([^']+)'", registry, "the upstream registry")}
    paths.update(["@deepseek-ai/dsh/lib/profile-boot.js", "@deepseek-ai/dsh-launch-environment/lib/index.js",
                  "@deepseek-ai/dsh-api-workspace-files/lib/typert.remote-client.js"])
    for name in packages:
        manifest = json.loads(bundle.read(MODULES + name + "/package.json"))
        entry = manifest["exports"]["."]
        if isinstance(entry, dict):
            entry = entry["default"]
        if not entry.startswith("./"):
            raise ValueError(f"Unexpected Cordis package entry for {name}: {entry}")
        paths.update([name + "/" + entry[2:], name + "/package.json"])
    for item in sorted(paths):
        info = bundle.getinfo(MODULES + item)
        if not info.file_size:
            raise ValueError(f"Empty recovery dependency: {item}")
        if unpacked and bundle.read(info) != (unpacked / "node_modules" / item).read_bytes():
            raise ValueError(f"Host test directory differs from this rootfs: {item}")
    print(f"Recovery package entries OK: {len(paths)} checked", flush=True)


def check_connection(bundle):
    # Exercise the exact shipped browser module, including its real retry controller.
    with tempfile.TemporaryDirectory(prefix="sugar-connection-") as directory:
        browser = Path(directory) / "client.browser.js"
        browser.write_bytes(bundle.read(MODULES + "@deepseek-ai/dsh-client-connection/lib/client.browser.js"))
        subprocess.run(["node", ROOT / "scripts/check-local-connection.cjs", browser], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rootfs", nargs="?", type=Path,
                        default=ROOT / "app/build/generated/sugarAssets/guest/rootfs.zip")
    parser.add_argument("--host-dsh", type=Path, help="also start the real DSH Host using this rootfs's unpacked opt/dsh")
    args = parser.parse_args()
    with ZipFile(args.rootfs) as bundle:
        version = json.loads(bundle.read(MODULES + "@deepseek-ai/dsh/package.json"))["version"]
        print(f"DSH {version} in {args.rootfs}", flush=True)
        lock = json.loads((ROOT / "scripts/dsh-linux-arm64-lock.json").read_bytes())
        if version != lock["packages"]["node_modules/@deepseek-ai/dsh"]["version"]:
            raise ValueError("The packaged DSH version differs from the lock. Rebuild the guest image.")
        check_settings(bundle)
        check_legacy_ui(bundle)
        check_project_modules(bundle, args.host_dsh)
        album_sources = {name: bundle.read(MODULES + f"@deepseek-ai/dsh-client-ui-{name}/lib/client.js").decode()
                         for name in ("commands", "conversation")}
        subprocess.run(["node", ROOT / "scripts/check-album.cjs"],
                       input=json.dumps(album_sources).encode(), check=True)
        check_connection(bundle)
        check_dependencies(bundle, args.host_dsh)
        for name in ("session", "session-store", "session-persistence-jsonl", "session-projection",
                     "session-data-persisted", "workspace", "attachment-local", "compaction-image-offload"):
            entry = f"node_modules/@deepseek-ai/dsh-{name}/lib/index.js"
            source = bundle.read("opt/dsh/" + entry)
            if not source or (args.host_dsh and source != (args.host_dsh / entry).read_bytes()):
                raise ValueError(f"Missing or mismatched DSH session module: {entry}")
        if args.host_dsh:
            for entry in ("dsh-web-app/presets/chat.patch.yml", "dsh-web-app/presets/standard.patch.yml",
                          "dsh-tool-registry-native/lib/index.js", "dsh-tools/lib/index.js"):
                file = "node_modules/@deepseek-ai/" + entry
                if bundle.read("opt/dsh/" + file) != (args.host_dsh / file).read_bytes():
                    raise ValueError(f"Host tool preset dependency differs from this rootfs: {file}")
            lib = MODULES + "@deepseek-ai/dsh-subprocess-local/lib/"
            for file in bundle.namelist():
                if file.startswith(lib) and file.endswith(".js"):
                    if bundle.read(file) != (args.host_dsh / file.removeprefix("opt/dsh/")).read_bytes():
                        raise ValueError(f"Host process module differs from this rootfs: {file}")
    host = args.host_dsh.resolve() if args.host_dsh else None
    host_args = [host] if host else []
    subprocess.run(["node", ROOT / "scripts/check-project-process.cjs", *host_args], check=True)
    subprocess.run(["node", ROOT / "scripts/check-session-storage.cjs"], check=True)
    subprocess.run(["node", ROOT / "scripts/check-recovery-workspace.cjs"], check=True)
    subprocess.run(["node", ROOT / "scripts/check-file-actions.cjs", *host_args], check=True)
    subprocess.run(["node", ROOT / "scripts/check-session-images.cjs", *host_args], check=True)
    if host:
        subprocess.run(["node", ROOT / "scripts/check-session-storage-host.cjs", host], check=True)
    for check in ("check-plugin-files-worker.cjs", "check-plugin-files.cjs", "check-plugin-file-io.cjs", "check-plugin-copy.cjs", "check-plugin-directories.cjs", "check-plugin-glob.cjs", "check-plugin-watch.cjs", "check-plugin-routing.cjs", "check-plugin-workers.cjs", "check-plugin-process.cjs", "check-plugin-process-ipc.cjs", "check-plugin-process-end.cjs", "check-device-access-routing.mjs"):
        subprocess.run(["node", ROOT / "scripts" / check], check=True)
    if host:
        subprocess.run(["node", ROOT / "scripts/check-mobile-presets.mjs", host], check=True)
        subprocess.run(["node", ROOT / "scripts/check-recovery-preset.mjs", host], check=True)
        subprocess.run(["node", ROOT / "scripts/check-workspace-picker.mjs", host], check=True)
        for check in ("check-project-paths.cjs", "check-project-search-terminals.cjs", "check-project-markdown-images.cjs"):
            subprocess.run(["node", ROOT / "scripts" / check, host / "node_modules/@deepseek-ai"], check=True)


if __name__ == "__main__":
    try:
        main()
    except (BadZipFile, KeyError, OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(f"DSH upgrade check failed: {error}")
