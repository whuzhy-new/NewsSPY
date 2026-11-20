"""UDN Cross-Strait coverage from the publisher's category feed."""

from utils.chinese_feeds import fetch_udn, normalize_items


def udn_china(**existing):
    return normalize_items(fetch_udn(cross_strait=True), dedupe_titles=False, **existing)
