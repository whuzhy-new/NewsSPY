"""Local collectors for the non-X AI News Digest sources."""

import base64
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
import hashlib
import json
import re
import time
from urllib.parse import urljoin
from xml.etree import ElementTree

from bs4 import BeautifulSoup
from requests import RequestException
from zhconv import zhconv

from loaders import scmp, wallstreetcn_global
from loaders.google_news import fetch_reuters_section
from utils.chinese_feeds import BEIJING, beijing_time, clean_text, fetch_rss, parse_rss
from utils.finance_feeds import require_items
from utils.http_utils import get, post
from utils.news_pool import canonical_url
from utils.text_utils import replace_text
from utils.translate_utils import deepseek_translate
from utils.western_feeds import fetch_feed, publisher_url

LIMIT = 20


def record(article_id, url, title, published, body='', image=''):
    return {'newsID': article_id, 'url': url, 'title': title, 'publish_time': published,
            'body': body, 'news_img': image}


def github_trending():
    root = ElementTree.fromstring(get('https://mshibanami.github.io/GitHubTrendingRSS/daily/all.xml').content)
    channel = root.find('channel')
    if channel is None:
        raise ValueError('GitHub Trending RSS 缺少 channel')
    rows = parse_rss(ElementTree.tostring(root), 'GitHub Trending')
    for row in rows:
        repo = row['title']
        if not repo or not publisher_url(row['url'] or '', ('github.com',)):
            row['url'] = ''
            continue
        row['newsID'] = repo
        row['publish_time'] = row['publish_time'] or channel.findtext('pubDate')
        summary = BeautifulSoup(row['body'], 'html.parser').find('p')
        if summary:
            row['body'] = summary.get_text(' ', strip=True)
    return rows


def hacker_news():
    base = 'https://hacker-news.firebaseio.com/v0'
    ids = require_items(get(f'{base}/topstories.json').json(), 'Hacker News')

    def fetch_item(item_id):
        try:
            item = get(f'{base}/item/{item_id}.json').json()
        except (RequestException, ValueError):
            return None
        if not isinstance(item, dict) or item.get('deleted') or item.get('dead') or item.get('type') != 'story':
            return None
        url = item.get('url') or f'https://news.ycombinator.com/item?id={item_id}'
        return record(item_id, url, item.get('title'), item.get('time'), item.get('text'))

    with ThreadPoolExecutor(max_workers=5) as pool:
        return [row for row in pool.map(fetch_item, ids[:LIMIT]) if row]


def wordpress_news(host, media, **filters):
    payload = get(f'https://{host}/wp-json/wp/v2/posts', params={
        'per_page': LIMIT, '_embed': 'wp:featuredmedia',
        '_fields': 'id,link,date_gmt,title,excerpt,_links,_embedded', **filters,
    }).json()
    rows = []
    for item in require_items(payload, media):
        images = item.get('_embedded', {}).get('wp:featuredmedia', [])
        image = images[0].get('source_url') if images else ''
        published = str(item.get('date_gmt') or '').strip()
        if published and re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?', published):
            published += 'Z'
        rows.append(record(item.get('id'), item.get('link'), item.get('title', {}).get('rendered'),
                           published, item.get('excerpt', {}).get('rendered'), image))
    return rows


def verge_news():
    url = 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml'
    root = ElementTree.fromstring(get(url).content)
    entries = require_items(root.findall('{*}entry'), 'The Verge')
    rows = []
    for entry in entries:
        link = next((node.get('href') for node in entry.findall('{*}link')
                     if node.get('rel', 'alternate') == 'alternate'), '')
        # The Atom summary can omit the cover; the first image in content is the cover.
        img = BeautifulSoup(entry.findtext('{*}content', ''), 'html.parser').find('img')
        rows.append(record(entry.findtext('{*}id'), link, entry.findtext('{*}title'),
                           entry.findtext('{*}published'), entry.findtext('{*}summary'),
                           img.get('src') if img else ''))
    return rows


