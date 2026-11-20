"""财联社电报官网现用的公开缓存接口。"""

import re

from utils.http_utils import get
from utils.finance_feeds import finish, plain_text, require_items


URL = "https://www.cls.cn/api/cache"


def cls_telegraph(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    payload = get(URL, params={"name": "telegraph", "rn": 20},
                  headers={"Referer": "https://www.cls.cn/telegraph"}).json()
    if payload.get("errno") != 0:
        raise RuntimeError("财联社电报接口返回失败")
    items = require_items(payload.get("data", {}).get("roll_data"), "财联社电报")
    records = []
    for item in items:
        if not isinstance(item, dict) or item.get("is_ad"):
            continue
        title = plain_text(item.get("title"))
        body = plain_text(item.get("brief") or item.get("content"))
        bracket_title = re.match(r"【([^】]+)】", body)
        title = title or (bracket_title.group(1) if bracket_title else body[:80])
        if bracket_title and bracket_title.group(1) == title:
            body = body[bracket_title.end():]
        body = re.sub(r"^财联社\d+月\d+日电[，,]?", "", body).strip()
        article_id = item.get("id")
        images = item.get("images") or []
        image = item.get("share_img") or (images[0] if images else "")
        records.append({"newsID": article_id, "title": title,
                        "body": "" if body == title else body, "publish_time": item.get("ctime"),
                        "news_img": image, "url": f"https://www.cls.cn/detail/{article_id}"})
    return finish(records, "财联社", existing_ids, existing_titles, existing_bodies, existing_urls)
