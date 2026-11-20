"""同花顺公开实时新闻接口，不依赖浏览器 Cookie 或 hexin-v。"""

from utils.http_utils import get
from utils.finance_feeds import finish, require_items


URL = "https://news.10jqka.com.cn/tapp/news/push/stock/"


def tonghuashun(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    payload = get(URL, params={"page": 1, "tag": "", "track": "website", "pagesize": 20},
                  headers={"Referer": "https://news.10jqka.com.cn/realtimenews.html"}).json()
    if str(payload.get("code")) != "200":
        raise RuntimeError("同花顺实时新闻接口返回失败")
    items = require_items(payload.get("data", {}).get("list"), "同花顺")
    records = [{"newsID": item.get("seq"), "title": item.get("title"),
                "body": item.get("digest"), "publish_time": item.get("ctime"),
                "news_img": item.get("picUrl"), "url": item.get("url")}
               for item in items if isinstance(item, dict)]
    return finish(records, "同花顺", existing_ids, existing_titles, existing_bodies, existing_urls)
