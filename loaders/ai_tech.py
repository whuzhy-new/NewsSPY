"""AI/technology sources with real publication timestamps and explicit failures."""

import logging

from utils.chinese_feeds import clean_text, fetch_rss, normalize_items
from utils.http_utils import get

LOGGER = logging.getLogger(__name__)


def _fetch_jiqizhixin():
    response = get('https://www.jiqizhixin.com/api/article_library/articles.json',
                   params={'sort': 'time', 'page': 1, 'per': 20})
    response.raise_for_status()
    payload = response.json()
    articles = payload.get('articles')
    if payload.get('success') is False or not isinstance(articles, list) or not articles:
        raise ValueError('机器之心未返回文章列表')
    return [{
        'newsID': article.get('id'), 'title': article.get('title'),
        'body': clean_text(article.get('content') or '')[:800], 'media': '机器之心',
        'publish_time': article.get('publishedAt'), 'news_img': article.get('coverImageUrl'),
        'url': f"https://www.jiqizhixin.com/articles/{article['slug']}" if article.get('slug') else '',
    } for article in articles]


def _fetch_mit_technology_review():
    # Unlike the topic API, the public feed includes actual pubDate values.
    return fetch_rss('https://www.technologyreview.com/topic/artificial-intelligence/feed/',
                     'MIT Technology Review')


def _find_archive_posts(payload):
    """Beehiiv moved archive posts into the rendered page's data block."""
    old_posts = (payload.get('paginatedPosts') or {}).get('posts')
    if isinstance(old_posts, list) and old_posts:
        return old_posts
    page = payload.get('page') or {}
    version = page.get('viewable_page_version') or {}
    root = version.get('content') or {}

    def walk(node):
        if isinstance(node, dict):
            attrs = node.get('attrs') or {}
            posts = (attrs.get('data') or {}).get('posts')
            if isinstance(posts, list) and posts:
                return posts
            for child in node.get('content') or []:
                found = walk(child)
                if found:
                    return found
        return []

    posts = walk(root)
    if not posts:
        raise ValueError('Superhuman archive 缺少公开文章数据')
    return posts


def _fetch_superhuman():
    response = get('https://www.superhuman.ai/archive',
                   params={'page': 1, '_data': 'routes/archive'},
                   headers={'Accept': 'application/json'})
    response.raise_for_status()
    posts = _find_archive_posts(response.json())
    return [{
        'newsID': post.get('id'), 'title': post.get('web_title'),
        'body': post.get('web_subtitle') or '', 'media': 'Superhuman',
        'publish_time': post.get('override_scheduled_at') or post.get('scheduled_at') or post.get('created_at'),
        'news_img': post.get('image_url'),
        'url': f"https://www.superhuman.ai/p/{post['slug']}" if post.get('slug') else '',
    } for post in posts if not post.get('hide_from_feed')]


def ai_tech(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    fetched = []
    failures = []
    for name, fetcher, translate in (
        ('机器之心', _fetch_jiqizhixin, False),
        ('MIT Technology Review', _fetch_mit_technology_review, True),
        ('Superhuman', _fetch_superhuman, True),
    ):
        try:
            items = fetcher()
            if not items:
                raise ValueError('来源未返回新闻条目')
            fetched.append((name, items, translate))
        except Exception as exc:
            failures.append(name)
            LOGGER.warning('%s 采集失败：%s', name, exc)
    if not fetched:
        raise RuntimeError('AI/科技资讯所有来源均采集失败：' + '、'.join(failures))
    result = []
    for name, items, translate in fetched:
        normalized = normalize_items(
            items, list(existing_ids or []) + [item['newsID'] for item in result],
            list(existing_titles or []) + [item['title'] for item in result], existing_bodies,
            list(existing_urls or []) + [item['url'] for item in result], translate=translate)
        print(f'{name} 返回 {len(items)} 条，新增 {len(normalized)} 条')
        result.extend(normalized)
    return result
