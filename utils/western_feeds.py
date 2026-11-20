"""Read publishers' public RSS/news sitemaps without browser credentials.

An empty, valid feed is distinct from an inaccessible or changed endpoint. Only
publisher-hosted article URLs are accepted, and missing dates are never replaced
with the crawl time.
"""

from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from html import unescape
from html.parser import HTMLParser
import hashlib
import re
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
import warnings
import xml.etree.ElementTree as ET

from utils.http_utils import get


BEIJING = timezone(timedelta(hours=8))
NEWS = "http://www.google.com/schemas/sitemap-news/0.9"
IMAGE = "http://www.google.com/schemas/sitemap-image/1.1"
MEDIA = "http://search.yahoo.com/mrss/"


class FeedError(RuntimeError):
    """The source could not be read; this is not a successful zero-news run."""


class _Text(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []

    def handle_data(self, data):
        self.parts.append(data)


class _Metadata(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.values = {}

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "meta":
            name = attrs.get("property") or attrs.get("name")
            if name and attrs.get("content"):
                self.values[name.lower()] = attrs["content"]


def plain_text(value):
    parser = _Text()
    parser.feed(str(value or ""))
    return re.sub(r"\s+", " ", unescape(" ".join(parser.parts))).strip()


def canonical_url(value):
    parts = urlsplit(str(value or "").strip())
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return ""
    query = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True)
             if not k.lower().startswith("utm_") and k.lower() not in ("fbclid", "gclid", "at_medium", "at_campaign")]
    return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), parts.path.rstrip("/"), urlencode(query), ""))


def publisher_url(url, hosts):
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https"):
        return False
    host = (parts.hostname or "").lower()
    return any(host == allowed or host.endswith("." + allowed) for allowed in hosts)


def date_to_beijing(value):
    text = str(value or "").strip()
    try:
        date = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        date = parsedate_to_datetime(text)
    if date.tzinfo is None:
        raise ValueError("publication date has no timezone")
    return date.astimezone(BEIJING).strftime("%Y-%m-%d %H:%M")


def _text(element, name):
    return element.findtext(name, default="").strip()


def parse_feed(content, source, hosts, index_publication=None, index_hosts=None):
    publications = (index_publication,) if isinstance(index_publication, str) else index_publication or ()
    publication_names = {name.casefold() for name in publications}
    try:
        root = ET.fromstring(content)
    except ET.ParseError as exc:
        raise FeedError(f"{source} 返回的不是有效 RSS / 新闻 sitemap") from exc
    tag = root.tag.rsplit("}", 1)[-1]
    if tag == "rss":
        channel = root.find("channel")
        if channel is None:
            raise FeedError(f"{source} RSS 缺少 channel")
        items = channel.findall("item")
        candidates = []
        for item in items:
            if publication_names:
                attribution = item.find("source")
                publication = plain_text(attribution.text) if attribution is not None else ""
                if (attribution is None
                        or publication.casefold() not in publication_names
                        or not publisher_url(attribution.get("url", ""), index_hosts or ())):
                    continue
            images = (item.findall(f".//{{{MEDIA}}}thumbnail") + item.findall(f".//{{{MEDIA}}}content")
                      + item.findall(".//{http://www.rssboard.org/media-rss}content"))
            image = next((x.get("url") for x in images if x.get("url")), "")
            if not image:
                enclosure = item.find("enclosure")
                if enclosure is not None and enclosure.get("type", "").startswith("image/"):
                    image = enclosure.get("url", "")
            row = {
                "newsID": _text(item, "guid"), "title": _text(item, "title"),
                "body": _text(item, "description"), "url": _text(item, "link"),
                "date": _text(item, "pubDate"), "news_img": image,
            }
            if publication_names:
                suffix = " - " + publication
                if row["title"].casefold().endswith(suffix.casefold()):
                    row["title"] = row["title"][:-len(suffix)]
                # Google RSS descriptions repeat the linked headline and outlet;
                # they are not publisher summaries and must not become article text.
                row["body"] = ""
            candidates.append(row)
        if items and index_publication and not candidates:
            raise FeedError(f"{source} 新闻索引没有通过媒体署名校验的记录")
    elif tag == "urlset":
        items = root.findall("{*}url")
        candidates = [{
            "newsID": "", "title": _text(item, f"{{{NEWS}}}news/{{{NEWS}}}title"),
            "body": "", "url": _text(item, "{*}loc"),
            "date": _text(item, f"{{{NEWS}}}news/{{{NEWS}}}publication_date") or _text(item, "{*}lastmod"),
            "news_img": _text(item, f"{{{IMAGE}}}image/{{{IMAGE}}}loc"),
        } for item in items]
    else:
        raise FeedError(f"{source} 返回结构已改变（{tag}），未读取到新闻 feed")

    rows, invalid = [], 0
    for item in candidates:
        try:
            item["url"] = canonical_url(item["url"])
            item["title"] = plain_text(item["title"])
            item["body"] = plain_text(item["body"])
            if not item["title"] or not publisher_url(item["url"], hosts):
                raise ValueError("missing title or non-publisher URL")
            item["publish_time"] = date_to_beijing(item.pop("date"))
            item["newsID"] = item["newsID"] or hashlib.sha256(item["url"].encode()).hexdigest()[:24]
            rows.append(item)
        except (ValueError, TypeError, OverflowError):
            invalid += 1
    if candidates and not rows:
        raise FeedError(f"{source} 有 {len(candidates)} 条原始记录，但标题、来源链接或发布时间均无法解析")
    if invalid:
        warnings.warn(f"{source} 跳过 {invalid} 条字段不完整的记录", RuntimeWarning)
    return sorted(rows, key=lambda row: row["publish_time"], reverse=True)


