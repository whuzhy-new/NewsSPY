"""Collect public Bloomberg headlines and summaries from the publisher's RSS."""
from utils.translate_utils import tencent_translate
from utils.western_feeds import collect_news, fetch_feed

FEED_URL = 'https://feeds.bloomberg.com/markets/news.rss'
PUBLISHER_HOSTS = ('bloomberg.com',)


def bloomberg(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    rows = fetch_feed(FEED_URL, 'Bloomberg', PUBLISHER_HOSTS)
    return collect_news(rows, 'Bloomberg', tencent_translate,
                        existing_ids, existing_titles, existing_bodies, existing_urls)
