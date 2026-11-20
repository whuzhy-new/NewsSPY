"""华尔街见闻公开资讯流，不抓取付费正文。"""

from utils.http_utils import get
from utils.finance_feeds import finish, require_items


URL = "https://api-one-wscn.awtmt.com/apiv1/content/information-flow"


def fetch_articles(channel):
    payload = get(URL, params={"channel": channel, "accept": "article", "cursor": "",
                              "limit": 20, "action": "upglide"},
                  headers={"Referer": "https://wallstreetcn.com/", "x-client-type": "pc"}).json()
    if payload.get("code") != 20000:
        raise RuntimeError("华尔街见闻资讯流接口返回失败")
    items = require_items(payload.get("data", {}).get("items"), "华尔街见闻")
    records = []
    for item in items:
        if not isinstance(item, dict) or item.get("resource_type") != "article":
            continue
        article = item.get("resource") or {}
        records.append({"newsID": article.get("id"), "title": article.get("title"),
                        "body": article.get("content_short"), "publish_time": article.get("display_time"),
                        "news_img": article.get("image"), "url": article.get("uri")})
    return records


def wallstreetcn_global(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    records = fetch_articles("global")
    return finish(records, "华尔街见闻", existing_ids, existing_titles, existing_bodies, existing_urls)
