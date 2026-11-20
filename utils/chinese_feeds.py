"""Shared public-feed parsing for the Chinese, FT and POLITICO loaders.

No credentials, browser cookies, database writes or import-time requests belong here.
"""

import hashlib
import html
import logging
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta
from email.utils import parsedate_to_datetime
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from xml.etree import ElementTree

from bs4 import BeautifulSoup
from requests import RequestException
from zhconv import zhconv

from utils.http_utils import get, post
from utils.text_utils import is_text_dissimilar, replace_text
from utils.western_feeds import FeedError, fetch_google_news

LOGGER = logging.getLogger(__name__)
BEIJING = timezone(timedelta(hours=8))


def clean_text(value):
    value = html.unescape(html.unescape(str(value or '')))
    return re.sub(r'\s+', ' ', BeautifulSoup(value, 'html.parser').get_text(' ', strip=True)).strip()


def canonical_url(value, base=''):
    from urllib.parse import urljoin
    if not str(value or '').strip():
        return ''
    parts = urlsplit(urljoin(base, str(value or '').strip()))
    if parts.scheme not in ('https', 'http') or not parts.netloc:
        return ''
    query = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True)
             if not k.lower().startswith(('utm_', 'syn-')) and k.lower() not in ('from', 'ref', 'guccounter')]
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), ''))


def beijing_time(value):
    """Keep explicit offsets; Chinese API timestamps without an offset are local time."""
    text = str(value or '').strip()
    if not text:
        raise ValueError('缺少来源发布时间')
    if isinstance(value, (float, int)) or re.fullmatch(r'\d{10}(?:\d{3})?', text):
        number = float(value)
        dt = datetime.fromtimestamp(number / 1000 if number > 1e12 else number, timezone.utc)
    else:
        if re.fullmatch(r'\d{4}[-/]\d{2}[-/]\d{2}', text):
            raise ValueError('来源只提供日期，不能伪造发布时间')
        try:
            dt = datetime.fromisoformat(text.replace('/', '-').replace('Z', '+00:00'))
        except ValueError:
            dt = parsedate_to_datetime(text)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=BEIJING)
    return dt.astimezone(BEIJING).strftime('%Y-%m-%d %H:%M')


def normalize_items(candidates, existing_ids=None, existing_titles=None,
                    existing_bodies=None, existing_urls=None, *, translate=False, dedupe_titles=True):
    """Validate records before deduplication/paid translation; never invent missing dates."""
    if not isinstance(candidates, list) or not candidates:
        raise ValueError('来源未返回可解析的新闻条目')
    ids = {str(value) for value in (existing_ids or [])}
    urls = {canonical_url(value) for value in (existing_urls or [])}
    titles = list(existing_titles or [])
    result = []
    valid = 0
    for source_item in candidates:
        item = dict(source_item)
        try:
            title = clean_text(item.get('title'))
            body = clean_text(item.get('body'))
            url = canonical_url(item.get('url'))
            if not title or not url:
                raise ValueError('缺少新闻标题或原文地址')
            published = beijing_time(item.get('publish_time'))
            news_id = str(item.get('newsID') or hashlib.sha256(url.encode()).hexdigest()[:24])
            valid += 1
        except (ValueError, TypeError, OverflowError) as exc:
            LOGGER.warning('%s 跳过无效条目：%s', item.get('media', '新闻源'), exc)
            continue
        duplicate = news_id in ids or url in urls or (dedupe_titles and not is_text_dissimilar(title, titles))
        ids.add(news_id)
        urls.add(url)
        if duplicate:
            continue
        if translate:
            # Compatibility name is retained while the central translator uses DeepSeek.
            from utils.translate_utils import tencent_translate
            translated = tencent_translate(title, body)
            if not isinstance(translated, str) or '|' not in translated:
                raise ValueError('翻译服务未返回标题和摘要')
            translated_title, translated_body = translated.split('|', 1)
        else:
            translated_title = zhconv.convert(replace_text(title), 'zh-cn')
            translated_body = zhconv.convert(replace_text(body), 'zh-cn')
        result.append({
            'newsID': news_id, 'title': title, 'translated_title': translated_title,
            'media': item.get('media', ''), 'publish_time': published,
            'body': body, 'translated_body': translated_body,
            'news_img': canonical_url(item.get('news_img')), 'url': url,
        })
        titles.append(title)
    if valid == 0:
        raise ValueError('来源所有条目缺少有效标题、地址或发布时间')
    return result