def wired_news():
    base = 'https://www.wired.com'
    page = BeautifulSoup(get(f'{base}/category/artificial-intelligence/').text, 'html.parser')
    links = dict.fromkeys(urljoin(base, a['href']) for a in page.select('a.summary-item__hed-link[href^="/story/"]'))

    def fetch_metadata(url):
        try:
            response = get(url, stream=True)
        except RequestException:
            return None
        try:
            head = bytearray()
            for chunk in response.iter_content(chunk_size=16384):
                head.extend(chunk)
                if b'</head>' in head.lower() or len(head) >= 262144:
                    break
        finally:
            response.close()
        metadata = {tag.get('property'): tag.get('content')
                    for tag in BeautifulSoup(bytes(head), 'html.parser').select('meta[property][content]')}
        return record(url, url, metadata.get('og:title'), metadata.get('article:published_time'),
                      metadata.get('og:description'), metadata.get('og:image'))

    with ThreadPoolExecutor(max_workers=4) as pool:
        return [row for row in pool.map(fetch_metadata, list(links)[:LIMIT]) if row]


def reuters_news():
    return fetch_reuters_section('technology')


def tmtpost_news():
    payload = get('https://api.tmtpost.com/v1/lists/category', params={
        'category_guid': '6916385', 'limit': LIMIT, 'offset': 0,
        'subtype': 'post;atlas;video_article;fm_audios;word', 'image_size': '["512_288"]',
        'post_fields': 'access;authors;number_of_reads;is_pro_post;is_paid_special_column_post;available;',
    }, headers={'app-key': '2015042403', 'app-version': 'web1.0', 'device': 'pc'}).json()
    if payload.get('result') != 'ok':
        raise ValueError('钛媒体栏目接口返回失败状态')
    rows = []
    for item in require_items(payload.get('data'), '钛媒体'):
        images = (item.get('thumb_image') or {}).get('original') or []
        cover = images[0] if isinstance(images, list) and images else images
        image = cover.get('url') if isinstance(cover, dict) else ''
        url = item.get('short_url') or item.get('share_link')
        rows.append(record(item.get('id') or item.get('post_id') or item.get('guid') or url,
                           url, item.get('title'), item.get('time_published'), item.get('summary'), image))
    return rows


def kr36_news():
    cursor = base64.b64encode(json.dumps({
        'firstId': 99999999, 'lastId': 99999999,
        'firstCreateTime': 9999999999999, 'lastCreateTime': 9999999999999,
    }).encode()).decode()
    payload = post('https://gateway.36kr.com/api/mis/nav/ifm/subNav/flow', json={
        'partner_id': 'web', 'timestamp': int(time.time() * 1000), 'param': {
            'subnavType': 1, 'subnavNick': 'AI', 'pageSize': LIMIT, 'pageEvent': 1,
            'pageCallback': cursor, 'siteId': 1, 'platformId': 2,
        },
    }, headers={'Origin': 'https://36kr.com', 'Referer': 'https://36kr.com/'}).json()
    if payload.get('code') != 0:
        raise ValueError('36氪 AI 栏目接口返回失败状态')
    rows = []
    for item in require_items(payload.get('data', {}).get('itemList'), '36氪'):
        fields = item.get('templateMaterial') or {}
        item_id = fields.get('itemId')
        if item_id:
            rows.append(record(item_id, f'https://36kr.com/p/{item_id}', fields.get('widgetTitle'),
                               fields.get('publishTime'), fields.get('summary'), fields.get('widgetImage')))
    return rows


def ifanr_news():
    payload = get('https://sso.ifanr.com/api/v5/wp/web-feed/', params={'limit': LIMIT, 'offset': 0}).json()
    return [record(item.get('post_id') or item.get('id'), item.get('post_url'), item.get('post_title'),
                   item.get('created_at') or item.get('created_at_format'),
                   item.get('post_excerpt'), item.get('post_cover_image'))
            for item in require_items(payload.get('objects'), '爱范儿')]


