"""CNA Cross-Strait coverage, with the official RSS as a fallback."""

from utils.chinese_feeds import fetch_cna, normalize_items


def cna_china(**existing):
    items = normalize_items(fetch_cna(cross_strait=True), dedupe_titles=False, **existing)
    return sorted(items, key=lambda item: item['publish_time'], reverse=True)
