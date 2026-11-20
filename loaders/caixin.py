"""财新公开滚动新闻；仅采集公开标题与摘要。"""

from utils.http_utils import get
from utils.finance_feeds import finish, require_items


URL = "https://gateway.caixin.com/api/dataplatform/scroll/index"


def caixin(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    payload = get(URL, params={"page": 1, "size": 20, "date": "", "channel": 0},
                  headers={"Referer": "https://www.caixin.com/"}).json()
    if payload.get("code") != 0:
        raise RuntimeError("财新滚动新闻接口返回失败")
    items = require_items(payload.get("data", {}).get("articleList"), "财新")
    records = [{"newsID": item.get("contentId"), "title": item.get("title"),
                "body": item.get("summary"), "publish_time": item.get("time"),
                "news_img": item.get("picture"), "url": item.get("url")}
               for item in items if isinstance(item, dict)]
    return finish(records, "财新", existing_ids, existing_titles, existing_bodies, existing_urls)
