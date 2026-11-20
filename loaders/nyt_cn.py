"""The New York Times Chinese edition's official RSS."""

from utils.chinese_feeds import fetch_rss, normalize_items


def nyt_cn(**existing):
    items = fetch_rss('https://cn.nytimes.com/rss/', '纽约时报中文网')
    return normalize_items(items, dedupe_titles=False, **existing)
