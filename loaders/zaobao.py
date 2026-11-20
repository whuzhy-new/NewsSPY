"""Lianhe Zaobao's public realtime headlines and publisher summaries."""

from utils.chinese_feeds import canonical_url, normalize_items
from utils.http_utils import get


def zaobao(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    response = get('https://www.zaobao.com.sg/_plat/api/v2/client/realtime-articles')
    response.raise_for_status()
    payload = response.json()
    entries = (payload.get('response') or {}).get('realtimeArticles')
    if payload.get('code') != 200 or not isinstance(entries, list):
        raise ValueError('联合早报实时列表返回异常')
    items = [{
        'newsID': article.get('id'), 'title': article.get('title'),
        'body': article.get('summary'), 'media': '联合早报',
        'publish_time': article.get('timestamp'), 'news_img': article.get('thumbnail'),
        'url': canonical_url(article.get('href'), 'https://www.zaobao.com.sg'),
    } for article in entries if article.get('item_type') == 'article']
    return normalize_items(items, existing_ids, existing_titles, existing_bodies, existing_urls)
