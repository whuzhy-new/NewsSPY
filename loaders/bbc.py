"""Collect public BBC headlines and summaries from the publisher's RSS."""
from utils.translate_utils import tencent_translate
from utils.western_feeds import collect_news, fetch_feed

FEED_URL = 'https://feeds.bbci.co.uk/news/world/rss.xml'
PUBLISHER_HOSTS = ('bbc.com', 'bbc.co.uk')


def bbc(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    rows = fetch_feed(FEED_URL, 'BBC', PUBLISHER_HOSTS)
    return collect_news(rows, 'BBC', tencent_translate,
                        existing_ids, existing_titles, existing_bodies, existing_urls)
