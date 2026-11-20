"""财经来源公开接口契约测试；不联网、不写新闻库。"""

import importlib
import json
import unittest
from unittest.mock import patch

import requests

from utils.finance_feeds import finish


STAMP = 1794066242
EXPECTED_TIME = "2026-11-07 23:44"
ARTICLE_URL = "https://example.com/article/123"
SOURCES = ("caixin", "cls_headlines", "cls_telegraph", "jiemian", "tonghuashun", "wallstreetcn_global")
FIELDS = {"newsID", "title", "translated_title", "media", "publish_time", "body",
          "translated_body", "news_img", "url"}


class Response:
    def __init__(self, payload=None, html=""):
        self.payload = payload
        self.content = html.encode("utf-8")

    def json(self):
        return self.payload


def fixture(name, empty=False):
    if name == "caixin":
        items = [{"contentId": 123, "title": "公开新闻标题", "summary": None,
                  "time": STAMP * 1000, "url": ARTICLE_URL, "picture": None}]
        return Response({"code": 0, "data": {"articleList": [] if empty else items}})
    if name == "cls_headlines":
        item = {"id": 123, "title": "公开新闻标题", "brief": None, "ctime": STAMP,
                "img": "https://example.com/first.jpg,https://example.com/second.jpg"}
        # 同一条会同时出现于 top_article、depth_list，应只返回一次。
        data = {"props": {"pageProps": {"assembleData": {
            "top_article": [] if empty else [item], "depth_list": [] if empty else [item]}}}}
        return Response(html='<script type="application/json" id="__NEXT_DATA__">'
                        + json.dumps(data) + "</script>")
    if name == "cls_telegraph":
        items = [{"id": 123, "title": "", "brief": "【公开新闻标题】财联社11月7日电，公开摘要。",
                  "ctime": STAMP, "images": [{"uri": "https://example.com/image.jpg"}]}]
        return Response({"errno": 0, "data": {"roll_data": [] if empty else items}})
    if name == "jiemian":
        html = f'''<div><div class="columns-right-center__newsflash-item" data-id="123" data-time="{STAMP}">
          <div class="columns-right-center__newsflash-content"><h4>
          <a href="{ARTICLE_URL}">公开<span>新闻</span>标题</a></h4>
          <div class="columns-right-center__newsflash-content__summary">公开<b>摘要</b>。<br>后文。</div>
          </div></div></div>'''
        # 官网 article 链接是识别边界的一部分。
        html = html.replace(ARTICLE_URL, "https://www.jiemian.com/article/123.html")
        return Response(html="<html>空页面</html>" if empty else html)
    if name == "tonghuashun":
        items = [{"seq": 123, "title": "公开新闻标题", "digest": None, "ctime": str(STAMP),
                  "url": ARTICLE_URL, "picUrl": None}]
        return Response({"code": "200", "data": {"list": [] if empty else items}})
    if name == "wallstreetcn_global":
        items = [{"resource_type": "article", "resource": {"id": 123, "title": "公开新闻标题",
                  "content_short": None, "display_time": STAMP, "uri": ARTICLE_URL, "image": None}}]
        return Response({"code": 20000, "data": {"items": [] if empty else items}})
    raise AssertionError(name)


class FinanceLoaderTests(unittest.TestCase):
    def load(self, name, response, **kwargs):
        module = importlib.import_module("loaders." + name)
        with patch.object(module, "get", return_value=response) as request:
            result = getattr(module, name)(**kwargs)
        self.assertEqual(request.call_count, 1)
        # 禁止重新引入陈旧 Cookie、签名及跳过 TLS 校验。
        params = request.call_args.kwargs
        self.assertNotIn("cookies", params)
        self.assertNotEqual(params.get("verify"), False)
        self.assertNotIn("sign", params.get("params", {}))
        return result

    def test_each_source_normalizes_fields_and_beijing_time(self):
        for name in SOURCES:
            with self.subTest(source=name):
                rows = self.load(name, fixture(name))
                self.assertEqual(len(rows), 1)
                self.assertEqual(set(rows[0]), FIELDS)
                self.assertTrue(all(isinstance(value, str) for value in rows[0].values()))
                self.assertEqual(rows[0]["newsID"], "123")
                self.assertEqual(rows[0]["title"], "公开新闻标题")
                self.assertEqual(rows[0]["publish_time"], EXPECTED_TIME)

    def test_each_source_deduplicates_numeric_existing_ids_without_mutating_inputs(self):
        for name in SOURCES:
            with self.subTest(source=name):
                existing = [123]
                self.assertEqual(self.load(name, fixture(name), existing_ids=existing), [])
                self.assertEqual(existing, [123])

    def test_each_source_rejects_empty_upstream_instead_of_silent_success(self):
        for name in SOURCES:
            with self.subTest(source=name), self.assertRaises(RuntimeError):
                self.load(name, fixture(name, empty=True))

    def test_each_source_propagates_network_failures(self):
        for name in SOURCES:
            module = importlib.import_module("loaders." + name)
            with self.subTest(source=name), patch.object(module, "get", side_effect=requests.Timeout("timeout")):
                with self.assertRaises(requests.Timeout):
                    getattr(module, name)()

    def test_api_error_codes_do_not_masquerade_as_news(self):
        for name in ("caixin", "cls_telegraph", "tonghuashun", "wallstreetcn_global"):
            with self.subTest(source=name), self.assertRaises(RuntimeError):
                self.load(name, Response({"errno": 10012, "code": 403, "data": {}}))

    def test_telegraph_title_and_body_do_not_repeat(self):
        row = self.load("cls_telegraph", fixture("cls_telegraph"))[0]
        self.assertEqual(row["body"], "公开摘要。")
        self.assertEqual(row["news_img"], "https://example.com/image.jpg")

    def test_jiemian_nested_title_and_summary_are_kept(self):
        row = self.load("jiemian", fixture("jiemian"))[0]
        self.assertEqual(row["body"], "公开摘要。 后文。")

    def test_headline_images_and_duplicate_blocks(self):
        row = self.load("cls_headlines", fixture("cls_headlines"))[0]
        self.assertEqual(row["news_img"], "https://example.com/first.jpg")

    def test_invalid_rows_are_rejected_and_exact_batch_duplicates_removed(self):
        good = {"newsID": "123", "title": "公开新闻标题", "body": "", "url": ARTICLE_URL,
                "publish_time": STAMP}
        self.assertEqual(len(finish([good, good.copy()], "测试媒体")), 1)
        for broken in ({**good, "publish_time": None}, {**good, "title": ""},
                       {**good, "url": "javascript:alert(1)"}):
            with self.subTest(row=broken), self.assertRaises(RuntimeError):
                finish([broken], "测试媒体")

    def test_page_structure_changes_raise(self):
        with self.assertRaises(RuntimeError):
            self.load("cls_headlines", Response(html="<html>结构变化</html>"))


if __name__ == "__main__":
    unittest.main()
