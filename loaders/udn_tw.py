"""UDN public latest-news API; article IDs come from the last story segment."""

from utils.chinese_feeds import fetch_udn, normalize_items


def udn_tw(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    items = fetch_udn(taiwan=True)
    return normalize_items(items, existing_ids, existing_titles, existing_bodies, existing_urls)
