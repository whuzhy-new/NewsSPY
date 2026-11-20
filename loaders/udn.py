"""UDN public latest-news API; article IDs come from the last story segment."""

from utils.chinese_feeds import fetch_udn, normalize_items


def udn(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    items = fetch_udn(taiwan=False)
    return normalize_items(items, existing_ids, existing_titles, existing_bodies, existing_urls)
