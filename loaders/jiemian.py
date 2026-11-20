"""界面公开快报列表；旧 getLastest 接口已返回空结果。"""

from utils.http_utils import get
from utils.finance_feeds import JiemianFlashParser, finish, require_items


URL = "https://www.jiemian.com/lists/1323kb.html"


def jiemian(existing_ids=None, existing_titles=None, existing_bodies=None, existing_urls=None):
    parser = JiemianFlashParser()
    parser.feed(get(URL).content.decode("utf-8"))
    records = require_items(parser.records, "界面新闻快报")
    return finish(records, "界面新闻", existing_ids, existing_titles, existing_bodies, existing_urls)
