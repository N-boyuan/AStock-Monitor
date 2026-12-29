"""供 Actions 与本地同步共用。保留快照分支的发布通知，仅更新三份网页数据。"""
import argparse
import json
import os
import subprocess
import tempfile
from pathlib import Path


FILES = ("website/data.js", "website/market.js", "website/boards.js")
REF = "refs/heads/snapshots"
NOTIFY = ".github/workflows/snapshot-ready.yml"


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


def snapshot_tree(parent, existing):
    """隔离暂存区。只沿用远端已有的通知文件，不从本地工作区提交工作流。"""
    with tempfile.TemporaryDirectory() as tmp:
        env = dict(os.environ, GIT_INDEX_FILE=str(Path(tmp)/"index"))
        if parent and NOTIFY in existing:
            blob = git("rev-parse", f"{parent}:{NOTIFY}").decode().strip()
            git("update-index", "--add", "--cacheinfo", f"100644,{blob},{NOTIFY}", env=env)
        git("add", "--", *FILES, env=env)
        return git("write-tree", env=env).decode().strip()


def site_remote():
    """工具箱的 origin 是私有源码仓。公开发布仓不包含发布清单，直接使用自身 origin。"""
    config = Path(__file__).with_name("publish.json")
    if config.is_file():
        return json.loads(config.read_text(encoding="utf8"))["remote"]
    return "origin"


def main(action, *, validate=None, dry_run=False):
    remote = site_remote()
    parent = None
    existing = set()
    if git("ls-remote", "--heads", remote, REF).strip():
        depth = ["--depth=1"] if remote != "origin" or os.environ.get("GITHUB_ACTIONS") == "true" else []
        git("fetch", "--no-tags", *depth, remote, REF)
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

    tree = snapshot_tree(parent, existing)
    if validate:
        validate({name:git("show", f"{tree}:{name}") for name in FILES},
                 {name:git("show", f"{parent}:{name}") for name in FILES if name in existing})
    if dry_run:
        print("预演通过，未推送。")
        return
    if parent:
        if tree == git("rev-parse", f"{parent}^{{tree}}").decode().strip():
            print("网页快照未变化")
            return
        for name in FILES:
            if name in existing and date_of(git("show", f"{parent}:{name}")) > date_of(Path(name).read_bytes()):
                raise ValueError("拒绝发布更早的行情")
    args = ["-p", parent] if parent else []
    identity = [] if validate else ["-c", "user.name=github-actions[bot]", "-c",
                                              "user.email=41898282+github-actions[bot]@users.noreply.github.com"]
    commit = git(*identity, "commit-tree", tree, *args, "-m", "Refresh market snapshots").decode().strip()
    git("push", remote, f"{commit}:{REF}")
    return commit


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("restore","save"))
    main(parser.parse_args().action)