def parse_rss(content, media):
    root = ElementTree.fromstring(content)
    entries = root.findall('.//item')
    if not entries:
        raise ValueError(f'{media} RSS 未返回新闻 item')
    parsed = []
    for entry in entries:
        link = entry.findtext('link') or ''
        description = entry.findtext('description') or ''
        image = ''
        for child in entry.iter():
            local = child.tag.rsplit('}', 1)[-1]
            if local in ('thumbnail', 'content', 'enclosure') and child.get('url'):
                candidate = child.get('url')
                if local == 'thumbnail' or child.get('type', '').startswith('image') or re.search(r'\.(?:jpe?g|png|webp)(?:[?&]|$)', candidate, re.I):
                    image = candidate
                    break
        if not image:
            encoded = entry.findtext('{http://purl.org/rss/1.0/modules/content/}encoded') or description
            if re.match(r'^https?://\S+\.(?:jpe?g|png|webp)(?:\?.*)?$', encoded.strip(), re.I):
                image = encoded.strip()
            else:
                tag = BeautifulSoup(html.unescape(encoded), 'html.parser').find('img')
                if tag:
                    image = tag.get('src') or ''
        news_id = entry.findtext('guid') or ''
        if media == '中央社':
            match = re.search(r'/(\d+)\.aspx', link)
            news_id = match.group(1) if match else news_id
        parsed.append({
            'newsID': news_id, 'title': entry.findtext('title'), 'body': description,
            'media': media, 'publish_time': entry.findtext('pubDate') or entry.findtext('{http://purl.org/dc/elements/1.1/}date'),
            'url': link, 'news_img': image,
        })
    return parsed


def fetch_rss(url, media, **request_options):
    response = get(url, **request_options)
    response.raise_for_status()
    return parse_rss(response.content, media)


def fetch_cna(*, taiwan=False, cross_strait=False, latest=False):
    if latest:
        category, slug, page_size, pages = 'aall', None, '20', (1, 2, 3)
    elif cross_strait:
        category, slug, page_size, pages = 'acn', 'mainland', '20', (1, 2)
    elif taiwan:
        category, slug, page_size, pages = 'aipl', 'politics', '20', (1,)
    else:
        category, slug, page_size, pages = 'aopl', 'intworld', '50', (1,)
    base = 'https://www.cna.com.tw'
    try:
        records = []
        for page in pages:
            response = post(f'{base}/cna2018api/api/WNewsList',
                            json={'action': '0', 'category': category, 'pagesize': page_size, 'pageidx': page},
                            headers={'Origin': base, 'Referer': f'{base}/list/{category}.aspx',
                                     'X-Requested-With': 'XMLHttpRequest'})
            entries = response.json()['ResultData']['Items']
            if not isinstance(entries, list):
                raise ValueError('CNA API 新闻列表结构异常')
            if not entries:
                break
            records.extend({
                'newsID': article.get('Id'), 'title': article.get('HeadLine'),
                'body': article.get('Content') or article.get('Description') or '',
                'media': '中央社', 'publish_time': article.get('CreateTime'),
                'news_img': article.get('ImageL') or '',
                'url': canonical_url(article.get('PageUrl'), base),
            } for article in entries)
        if not records:
            raise ValueError('CNA API 未返回新闻条目')
    except Exception as exc:
        if latest:
            LOGGER.warning('CNA 即時 API 暂不可用（%s），改用官方列表', type(exc).__name__)
            return _cna_latest_page(base)
        LOGGER.warning('CNA API 暂不可用（%s），改用官方 RSS', type(exc).__name__)
        return fetch_rss(f'https://feeds.feedburner.com/rsscna/{slug}', '中央社')

    if cross_strait:
        try:
            rss = fetch_rss(f'https://feeds.feedburner.com/rsscna/{slug}', '中央社')
        except Exception as exc:
            LOGGER.warning('CNA 两岸 RSS 暂不可用（%s），保留 API 条目', type(exc).__name__)
        else:
            # The list API supplies images, while the RSS supplies summaries and
            # can include newer articles. Match on the publisher's article ID.
            by_id = {record['newsID']: record for record in records}
            for item in rss:
                record = by_id.get(item['newsID'])
                if record:
                    record['body'] = record['body'] or item['body']
                else:
                    records.append(item)
    return records


def _cna_latest_page(base):
    response = get(f'{base}/list/aall.aspx')
    soup = BeautifulSoup(response.content, 'html.parser')
    records = []
    for card in soup.select('#jsMainList > li'):
        link = card.select_one('a[href]')
        title = card.select_one('.listInfo h2')
        date = card.select_one('time[datetime]')
        if not link or not title or not date:
            continue
        url = canonical_url(link['href'], base)
        match = re.fullmatch(r'/news/[^/]+/(\d+)\.aspx', urlsplit(url).path)
        if not match or urlsplit(url).hostname != 'www.cna.com.tw':
            continue
        image = card.select_one('img')
        records.append({
            'newsID': match.group(1), 'title': title.get_text(' ', strip=True), 'body': '',
            'media': '中央社', 'publish_time': date['datetime'], 'url': url,
            'news_img': image.get('data-src') or image.get('src') or '' if image else '',
        })
    return records


