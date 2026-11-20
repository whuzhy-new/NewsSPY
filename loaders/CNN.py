"""Use CNN's maintained news sitemap instead of expiring MSN credentials."""
from urllib.parse import urlsplit
from utils.translate_utils import tencent_translate
from utils.western_feeds import collect_news, fetch_feed, public_page_summary

FEED_URL = "https://edition.cnn.com/sitemap/news.xml"
PUBLISHER_HOSTS = ("cnn.com",)


def is_url_allowed(url, keywords=None):
    excluded = set(keywords or ("sports", "sport", "entertainment", "style", "travel", "health", "weather"))
    return not excluded.intersection(urlsplit(url).path.lower().split("/"))


def CNN(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    rows = fetch_feed(FEED_URL, "CNN", PUBLISHER_HOSTS)
    return collect_news(rows, "CNN", tencent_translate,
                        existing_ids, existing_titles, existing_bodies, existing_urls,
                        limit=30, allow_url=is_url_allowed, enrich=public_page_summary)
