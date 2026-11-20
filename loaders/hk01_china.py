"""HK01's 即時中國 section."""

from loaders.hk01 import fetch_hk01
from utils.chinese_feeds import normalize_items


def hk01_china(**existing):
    return normalize_items(fetch_hk01(364), dedupe_titles=False, **existing)
