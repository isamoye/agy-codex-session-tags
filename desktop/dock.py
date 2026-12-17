#!/usr/bin/env python3
import argparse
import copy
import os
import plistlib
import subprocess
from pathlib import Path
from urllib.parse import unquote, urlsplit

HOME = Path.home()
ORIGINAL = Path("/Applications/ChatGPT.app")
LEGACY = HOME / "Applications" / "SessionTag for Codex.app"
BACKUP = HOME / "Library" / "Application Support" / "Codex SessionTag" / "dock-chatgpt.plist"
LAUNCHER = BACKUP.parent / "plugins.noindex" / "session-tags" / "ChatGPT.app"
DOMAIN = "com.apple.dock"
KEY = "persistent-apps"


def dock_entries():
    settings = plistlib.loads(subprocess.check_output(["/usr/bin/defaults", "export", DOMAIN, "-"]))
    return settings[KEY]


def app_path(entry):
    raw = entry.get("tile-data", {}).get("file-data", {}).get("_CFURLString", "")
    url = urlsplit(raw)
    return Path(unquote(url.path)) if url.scheme == "file" else None


def launcher_entry(original):
    entry = copy.deepcopy(original)
    data = entry["tile-data"]
    data["file-label"] = ORIGINAL.stem
    data["bundle-identifier"] = "local.sessiontag.codex-launcher"
    data["file-data"] = {"_CFURLString": LAUNCHER.as_uri() + "/", "_CFURLStringType": 15}
    for key in ("book", "dock-extra", "file-mod-date", "parent-mod-date"):
        data.pop(key, None)
    return entry


def update_dock(restore):
    if not restore and not (LAUNCHER / "Contents" / "MacOS" / "sessiontag-codex").is_file():
        raise SystemExit("请先安装 SessionTag 启动器。")

    destination = ORIGINAL if restore else LAUNCHER
    entries = dock_entries()
    matches = [i for i, tile in enumerate(entries) if app_path(tile) in (ORIGINAL, LAUNCHER, LEGACY)]
    if len(matches) != 1:
        raise SystemExit("Dock 中的 ChatGPT 项不唯一，已停止切换。")
    index = matches[0]
    current = entries[index]
    if app_path(current) == destination and (restore or current["tile-data"].get("file-label") == ORIGINAL.stem):
        print("Dock 的 ChatGPT 入口已经切换。")
        return

    original = current
    if app_path(current) == ORIGINAL:
        BACKUP.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        with open(BACKUP, "wb", opener=private_file) as file:
            plistlib.dump(current, file)
    else:
        original = plistlib.loads(BACKUP.read_bytes())
        if app_path(original) != ORIGINAL or original.get("GUID") != current.get("GUID"):
            raise SystemExit("Dock 备份与当前 ChatGPT 项不匹配。")

    replacement = original if restore else launcher_entry(current)
    entries[index] = replacement
    raw = plistlib.dumps(entries).decode()
    subprocess.run(["/usr/bin/defaults", "write", DOMAIN, KEY, raw], check=True)
    if dock_entries() != entries:
        raise SystemExit("写入后的 Dock 配置与预期不一致。")
    subprocess.run(["/usr/bin/killall", "-TERM", "Dock"], check=True)
    print(f"已更新 Dock 第 {index + 1} 个固定应用项，图标名称为 {replacement['tile-data']['file-label']}。")


def private_file(path, flags):
    return os.open(path, flags, 0o600)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="切换 Dock 中原有的 ChatGPT 入口")
    parser.add_argument("--restore", action="store_true", help="还原原版 ChatGPT 入口")
    update_dock(parser.parse_args().restore)
