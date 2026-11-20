"""Collect the Central News Agency's cross-category latest news list."""

from utils.chinese_feeds import fetch_cna, normalize_items


def cna_latest(**existing):
    items = normalize_items(fetch_cna(latest=True), dedupe_titles=False, **existing)
    return sorted(items, key=lambda item: item['publish_time'], reverse=True)