def fetch_feed(url, source, hosts, *, use_news_proxy=True, **parse_options):
    try:
        response = get(url) if use_news_proxy else get(url, use_news_proxy=False)
        response.raise_for_status()
        return parse_feed(response.content, source, hosts, **parse_options)
    except FeedError:
        raise
    except Exception as exc:
        status = getattr(getattr(exc, "response", None), "status_code", None)
        detail = f"HTTP {status}" if status else type(exc).__name__
        # Do not include URLs with potentially configured authentication tokens.
        raise FeedError(f"{source} 新闻源请求失败：{detail}") from exc


def fetch_google_news(query, source, publisher_hosts, index_publication, *, locale=("en-US", "US", "US:en"), use_news_proxy=True):
    language, region, edition = locale
    params = urlencode({"q": query, "hl": language, "gl": region, "ceid": edition})
    return fetch_feed("https://news.google.com/rss/search?" + params, source, ("news.google.com",),
                      index_publication=index_publication, index_hosts=publisher_hosts, use_news_proxy=use_news_proxy)


def public_index_fallback(primary_url, source, publisher_hosts, index_publication):
    """Try the publisher, then its explicitly attributed public Google index.

    This retrieves only indexed headlines, never authentication-protected bodies.
    """
    try:
        return fetch_feed(primary_url, source, publisher_hosts)
    except FeedError as exc:
        print(f"{source} 官方源当前不可用（{exc}）；使用 Google News 公开索引，仅获取标题与日期。")
    return fetch_google_news("when:2d site:" + publisher_hosts[0], source, publisher_hosts, index_publication)


def public_page_summary(item):
    """Read only the publicly served description/image, not article bodies."""
    try:
        response = get(item["url"], stream=True)
        parser = _Metadata()
        # CNN live pages can be several MB. Their public metadata is in <head>;
        # close the response as soon as it has arrived rather than fetch the body.
        prefix = bytearray()
        try:
            for chunk in response.iter_content(chunk_size=16384):
                prefix.extend(chunk)
                if b"</head>" in prefix.lower() or len(prefix) >= 262144:
                    break
            parser.feed(prefix.decode(response.encoding or "utf-8", errors="replace"))
        finally:
            response.close()
        description = parser.values.get("og:description") or parser.values.get("description", "")
        return {"body": plain_text(description),
                "news_img": item["news_img"] or parser.values.get("og:image", "")}
    except Exception as exc:
        warnings.warn(f"公开摘要无法读取（{type(exc).__name__}），保留已验证的新闻标题和发布时间", RuntimeWarning)
        return {}


def collect_news(rows, media, translator, existing_ids=None, existing_titles=None,
                 existing_bodies=None, existing_urls=None, limit=40, allow_url=None, enrich=None):
    ids = {str(value) for value in (existing_ids or [])}
    urls = {canonical_url(value) for value in (existing_urls or [])}
    titles = {plain_text(value).casefold() for value in (existing_titles or [])}
    output = []
    for item in rows:
        news_id, url, title = str(item["newsID"]), item["url"], item["title"]
        title_key = title.casefold()
        if news_id in ids or url in urls or title_key in titles or (allow_url and not allow_url(url)):
            continue
        if enrich:
            item = {**item, **enrich(item)}
        translated = translator(title, item["body"])
        if not isinstance(translated, str) or "|" not in translated:
            raise FeedError(f"{media} 翻译返回格式无效")
        translated_title, translated_body = translated.split("|", 1)
        if not translated_title.strip() or (item["body"] and not translated_body.strip()):
            raise FeedError(f"{media} 翻译内容为空")
        output.append({
            "newsID": news_id, "title": title, "translated_title": translated_title.strip(),
            "media": media, "publish_time": item["publish_time"], "body": item["body"],
            "translated_body": translated_body.strip(), "news_img": item["news_img"], "url": url,
        })
        ids.add(news_id)
        urls.add(url)
        titles.add(title_key)
        if len(output) >= limit:
            break
    print(f"{media}：读取 {len(rows)} 条，新增 {len(output)} 条")
    return output
