"""Collect public 南华早报 headlines and summaries from the publisher's RSS."""
from utils.translate_utils import tencent_translate
from utils.western_feeds import collect_news, fetch_feed

PUBLISHER_HOSTS = ('scmp.com',)
SECTION_FEEDS = {
    'scmp_china': (4, 'China'),
    'scmp_china_politics': (318198, 'Policies & Politics'),
    'scmp_china_diplomacy': (318199, 'Diplomacy & Defence'),
    'scmp_money_wealth': (318200, 'Money & Wealth'),
    'scmp_china_economy': (318421, 'China Economy'),
    'scmp_china_tech': (320663, 'China Tech'),
}


def collect_rss(feed_id, section, existing_ids=None, existing_titles=None, existing_bodies=None,
                existing_urls=None, *, limit=40):
    url = f'https://www.scmp.com/rss/{feed_id}/feed'
    rows = fetch_feed(url, f'南华早报 {section}', PUBLISHER_HOSTS)
    if not rows:
        raise ValueError(f'南华早报 {section} RSS 未返回有效新闻')
    return collect_news(rows, '南华早报', tencent_translate, existing_ids, existing_titles,
                        existing_bodies, existing_urls, limit=limit)


def scmp(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    return collect_rss(91, 'News', existing_ids, existing_titles, existing_bodies, existing_urls)