def _udn_article_id(url):
    if urlsplit(url).hostname not in ('udn.com', 'www.udn.com'):
        return ''
    match = re.fullmatch(r'/[^/]+/story/\d+/(\d+)/?', urlsplit(url).path)
    return match.group(1) if match else ''


def _udn_page(path):
    base = 'https://udn.com'
    response = get(base + path, use_news_proxy=False)
    records = []
    for card in BeautifulSoup(response.content, 'html.parser').select('.story-list__news'):
        link = card.select_one('.story-list__text h2 a[href], .story-list__text h3 a[href], .story-list__text h4 a[href]')
        date = card.select_one('.story-list__time')
        if not link or not date:
            continue
        url = canonical_url(link['href'], base)
        news_id = _udn_article_id(url)
        if not news_id:
            continue
        body = card.select_one('.story-list__text p')
        image = card.select_one('img')
        records.append({
            'newsID': news_id, 'title': link.get_text(' ', strip=True),
            'body': body.get_text(' ', strip=True) if body else '', 'media': 'UDN',
            'publish_time': date.get('datetime') or date.get_text(strip=True),
            'news_img': canonical_url(image.get('data-src') or image.get('src'), base) if image else '',
            'url': url,
        })
    return records


def _udn_index(sections):
    def fetch_section(section):
        try:
            return fetch_google_news(
                f'when:2d site:udn.com/news/story/{section}/', 'UDN', ('udn.com',),
                ('UDN', '聯合新聞網', '聯合新聞網udn'), locale=('zh-TW', 'TW', 'TW:zh-Hant'),
                use_news_proxy=False,
            )
        except FeedError as exc:
            LOGGER.warning('UDN Google News 索引 %s 读取失败：%s', section, exc)
            return []

    with ThreadPoolExecutor(max_workers=4) as pool:
        records = [dict(row, media='UDN') for rows in pool.map(fetch_section, sections) for row in rows]
    unique = {}
    for row in sorted(records, key=lambda item: item['publish_time'], reverse=True):
        unique.setdefault(row['newsID'], row)
    return list(unique.values())


def fetch_udn(*, taiwan=False, cross_strait=False):
    if cross_strait:
        # Category 6640 has six stories per page, starting at page 0.
        pages = (0, 1, 2)
        params = {'channelId': '2', 'type': 'cate_latest_news', 'cate_id': '6640', 'totalRecNo': '18'}
        path, sections, limit = '/news/cate/6640', ('7331', '7332', '7333', '7335'), 18
    elif taiwan:
        pages = (1, 2)
        params = {'channelId': '2', 'type': 'cate_latest_news', 'cate_id': '6638', 'totalRecNo': '306'}
        path, sections, limit = '/news/cate/6638', ('6656', '124652', '125061', '10930', '7314', '123527', '121461'), 40
    else:
        pages = (1, 2)
        params = {'channelId': '1', 'cate_id': '5', 'type': 'breaknews', 'totalRecNo': '102'}
        path, sections, limit = '/news/breaknews/1/5', ('6809', '6810', '6811', '6812', '6813', '125066'), 40
    try:
        records = _udn_api(pages, params)
        if records:
            return records
    except (RequestException, ValueError) as exc:
        LOGGER.warning('UDN 列表接口暂不可用（%s）', type(exc).__name__)
    try:
        records = _udn_page(path)
        if records:
            return records
    except RequestException as exc:
        LOGGER.warning('UDN 栏目网页暂不可用（%s）', type(exc).__name__)
    records = _udn_index(sections)
    if not records:
        raise ValueError('UDN 列表接口、栏目网页与 Google News 索引均未返回有效条目')
    LOGGER.info('UDN %s 使用 Google News 公开索引', path)
    return records[:limit]


def _udn_api(pages, params):
    records = []
    for page in pages:
        try:
            response = get('https://udn.com/api/more', params={'page': page, **params}, use_news_proxy=False)
        except RequestException:
            if records:
                break
            raise
        payload = response.json()
        entries = payload.get('lists')
        if payload.get('state') is False or not isinstance(entries, list):
            raise ValueError('UDN 新闻列表返回异常')
        for entry in entries:
            url = canonical_url(entry.get('titleLink'), 'https://udn.com')
            news_id = _udn_article_id(url)
            if not news_id:
                continue
            records.append({
                'newsID': news_id, 'title': entry.get('title'),
                'body': entry.get('paragraph'), 'media': 'UDN',
                'publish_time': (entry.get('time') or {}).get('date'),
                'news_img': entry.get('url'), 'url': url,
            })
        if payload.get('end'):
            break
    return records