def pingwest_news():
    base = 'https://www.pingwest.com'
    payload = get(f'{base}/api/state/list', params={'last_id': ''}).json()
    if str(payload.get('status')) != '1':
        payload = get(f'{base}/api/state/list', params={'last_id': ''}).json()
    if str(payload.get('status')) != '1':
        raise ValueError('品玩资讯列表返回失败状态')
    html = BeautifulSoup(payload.get('data', {}).get('list') or '', 'html.parser')
    rows = []
    for item in html.select('section[data-id][data-t]'):
        link = item.select_one('.title a[href]')
        if not link:
            continue
        desc, img = item.select_one('.description'), item.select_one('img[src]')
        rows.append(record(item['data-id'], urljoin(base, link['href']), link.get_text(' ', strip=True),
                           item['data-t'], desc.get_text(' ', strip=True) if desc else '', img['src'] if img else ''))
    return rows


# Keep source names compatible with existing aidigest IDs.
SOURCES = {
    'scmp_news': ('南华早报', lambda: fetch_feed('https://www.scmp.com/rss/36/feed', '南华早报科技', scmp.PUBLISHER_HOSTS)),
    'reuters_news': ('Reuters', reuters_news),
    'techcrunch_news': ('TechCrunch', lambda: wordpress_news('techcrunch.com', 'TechCrunch', categories=577047203)),
    'verge_news': ('The Verge', verge_news),
    'wired_news': ('WIRED', wired_news),
    'tmtpost_news': ('钛媒体', tmtpost_news),
    'kr36_news': ('36氪', kr36_news),
    'ifanr_news': ('爱范儿', ifanr_news),
    'qbitai_news': ('量子位', lambda: wordpress_news('www.qbitai.com', '量子位')),
    'pingwest_news': ('品玩', pingwest_news),
    'mtr_news': ('MIT Technology Review', lambda: fetch_rss(
        'https://www.technologyreview.com/topic/artificial-intelligence/feed/', 'MIT Technology Review')),
    'wscn_news': ('华尔街见闻', lambda: wallstreetcn_global.fetch_articles('ai')),
    'github_trending': ('GitHub Trending', github_trending),
    'hn_news': ('Hacker News', hacker_news),
}


def collect_source(source, existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    media, fetch = SOURCES[source]
    try:
        rows = fetch()
    except (KeyError, TypeError, AttributeError) as exc:
        raise ValueError(f'{media} 的新闻字段结构已变化') from exc
    if not rows:
        raise ValueError(f'{media} 未返回新闻条目')

    ids = set(existing_ids or ())
    urls = {canonical_url(url) for url in (existing_urls or ())}
    now = datetime.now(BEIJING)
    newest, oldest = now + timedelta(minutes=5), now - timedelta(days=7)
    candidates = []
    for row in rows:
        try:
            title = clean_text(row.get('title'))
            url = canonical_url(row.get('url'))
            date = beijing_time(row.get('publish_time'))
            published = datetime.fromisoformat(date).replace(tzinfo=BEIJING)
            if not title or not url or published > newest:
                continue
        except (ValueError, TypeError, OverflowError, OSError):
            continue
        candidates.append((date, title, url, row, published >= oldest))
    if not candidates:
        raise ValueError(f'{media} 未返回具有有效标题、原文地址和发布时间的条目')

    output = []
    for date, title, url, row, recent in sorted(candidates, key=lambda item: item[0], reverse=True):
        native_id = row.get('newsID') or hashlib.sha256(url.encode()).hexdigest()[:24]
        news_id = f'aidigest:{source}|{native_id}'
        if not recent or news_id in ids or url in urls:
            continue
        body = clean_text(row.get('body'))
        if not re.search(r'[\u3400-\u9fff]', title) and re.search(r'[A-Za-z]{3}', title):
            translated_title, translated_body = deepseek_translate(title, body).split('|', 1)
        else:
            translated_title = zhconv.convert(replace_text(title), 'zh-cn')
            translated_body = zhconv.convert(replace_text(body), 'zh-cn')
        image = row.get('news_img')
        if isinstance(image, dict):
            image = image.get('uri') or image.get('url')
        output.append({
            'newsID': news_id, 'title': title, 'translated_title': translated_title,
            'media': media, 'publish_time': date, 'body': body, 'translated_body': translated_body,
            'news_img': canonical_url(image), 'url': url,
        })
        ids.add(news_id)
        urls.add(url)
        if len(output) >= LIMIT:
            break
    print(f'{media}：读取 {len(candidates)} 条有效记录，新增候选 {len(output)} 条', flush=True)
    return output
