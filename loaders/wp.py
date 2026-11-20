"""Collect public 华盛顿邮报 headlines and summaries from the publisher's RSS."""
from utils.translate_utils import tencent_translate
from utils.western_feeds import collect_news, fetch_feed

FEED_URL = 'https://feeds.washingtonpost.com/rss/world'
PUBLISHER_HOSTS = ('washingtonpost.com',)


def wp(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    rows = fetch_feed(FEED_URL, '华盛顿邮报', PUBLISHER_HOSTS)
    return collect_news(rows, '华盛顿邮报', tencent_translate,
                        existing_ids, existing_titles, existing_bodies, existing_urls)
