"""财经公开信息源的结构校验、HTML 提取与统一字段处理。"""

from datetime import datetime
from html import unescape
from html.parser import HTMLParser
import json
import re
from urllib.parse import urlparse

from utils.text_utils import is_text_dissimilar
from utils.time_utils import timestamp_to_beijing


def plain_text(value):
    if value is None:
        return ""
    return re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", " ", str(value)))).strip()


def require_items(value, source):
    if not isinstance(value, list) or not value:
        raise RuntimeError(f"{source}未返回新闻列表，接口或页面结构可能已变化")
    return value


def next_page_props(html, source):
    match = re.search(r'<script\b[^>]*\bid=[\'"]__NEXT_DATA__[\'"][^>]*>(.*?)</script>', html, re.S)
    if not match:
        raise RuntimeError(f"{source}页面缺少公开新闻数据")
    try:
        return json.loads(match.group(1))["props"]["pageProps"]
    except (ValueError, KeyError, TypeError) as error:
        raise RuntimeError(f"{source}页面数据结构已变化") from error


def finish(records, media, existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    """空上游/全无效条目明确失败；全为已存在新闻则正常返回空列表。"""
    known_ids = {str(value) for value in (existing_ids or [])}
    known_urls = set(existing_urls or [])
    known_titles = [plain_text(value) for value in (existing_titles or [])]
    known_bodies = [plain_text(value) for value in (existing_bodies or [])]
    batch_titles = set()
    result, valid_count = [], 0
    for raw in records:
        article_id = str(raw.get("newsID") or "").strip()
        title, body = plain_text(raw.get("title")), plain_text(raw.get("body"))
        url = str(raw.get("url") or "").strip()
        published = timestamp_to_beijing(raw.get("publish_time"))
        if not article_id or not title or urlparse(url).scheme not in {"http", "https"}:
            continue
        try:
            datetime.strptime(str(published), "%Y-%m-%d %H:%M")
        except (TypeError, ValueError):
            continue
        valid_count += 1
        if (article_id in known_ids or url in known_urls or title in batch_titles
                or not is_text_dissimilar(title, known_titles)
                or (body and not is_text_dissimilar(body, known_bodies))):
            continue
        image = raw.get("news_img") or ""
        if isinstance(image, dict):
            image = image.get("uri") or image.get("url") or image.get("thumb") or ""
        if not isinstance(image, str):
            image = ""
        # 财联社有时把多张图片以逗号拼在 img 字段中。
        image = image.split(",", 1)[0]
        if image.startswith("//"):
            image = "https:" + image
        if urlparse(image).scheme not in {"http", "https"}:
            image = ""
        result.append({"newsID": article_id, "title": title, "translated_title": title,
                       "media": media, "publish_time": published, "body": body,
                       "translated_body": body, "news_img": image, "url": url})
        known_ids.add(article_id)
        known_urls.add(url)
        batch_titles.add(title)
    if not valid_count:
        raise RuntimeError(f"{media}未返回有效新闻，接口或页面结构可能已变化")
    print(f"{media}：读取 {valid_count} 条，新增 {len(result)} 条")
    return result


class JiemianFlashParser(HTMLParser):
    """只提取官网快报卡片中的 ID、Unix 发布时间、标题与公开摘要。"""

    def __init__(self):
        super().__init__()
        self.records = []
        self.div_depth = 0
        self.item_depth = None
        self.summary_depth = None
        self.in_title = False
        self.current = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = attrs.get("class", "").split()
        if tag == "div":
            self.div_depth += 1
            if "columns-right-center__newsflash-item" in classes:
                self.item_depth = self.div_depth
                self.current = {"newsID": attrs.get("data-id"), "publish_time": attrs.get("data-time"),
                                "title": "", "body": "", "news_img": "", "url": ""}
            elif self.current and "columns-right-center__newsflash-content__summary" in classes:
                self.summary_depth = self.div_depth
        if self.current and tag == "a" and "/article/" in attrs.get("href", "") and not self.summary_depth:
            self.in_title = True
            self.current["url"] = attrs["href"]
        if self.current and tag == "br" and self.summary_depth:
            self.current["body"] += " "

    def handle_data(self, data):
        if self.current and self.in_title:
            self.current["title"] += data
        elif self.current and self.summary_depth:
            self.current["body"] += data

    def handle_endtag(self, tag):
        if tag == "a":
            self.in_title = False
        if tag == "div":
            if self.summary_depth == self.div_depth:
                self.summary_depth = None
            if self.item_depth == self.div_depth and self.current is not None:
                self.records.append(self.current)
                self.current = None
                self.item_depth = None
            self.div_depth -= 1
