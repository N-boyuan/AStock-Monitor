"""工作区路径和文件读写。命令从任意位置调用时均保存到项目内的 workspace。"""
import csv
import gzip
import io
import json
import os
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

WORKSPACE = Path(__file__).resolve().parents[2] / "workspace"
MARKET = WORKSPACE / "market"
FUNDAMENTALS = WORKSPACE / "fundamentals"
CN = timezone(timedelta(hours=8))


def atomic(path: Path, content: bytes) -> None:
    """先写同目录临时文件，再原子替换，避免中断留下半份缓存。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
            tmp = Path(out.name)
            out.write(content)
        os.replace(tmp, path)
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)


def table(rows) -> bytes:
    """导出带 UTF-8 BOM 的 CSV，便于直接使用 Excel 查看中文。"""
    buf = io.StringIO(newline="")
    if rows:
        writer = csv.DictWriter(buf, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    return buf.getvalue().encode("utf-8-sig")


def read(folder: Path, key: str) -> list[dict]:
    """按日期和来源校验 BaoStock 快照。缺少文件时不回退到其他日期。"""
    with gzip.open(folder / f"{key}.json.gz", "rt", encoding="utf-8") as f:
        packet = json.load(f)
    if packet["as_of"] != folder.name or packet["source"] != "BaoStock":
        raise ValueError(f"{key} 日期或来源不一致")
    return packet["rows"]


def cache(folder: Path, key: str, loader, refresh: bool, *, required=True) -> None:
    """按数据集复用缓存。允许个股停牌、尚未披露财报等确实没有记录的情况。"""
    path = folder / f"{key}.json.gz"
    if path.exists() and not refresh:
        return
    rows = loader()
    if required and not rows:
        raise RuntimeError(f"{folder.name} {key} 无数据，请在盘后更新完成时重试")
    packet = dict(as_of=folder.name, source="BaoStock", fetched_at=datetime.now(CN).isoformat(),
                  rows=rows)
    atomic(path, gzip.compress(json.dumps(packet, ensure_ascii=False, allow_nan=False).encode()))
