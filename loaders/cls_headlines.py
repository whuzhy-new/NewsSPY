"""从财联社首页公开服务端数据读取头条，避免依赖过期签名。"""

from utils.http_utils import get
from utils.finance_feeds import finish, next_page_props, require_items


URL = "https://www.cls.cn/"


def cls_headlines(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    response = get(URL)
    assemble = next_page_props(response.content.decode("utf-8"), "财联社头条").get("assembleData", {})
    items = require_items(assemble.get("top_article", []) + assemble.get("depth_list", []), "财联社头条")
    records = []
    for item in items:
        if not isinstance(item, dict) or item.get("is_ad"):
            continue
        article_id = item.get("id")
        records.append({"newsID": article_id, "title": item.get("title"),
                        "body": item.get("brief"), "publish_time": item.get("ctime"),
                        "news_img": item.get("img") or item.get("image"),
                        "url": f"https://www.cls.cn/detail/{article_id}"})
    return finish(records, "财联社", existing_ids, existing_titles, existing_bodies, existing_urls)
