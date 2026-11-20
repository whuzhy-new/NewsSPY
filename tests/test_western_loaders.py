"""Offline source-contract tests. Live smoke tests never write the CSV store."""
import importlib
import unittest
from unittest.mock import Mock, patch

import requests

from utils.western_feeds import (
    FeedError, canonical_url, collect_news, date_to_beijing, fetch_feed,
    parse_feed, public_index_fallback, public_page_summary,
)


def rss(items=""):
    return f'<rss version="2.0"><channel><title>World</title>{items}</channel></rss>'.encode()


def item(title="A headline", url="https://www.bbc.com/news/a", date="Sat, 07 Nov 2026 15:56:28 GMT", source=""):
    return f'<item><guid>one</guid><title>{title}</title><link>{url}</link><description><![CDATA[<p>A real summary.</p>]]></description><pubDate>{date}</pubDate>{source}</item>'


def identity(title, body):
    return title + "|" + body


class WesternFeedTests(unittest.TestCase):
    def test_rss_beijing_time_and_plain_summary(self):
        rows = parse_feed(rss(item()), "BBC", ("bbc.com",))
        self.assertEqual(rows[0]["publish_time"], "2026-11-07 23:56")
        self.assertEqual(rows[0]["body"], "A real summary.")

    def test_negative_offset_is_respected(self):
        self.assertEqual(date_to_beijing("2026-11-07T10:00:00-05:00"), "2026-11-07 23:00")

    def test_timezone_is_required(self):
        with self.assertRaises(ValueError):
            date_to_beijing("2026-11-07T10:00:00")

    def test_valid_empty_is_not_failure(self):
        self.assertEqual(parse_feed(rss(), "BBC", ("bbc.com",)), [])

    def test_challenge_page_is_failure(self):
        with self.assertRaises(FeedError):
            parse_feed(b"<html>Please enable JavaScript</html>", "BBC", ("bbc.com",))

    def test_missing_dates_are_not_crawl_time(self):
        with self.assertRaises(FeedError):
            parse_feed(rss(item(date="")), "BBC", ("bbc.com",))

    def test_wrong_publisher_is_rejected(self):
        with self.assertRaises(FeedError):
            parse_feed(rss(item(url="https://bbc.com.evil.invalid/a")), "BBC", ("bbc.com",))

    def test_news_sitemap_uses_publication_not_last_modified(self):
        xml = b'''<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
          xmlns:n="http://www.google.com/schemas/sitemap-news/0.9">
          <url><loc>https://www.cnn.com/2026/11/07/world/a</loc>
          <lastmod>2026-11-08T01:00:00Z</lastmod><n:news><n:title>A headline</n:title>
          <n:publication_date>2026-11-07T10:00:00Z</n:publication_date></n:news></url></urlset>'''
        rows = parse_feed(xml, "CNN", ("cnn.com",))
        self.assertEqual(rows[0]["publish_time"], "2026-11-07 18:00")
        self.assertEqual(rows[0]["body"], "")

    def test_dedup_within_response_and_no_input_mutation(self):
        rows = parse_feed(rss(item() + item()), "BBC", ("bbc.com",))
        ids, titles, bodies, urls = [], [], [], []
        result = collect_news(rows, "BBC", identity, ids, titles, bodies, urls)
        self.assertEqual(len(result), 1)
        self.assertEqual((ids, titles, bodies, urls), ([], [], [], []))

    def test_existing_id_url_and_title_each_exclude(self):
        rows = parse_feed(rss(item()), "BBC", ("bbc.com",))
        for existing in ({"existing_ids": ["one"]}, {"existing_urls": [rows[0]["url"]]}, {"existing_titles": [" a HEADLINE "]}):
            with self.subTest(existing=existing):
                self.assertEqual(collect_news(rows, "BBC", identity, **existing), [])

    def test_empty_summaries_do_not_dedup_unrelated_titles(self):
        rows = parse_feed(rss(item()), "BBC", ("bbc.com",))
        rows[0]["body"] = ""
        result = collect_news(rows, "BBC", identity, existing_bodies=[""])
        self.assertEqual(len(result), 1)

    def test_translation_separator_in_summary_is_preserved(self):
        rows = parse_feed(rss(item()), "BBC", ("bbc.com",))
        result = collect_news(rows, "BBC", lambda title, body: "译文|摘要|后半句")
        self.assertEqual(result[0]["translated_body"], "摘要|后半句")

    def test_translation_failure_is_visible(self):
        rows = parse_feed(rss(item()), "BBC", ("bbc.com",))
        with self.assertRaises(FeedError):
            collect_news(rows, "BBC", lambda title, body: None)

    def test_google_index_validates_name_and_source_domain(self):
        good = item("A headline - Reuters", "https://news.google.com/rss/articles/abc", source='<source url="https://www.reuters.com">Reuters</source>')
        bad = item("Fake headline - Reuters", "https://news.google.com/rss/articles/xyz", source='<source url="https://example.com">Reuters</source>')
        rows = parse_feed(rss(good + bad), "Reuters", ("news.google.com",), index_publication="Reuters", index_hosts=("reuters.com",))
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["title"], "A headline")
        self.assertEqual(rows[0]["body"], "")
        self.assertEqual(rows[0]["url"], "https://news.google.com/rss/articles/abc")

    def test_google_query_is_not_enough_to_trust_source(self):
        bad = item(url="https://news.google.com/rss/articles/a", source='<source url="https://www.bbc.com">BBC</source>')
        with self.assertRaises(FeedError):
            parse_feed(rss(bad), "Reuters", ("news.google.com",), index_publication="Reuters", index_hosts=("reuters.com",))

    def test_http_failure_is_not_empty_news(self):
        response = Mock(status_code=403)
        error = requests.HTTPError(response=response)
        with patch("utils.western_feeds.get", side_effect=error):
            with self.assertRaisesRegex(FeedError, "HTTP 403"):
                fetch_feed("https://apnews.com/feed", "AP", ("apnews.com",))

    def test_index_failure_is_not_hidden(self):
        with patch("utils.western_feeds.fetch_feed", side_effect=[FeedError("HTTP 403"), FeedError("index timeout")]):
            with self.assertRaisesRegex(FeedError, "index timeout"):
                public_index_fallback("https://apnews.com/feed", "AP", ("apnews.com",), "AP News")

    def test_canonical_urls_drop_tracking_but_keep_meaningful_query(self):
        self.assertEqual(canonical_url("https://www.bbc.com/news/a/?utm_source=rss&amp=1#section"), "https://www.bbc.com/news/a?amp=1")

    def test_public_metadata_closes_without_downloading_article(self):
        response = Mock(encoding="utf-8")
        response.iter_content.return_value = iter([b'<head><meta property="og:description" content="Public summary"></head>', b"unused article body"])
        with patch("utils.western_feeds.get", return_value=response):
            result = public_page_summary({"url": "https://cnn.com/a", "news_img": ""})
        self.assertEqual(result["body"], "Public summary")
        response.close.assert_called_once()

    def test_imports_never_run_crawlers(self):
        sources = [("bbc", "bbc"), ("bloomberg", "bloomberg"), ("Reuters", "Reuters"),
                   ("scmp", "scmp"), ("wp", "wp"), ("ap", "ap"), ("CNN", "CNN")]
        with patch("utils.http_utils.get", side_effect=AssertionError("network on import")):
            for module_name, function_name in sources:
                module = importlib.import_module("loaders." + module_name)
                self.assertTrue(callable(getattr(module, function_name)))


if __name__ == "__main__":
    unittest.main()
