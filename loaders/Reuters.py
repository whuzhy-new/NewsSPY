"""Reuters world news from the publisher-attributed Google News index."""
from loaders.google_news import fetch_reuters_section
from utils.translate_utils import tencent_translate
from utils.western_feeds import collect_news


def Reuters(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    rows = fetch_reuters_section('world')
    return collect_news(rows, 'Reuters', tencent_translate,
                        existing_ids, existing_titles, existing_bodies, existing_urls)
