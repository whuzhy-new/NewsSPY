"""Read selected editorial feeds from Xinhuanet's public JSON."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import hashlib
import re
from urllib.parse import urljoin

from bs4 import BeautifulSoup
from requests import RequestException

from utils.chinese_feeds import BEIJING, beijing_time, clean_text
from utils.http_utils import get
from utils.news_pool import canonical_url
from utils.western_feeds import publisher_url

ORIGIN = 'https://www.news.cn/'
HOSTS = ('news.cn', 'xinhuanet.com')
MEDIA = '新华网'
RECENT_LIMIT = 30
FEEDS = {
    'xinhua_discipline': ('廉政资讯', 'legal/ffu/lzzx/ds_cd2bd365f0e1464a9c388a8288dbb924.json'),
    'xinhua_documents': ('中央文件·文件发布', 'politics/zywj/ds_fa4d1c1ddde34b3eb63719d67879d727.json'),
}

CASE_ACTION = re.compile(
    r'接受.{0,22}(?:调查|审查)|被查|开除党籍|开除公职|双开|党纪|政务处分|'
    r'立案审查|移送|立案侦查|被逮捕|决定逮捕|公诉|提起诉讼|涉嫌(?:受贿|贪污)|'
    r'(?:受贿|贪污|职务犯罪|违纪违法|行贿|滥用职权).{0,25}(?:案|获刑|判处)|'
    r'一审|二审|宣判|遣返|引渡|被起诉|被通缉|留置'
)


def in_scope(source, title, summary):
    if source == 'xinhua_discipline':
        return bool(CASE_ACTION.search(f'{title} {summary}'))
    return True  # The file-release feed is already curated by Xinhuanet.


def parse_item(item, feed_url, latest):
    if item.get('publishType') not in (None, 'published'):
        return None
    url = canonical_url(urljoin(ORIGIN, str(item.get('publishUrl') or '')))
    title = clean_text(item.get('showTitle')) or clean_text(item.get('title'))
    if not title or not item.get('publishUrl') or not publisher_url(url, HOSTS):
        return None
    try:
        published = beijing_time(item.get('publishTime'))
    except (ValueError, TypeError, OverflowError, OSError):
        return None
    if published > latest:
        return None

    body = clean_text(item.get('summary')) or clean_text(item.get('shareSummaryValue'))
    images = item.get('titleImages')
    image_url = next((image['imageUrl'] for image in (images if isinstance(images, list) else [])
                      if isinstance(image, dict) and isinstance(image.get('imageUrl'), str) and image['imageUrl']), '')
    image = canonical_url(urljoin(feed_url, image_url)) if image_url else ''
    return {
        'newsID': str(item.get('contentId') or hashlib.sha256(url.encode()).hexdigest()[:24]),
        'title': title, 'translated_title': title, 'media': MEDIA, 'publish_time': published,
        'body': body, 'translated_body': body, 'news_img': image, 'url': url,
    }


def fill_excerpt(row):
    if row['body']:
        return row
    try:
        with get(row['url']) as response:
            page = BeautifulSoup(response.content, 'html.parser')
    except RequestException:
        return row
    paragraphs = (clean_text(node.get_text(' ', strip=True)) for node in page.select('#detail p, #p-detail p'))
    lead = next((text for text in paragraphs if len(text) >= 20), '')
    return {**row, 'body': lead[:280], 'translated_body': lead[:280]}


def collect_source(source, existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    label, path = FEEDS[source]
    feed_url = urljoin(ORIGIN, path)
    with get(feed_url) as response:
        payload = response.json()
    items = payload.get('datasource') if isinstance(payload, dict) else None
    if not isinstance(items, list) or not items:
        raise ValueError(f'新华网 {label} JSON 缺少新闻列表')

    latest = datetime.now(BEIJING).strftime('%Y-%m-%d %H:%M')
    rows = [row for item in items if isinstance(item, dict) and (row := parse_item(item, feed_url, latest))]
    if not rows:
        raise ValueError(f'新华网 {label} 未返回有效新闻')
    ids = {str(value) for value in existing_ids or ()}
    urls = {canonical_url(url) for url in existing_urls or ()}
    candidates = sorted((row for row in rows if in_scope(source, row['title'], row['body'])),
                        key=lambda row: row['publish_time'], reverse=True)
    selected = []
    for row in candidates[:RECENT_LIMIT]:
        if row['newsID'] in ids or row['url'] in urls:
            continue
        selected.append(row)
        ids.add(row['newsID'])
        urls.add(row['url'])
    with ThreadPoolExecutor(max_workers=4) as workers:
        return list(workers.map(fill_excerpt, selected))
