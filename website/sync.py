"""漏更时手动运行 python website/sync.py。只更新行情并推送 snapshots，不修改 main。"""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
if not __package__:
    sys.path.insert(0, str(ROOT))

from website import cloud, update


def coverage(files):
    """只接受三个数据赋值文件，分别检查子数据源，避免外层日期掩盖回退。"""
    dates = {}
    for path, prefix in ((update.TARGET, update.PREFIX), (update.PANEL, update.PANEL_PREFIX),
                         (update.BOARDS, update.BOARD_PREFIX)):
        raw = files["website/" + path.name].decode("utf-8").strip()
        if not raw.startswith(prefix) or not raw.endswith(";"):
            raise ValueError(f"{path.name} 不是网站行情快照")
        obj = json.loads(raw[len(prefix):-1])
        dates[path.name] = obj["asOf"]
        if path == update.TARGET:
            for code, item in obj.get("fundamentals", {}).items():
                dates["估值 " + code] = item["rows"][-1][0]
        elif path == update.PANEL:
            dates["行业"] = obj.get("sectorDay") or ""
            dates["资金"] = max(obj.get("flow", {}), default="")
            for code, rows in obj.get("sz", {}).items():
                dates[code] = rows[-1][0] if rows else ""
        else:
            for key, group in obj["groups"].items():
                dates[key] = group["days"][-1]
    return dates


def validate(files, previous):
    dates = coverage(files)
    if dates["market.js"] != dates["data.js"]:
        raise ValueError("全市场日线与指数截止日不一致，未推送。请在盘后数据齐备后再试。")
    if previous:
        for name, day in coverage(previous).items():
            if dates.get(name, "") < day:
                raise ValueError(f"{name} 早于线上 {day}，拒绝覆盖，请先检查数据源")
    print("本次快照", {k: v for k, v in dates.items() if k.endswith(".js")}, flush=True)


def run(*args):
    subprocess.run([sys.executable, "-X", "utf8", "-B", "-u", *args], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="只更新本地、测试和核对线上日期，不推送")
    parser.add_argument("--retry", action="store_true", help="已更新但推送失败时，重新测试并推送现有快照")
    args = parser.parse_args()
    os.chdir(ROOT)
    if not args.retry:
        # 优先赶上最近几个交易日，手动补跑不做长时间的历史回填。
        run("website/update.py", "--batch", "5")
    run("-m", "unittest", "discover", "-s", "website/tests")
    run("website/update.py", "--status")
    commit = cloud.main("save", validate=validate, dry_run=args.dry_run)
    if commit:
        print(f"已推送 snapshots {commit[:12]}。GitHub 将自动发布，发布完成后刷新网页。")
        print("查看进度 https://github.com/N-boyuan/AStock-Monitor/actions")
        print("本次发布复用快照，云端行情缓存由下次定时更新补齐。")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, subprocess.CalledProcessError) as exc:
        sys.exit(f"同步未完成。{exc}")
