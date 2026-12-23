"""供 Actions 在项目根目录运行。snapshots 分支只保存已公开的网页数据。"""
import argparse
import json
import os
import subprocess
import tempfile
from pathlib import Path


FILES = ("website/data.js", "website/market.js", "website/boards.js")
REF = "refs/heads/snapshots"


def git(*args, env=None):
    return subprocess.check_output(["git", *args], env=env)


def date_of(content):
    return json.loads(content.split(b"=", 1)[1].rstrip(b";\r\n"))["asOf"]


def prefer_cloud(name, cloud, local):
    """先比较截止日。同日发布时避免旧分支覆盖补长后的历史。"""
    def coverage(content):
        data = json.loads(content.split(b"=", 1)[1].rstrip(b";\r\n"))
        if name == "website/data.js":
            length = sum(map(len, data["series"].values()))
        elif name == "website/boards.js":
            # 旧版同日板块快照没有个股索引与日线。
            length = data.get("book", {}).get("day", "")
        else:
            length = len(data.get("rows", []))
        return data["asOf"], length
    return coverage(cloud) >= coverage(local)


def main(action):
    parent = None
    existing = set()
    if git("ls-remote", "--heads", "origin", REF).strip():
        git("fetch", "--depth=1", "origin", REF)
        parent = git("rev-parse", "FETCH_HEAD").decode().strip()
        existing = set(git("ls-tree","-r","--name-only",parent).decode().splitlines())
    if action == "restore":
        if parent:
            for name in FILES:
                if name not in existing:
                    continue
                cloud = git("show", f"{parent}:{name}")
                # 初次升级时，旧分支只有市盈率，不能覆盖新版估值快照。
                if name == "website/data.js" and b'"fundamentals":' not in cloud:
                    continue
                # 旧快照仅含行业日收益，不能覆盖已补齐历史行业指标的版本。
                if name == "website/market.js" and b'"baseDay":' not in cloud:
                    continue
                if prefer_cloud(name, cloud, Path(name).read_bytes()):
                    Path(name).write_bytes(cloud)
        return

    # 单独建立临时索引，避免提交源码、原始行情、日志或运行环境。
    with tempfile.TemporaryDirectory() as tmp:
        env = dict(os.environ, GIT_INDEX_FILE=str(Path(tmp)/"index"))
        git("add", "--", *FILES, env=env)
        tree = git("write-tree", env=env).decode().strip()
    if parent:
        if tree == git("rev-parse", f"{parent}^{{tree}}").decode().strip():
            print("网页快照未变化")
            return
        for name in FILES:
            if name in existing and date_of(git("show", f"{parent}:{name}")) > date_of(Path(name).read_bytes()):
                raise ValueError("拒绝发布更早的行情")
    args = ["-p", parent] if parent else []
    commit = git("-c", "user.name=github-actions[bot]", "-c",
                 "user.email=41898282+github-actions[bot]@users.noreply.github.com",
                 "commit-tree", tree, *args, "-m", "Refresh market snapshots").decode().strip()
    git("push", "origin", f"{commit}:{REF}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("restore","save"))
    main(parser.parse_args().action)
