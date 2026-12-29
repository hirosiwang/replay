"""Build an offline replay page from local MT4 files."""
import argparse
import base64
import json
import re
import tomllib
from zoneinfo import ZoneInfo
import webbrowser
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent


PERIODS = (60, 240, 1440, 10080)


def discover_files(folder):
    # Match the full suffix as a group so different contracts never get mixed.
    groups = {}
    pattern = re.compile(re.escape(folder.name) + r"([._#-][^0-9]*|)(10080|1440|240|60)\.csv", re.I)
    for path in folder.iterdir():
        match = pattern.fullmatch(path.name)
        if match and path.is_file():
            files = groups.setdefault(match[1].casefold(), {})
            minutes = int(match[2])
            if minutes in files:
                raise ValueError(f"重复周期 {minutes}")
            files[minutes] = path
    if len(groups) != 1:
        raise ValueError("请提供一套与品种文件夹同名、后缀一致的 CSV")
    files = next(iter(groups.values()))
    missing = sorted(set(PERIODS) - files.keys())
    if missing:
        raise ValueError(f"缺少周期 {missing}")
    return files


def mt4_frame(path, timezone):
    df = pd.read_csv(path, header=None, names=["date", "time", "open", "high", "low", "close", "volume"])
    stamp = pd.DatetimeIndex(pd.to_datetime(df.date + " " + df.time, format="%Y.%m.%d %H:%M"))
    if timezone == "NY+7":
        stamp -= pd.Timedelta(hours=7)
        timezone = "America/New_York"
    df.index = stamp.tz_localize(ZoneInfo(timezone), ambiguous="NaT", nonexistent="NaT").tz_convert("UTC")
    return df


def prices_for(frame, symbol):
    index = frame.index
    prices = frame[["open", "high", "low", "close"]]
    if (len(frame) < 2 or index.tz is None or not index.is_monotonic_increasing
            or index.has_duplicates or not index.equals(index.floor("h"))
            or not np.isfinite(prices.values).all() or (prices <= 0).any().any()
            or (prices.high != prices.max(axis=1)).any() or (prices.low != prices.min(axis=1)).any()):
        raise ValueError(f"{symbol} 行情校验失败，未修改源文件")
    prices.insert(0, "hour", index.as_unit("s").asi8 // 3600)
    print(symbol, len(frame), index[0], index[-1])
    return prices


def load_feed(folder, settings):
    files = discover_files(folder)
    source, symbol = folder.parent.name, folder.name
    timezone = settings.get("timezone", "NY+7")
    label = f"{source}/{symbol}"
    # The final H1 was still trading at export. Never simulate its partial close.
    hours = prices_for(mt4_frame(files[60], timezone).iloc[:-1], f"{label} H1")
    periods = {}
    for tf in (4, 24, 168):
        bars = prices_for(mt4_frame(files[tf * 60], timezone), f"{label} {tf}h")
        positions = bars.index.searchsorted(hours.index, side="right") - 1
        # An export exactly at a new period can include its unfinished bar.
        trailing = len(bars) - 1 - positions[-1]
        if positions[0] < 0 or trailing > 1 or (trailing and bars.hour.iloc[-1] != hours.hour.iloc[-1]+1):
            raise ValueError(f"{label} {tf}h 与小时数据范围不匹配")
        hours[f"start{tf}"] = bars.hour.values[positions]
        grouped = hours.groupby(f"start{tf}").agg(
            {"open": "first", "high": "max", "low": "min", "close": "last"})
        expected = bars.iloc[positions[0]+1:positions[-1]].set_index("hour")
        actual = grouped.iloc[1:-1]
        if not actual.equals(expected):
            error = ValueError(f"{label} {tf}h 完整周期与小时数据不一致，请检查导出文件")
            # H4 has already been verified. Allow one isolated daily high/low
            # correction up to 0.5 basis points on a full 24-hour trading day.
            if tf != 24 or not actual.index.equals(expected.index):
                raise error
            changes = np.argwhere((actual != expected).to_numpy())
            if len(changes) != 1:
                raise error
            i, j = changes[0]
            field = actual.columns[j]
            hour = actual.index[i]
            value, exported = actual.iat[i, j], expected.iat[i, j]
            if (field not in ("high", "low") or abs(value - exported) > exported * 0.00005
                    or (hours.start24 == hour).sum() != 24):
                raise error
            day = files[1440]
            print(f"警告 {label} {day.name} 第 {positions[0]+i+2} 行日线 {field} "
                  f"为 {exported}，使用与四小时线一致的小时合成值 {value}")
        # Include the overlapping first bar for display once its period has closed.
        periods[tf] = json.loads(bars.iloc[:positions[0]+1].to_json(orient="values"))
    if (hours.hour.iloc[0]+8)//24 >= (hours.hour.iloc[-1]+8)//24:
        raise ValueError("至少需要跨两个北京时间日期的行情")
    spec = settings.get("symbols", {}).get(symbol, {})
    for key, value in spec.items():
        if key == "rate" and value == "inverse":
            continue
        if key == "digits" and type(value) is int and 0 <= value <= 10:
            continue
        if key in ("unit", "point", "rate") and type(value) in (int, float) and np.isfinite(value) and value > 0:
            continue
        raise ValueError(f"无效的合约参数 {key}")
    return dict(source=source, symbol=symbol, timezone=timezone,
                spec=spec,
                rows=json.loads(hours.to_json(orient="values")), history=periods)


def discover(root):
    feeds = []
    for folder in sorted(root.glob("*/*")):
        if not folder.is_dir() or any(x.startswith(".") for x in (folder.name, folder.parent.name)):
            continue
        try:
            config = folder.parent / "settings.toml"
            settings = tomllib.loads(config.read_text(encoding="utf-8")) if config.exists() else {}
            feeds.append(load_feed(folder, settings))
        except (ValueError, OSError, TypeError, KeyError, AttributeError) as exc:
            print(f"跳过 {folder}，{exc}")
    if not feeds:
        raise ValueError("没有可用行情，请按 README.md 准备各周期 CSV")
    return feeds


def build():
    src = ROOT / "src"
    feeds = discover(ROOT / "data")
    payload = json.dumps(feeds, separators=(",", ":"), allow_nan=False).replace("<", "\\u003c")
    data = "const FEEDS=" + payload + ";"
    html = (src / "index.html").read_text(encoding="utf-8")
    logo = base64.b64encode((src / "logo.svg").read_bytes()).decode("ascii")
    html = html.replace('"logo.svg"', f'"data:image/svg+xml;base64,{logo}"')
    scripts = "\n".join((src / name).read_text(encoding="utf-8") for name in ("engine.js", "chart.js", "ui.js"))
    output = ROOT / "replay.html"
    tmp = output.with_suffix(".html.tmp")
    tmp.write_text(html.replace("/*DATA*/", data)
                   .replace("/*CODE*/", scripts), encoding="utf-8")
    tmp.replace(output)
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--build-only", action="store_true")
    args = parser.parse_args()
    page = build()
    if not args.build_only:
        webbrowser.open(page.as_uri())
    print(page)
