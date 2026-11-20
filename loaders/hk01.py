"""HK01 public international feed, without browser-state credentials."""

from utils.chinese_feeds import normalize_items
from utils.http_utils import get


def fetch_hk01(category_id):
    response = get(f'https://web-data.api.hk01.com/v2/feed/category/{category_id}',
                   params={'limit': 50, 'bucketId': '00000'})
    response.raise_for_status()
    payload = response.json()
    entries = payload.get('items')
    if not isinstance(entries, list):
        raise ValueError('HK01 新闻列表结构异常')
    items = []
    for entry in entries:
        article = entry.get('data') or {}
        if not article.get('publishUrl'):
            continue  # Non-article modules may share the feed.
        items.append({
            'newsID': article.get('articleId') or entry.get('id'), 'title': article.get('title'),
            'body': article.get('description'), 'media': 'HK01',
            'publish_time': article.get('publishTime'),
            'news_img': (article.get('mainImage') or {}).get('cdnUrl'),
            'url': article.get('publishUrl'),
        })
    return items


def hk01(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    return normalize_items(fetch_hk01(19), existing_ids, existing_titles, existing_bodies, existing_urls)
