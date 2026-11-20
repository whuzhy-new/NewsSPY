"""Collect AP; use explicitly attributed public headlines if the site is restricted."""
from utils.translate_utils import tencent_translate
from utils.western_feeds import collect_news, public_index_fallback

FEED_URL = 'https://apnews.com/news-sitemap-content.xml'
PUBLISHER_HOSTS = ('apnews.com',)


def ap(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    rows = public_index_fallback(FEED_URL, 'AP', PUBLISHER_HOSTS, 'AP News')
    return collect_news(rows, 'AP', tencent_translate,
                        existing_ids, existing_titles, existing_bodies, existing_urls)
