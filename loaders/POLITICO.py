"""Collect publisher-provided public RSS headlines and summaries."""

from utils.chinese_feeds import fetch_rss, normalize_items


def POLITICO(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    items = fetch_rss('https://rss.politico.com/politics-news.xml', 'POLITICO')
    return normalize_items(items, existing_ids, existing_titles, existing_bodies, existing_urls, translate=True)
