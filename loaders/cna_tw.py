"""CNA public news API, with the publisher's RSS as a fallback."""

from utils.chinese_feeds import fetch_cna, normalize_items


def cna_tw(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    items = fetch_cna(taiwan=True)
    return normalize_items(items, existing_ids, existing_titles, existing_bodies, existing_urls)
