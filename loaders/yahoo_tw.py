"""Collect the Yahoo Taiwan politics stream and its publisher-provided summaries."""

import json
import logging
from urllib.parse import urlsplit
from xml.etree.ElementTree import ParseError

from bs4 import BeautifulSoup
from requests import RequestException
from utils.chinese_feeds import fetch_rss, normalize_items
from utils.http_utils import get
from utils.western_feeds import fetch_google_news

POLITICS = 'https://tw.news.yahoo.com/politics/'
RSS = 'https://tw.news.yahoo.com/rss/politics'
MEDIA = 'Yahoo奇摩'
LOGGER = logging.getLogger(__name__)


def _politics_stream(content):
    soup = BeautifulSoup(content, 'html.parser')
    marker = 'root.App.main = '
    script = next((tag.string for tag in soup.find_all('script') if marker in (tag.string or '')), '')
    if not script:
        raise ValueError('Yahoo 政治频道缺少公开列表数据')
    page, _ = json.JSONDecoder().raw_decode(script.split(marker, 1)[1].lstrip())
    stores = page['context']['dispatcher']['stores']
    store = stores.get('ApacStreamStore') or stores['StreamStore']
    records = []
    for stream in store['streams'].values():
        for entry in stream['data']['stream_items']:
            if entry.get('type') not in ('article', 'video'):
                continue
            url = entry.get('url') or ''
            if urlsplit(url).hostname != 'tw.news.yahoo.com' or not urlsplit(url).path.endswith('.html'):
                continue
            image = next((item['url'] for item in (entry.get('images') or {}).values() if item.get('url')), '')
            records.append({
                'newsID': entry.get('id'), 'title': entry.get('title'), 'url': url,
                'publish_time': entry.get('pubtime'), 'body': entry.get('summary'),
                'news_img': image, 'media': MEDIA,
            })
    return records


def yahoo_tw(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    existing = (existing_ids, existing_titles, existing_bodies, existing_urls)
    try:
        response = get(POLITICS, use_news_proxy=False)
        return normalize_items(_politics_stream(response.content), *existing)
    except (RequestException, KeyError, TypeError, ValueError) as exc:
        LOGGER.warning('Yahoo 政治频道网页暂不可用（%s），尝试官方 RSS', type(exc).__name__)
    try:
        return normalize_items(fetch_rss(RSS, MEDIA, use_news_proxy=False), *existing)
    except (RequestException, ParseError, ValueError) as exc:
        LOGGER.warning('Yahoo 政治 RSS 暂不可用（%s），改用 Google News 公开索引', type(exc).__name__)
    rows = fetch_google_news(
        'site:tw.news.yahoo.com 台灣 政治 when:2d', MEDIA, ('tw.news.yahoo.com',),
        ('Yahoo新聞', 'Yahoo奇摩新聞', 'Yahoo奇摩'), locale=('zh-TW', 'TW', 'TW:zh-Hant'),
        use_news_proxy=False,
    )
    return normalize_items([dict(row, media=MEDIA) for row in rows], *existing)[:40]
