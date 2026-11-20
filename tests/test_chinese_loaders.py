import importlib
import json
import sys
import types
import unittest
from unittest.mock import Mock, patch

from requests import HTTPError

from utils import chinese_feeds as feeds
from loaders.ai_tech import _find_archive_posts, ai_tech
from loaders import yahoo_tw


class ChineseLoaderTests(unittest.TestCase):
    def record(self, **changes):
        return {
            'newsID': '123', 'title': '国际新闻测试标题', 'body': '摘要内容。',
            'media': '测试媒体', 'url': 'https://example.com/news/123?utm_source=test',
            'publish_time': '2026-11-07T17:00:00+09:00', **changes,
        }

    def test_explicit_timezone_is_preserved(self):
        self.assertEqual(feeds.beijing_time('2026-11-07T17:00:00+09:00'), '2026-11-07 16:00')
        self.assertEqual(feeds.beijing_time('Fri, 06 Nov 2026 18:00:00 EST'), '2026-11-07 07:00')
        self.assertEqual(feeds.beijing_time('2026/11/07 18:11'), '2026-11-07 18:11')

    def test_missing_date_is_not_invented(self):
        for value in ('', None, '2026-11-07'):
            with self.subTest(value=value), self.assertRaises(ValueError):
                feeds.beijing_time(value)
        with self.assertRaises(ValueError):
            feeds.normalize_items([self.record(publish_time='')])
        self.assertEqual(feeds.canonical_url('', 'https://example.com'), '')

    def test_ids_and_tracking_urls_are_deduplicated(self):
        records = [self.record(), self.record(newsID='456')]
        self.assertEqual(len(feeds.normalize_items(records)), 1)
        self.assertEqual(feeds.normalize_items(records, existing_ids=[123]), [])
        self.assertEqual(feeds.normalize_items(records, existing_urls=['https://example.com/news/123']), [])

    def test_translate_only_after_deduplication_and_preserve_body_pipe(self):
        translator = Mock(return_value='中文标题|摘要|附加信息')
        stub = types.SimpleNamespace(tencent_translate=translator)
        with patch.dict(sys.modules, {'utils.translate_utils': stub}):
            self.assertEqual(feeds.normalize_items([self.record()], existing_ids=['123'], translate=True), [])
            translator.assert_not_called()
            result = feeds.normalize_items([self.record()], translate=True)
        self.assertEqual(result[0]['translated_body'], '摘要|附加信息')
        translator.assert_called_once()

    def test_udn_uses_article_id_instead_of_category_id(self):
        response = Mock()
        response.json.return_value = {'state': True, 'end': True, 'lists': [
            {'titleLink': '/news/story/6813/9864330?from=test', 'title': '第一篇报道', 'paragraph': '', 'time': {'date': '2026-11-07 23:07'}},
            {'titleLink': '/news/story/6813/9864331?from=test', 'title': '第二篇报道', 'paragraph': '', 'time': {'date': '2026-11-07 23:08'}},
        ]}
        with patch.object(feeds, 'get', return_value=response):
            records = feeds.fetch_udn()
        self.assertEqual([record['newsID'] for record in records], ['9864330', '9864331'])
        self.assertEqual(records[0]['url'], 'https://udn.com/news/story/6813/9864330')

    def test_udn_cross_strait_uses_its_index_after_endpoint_and_page_fail(self):
        blocked = HTTPError(response=Mock(status_code=403))
        result = {
            'newsID': 'google-id', 'title': '兩岸新聞', 'body': '',
            'url': 'https://news.google.com/rss/articles/google-id',
            'publish_time': '2026-11-14 10:00', 'news_img': '',
        }
        with patch.object(feeds, 'get', side_effect=blocked), \
                patch.object(feeds, 'fetch_google_news', return_value=[result]) as index:
            self.assertEqual(feeds.fetch_udn(cross_strait=True), [dict(result, media='UDN')])
        self.assertEqual({call.args[0] for call in index.call_args_list},
                         {f'when:2d site:udn.com/news/story/{section}/' for section in ('7331', '7332', '7333', '7335')})
        self.assertTrue(all(call.kwargs['use_news_proxy'] is False for call in index.call_args_list))

    def test_udn_keeps_articles_from_successful_api_page(self):
        response = Mock()
        response.json.return_value = {'state': True, 'lists': [
            {'titleLink': '/news/story/6813/9876543', 'title': '第一篇報導', 'time': {'date': '2026-11-14 09:00'}},
        ]}
        with patch.object(feeds, 'get', side_effect=[response, HTTPError()]) as request:
            self.assertEqual([row['newsID'] for row in feeds.fetch_udn()], ['9876543'])
        self.assertEqual(request.call_count, 2)

    def test_yahoo_channel_reads_publisher_metadata_without_the_news_proxy(self):
        story = {'type': 'article', 'id': 'story-1', 'title': '政治新聞',
                 'url': 'https://tw.news.yahoo.com/politics-test-123.html', 'pubtime': 1794636000000,
                 'summary': '報導摘要', 'images': {'small': {'url': 'https://media.zenfs.com/test.jpg'}}}
        data = {'ApacStreamStore': {'streams': {'politics': {'data': {'stream_items': [story, {'type': 'ad'}]}}}}}
        page = {'context': {'dispatcher': {'stores': data}}}
        response = Mock(content=f'<script>root.App.main = {json.dumps(page)};</script>')
        with patch.object(yahoo_tw, 'get', return_value=response) as get, patch.object(yahoo_tw, 'fetch_rss') as rss:
            articles = yahoo_tw.yahoo_tw()
        get.assert_called_once_with(yahoo_tw.POLITICS, use_news_proxy=False)
        rss.assert_not_called()
        self.assertEqual(len(articles), 1)
        self.assertEqual(articles[0]['body'], '報導摘要')
        self.assertEqual(articles[0]['publish_time'], '2026-11-14 14:00')
        self.assertEqual(articles[0]['news_img'], story['images']['small']['url'])

    def test_yahoo_uses_attributed_index_when_both_publisher_routes_fail(self):
        loop = HTTPError('Direct self loop detected', response=Mock(status_code=400))
        indexed = self.record(newsID='yahoo-indexed', body='', url='https://news.google.com/rss/articles/test')
        with patch.object(yahoo_tw, 'get', side_effect=loop), \
                patch.object(yahoo_tw, 'fetch_rss', side_effect=loop), \
                patch.object(yahoo_tw, 'fetch_google_news', return_value=[indexed]) as index:
            rows = yahoo_tw.yahoo_tw()
        self.assertEqual([(row['media'], row['body']) for row in rows], [('Yahoo奇摩', '')])
        self.assertIn('政治', index.call_args.args[0])
        self.assertEqual(index.call_args.args[2], ('tw.news.yahoo.com',))

    def test_cna_falls_back_to_official_rss(self):
        rss_items = [self.record()]
        with patch.object(feeds, 'post', side_effect=OSError('unavailable')), \
                patch.object(feeds, 'fetch_rss', return_value=rss_items) as fetch:
            self.assertEqual(feeds.fetch_cna(taiwan=True), rss_items)
        fetch.assert_called_once_with('https://feeds.feedburner.com/rsscna/politics', '中央社')

    def test_cna_latest_uses_aall_pagination_and_official_html_fallback(self):
        entry = {'Id': '202611140181', 'HeadLine': '中央社即時新聞', 'CreateTime': '2026/11/14 18:14',
                 'PageUrl': '/news/aipl/202611140181.aspx'}
        response = Mock()
        response.json.return_value = {'ResultData': {'Items': [entry]}}
        with patch.object(feeds, 'post', return_value=response) as post:
            items = feeds.normalize_items(feeds.fetch_cna(latest=True))
        self.assertEqual(len(items), 1)
        self.assertEqual([(call.kwargs['json']['category'], call.kwargs['json']['pageidx']) for call in post.call_args_list],
                         [('aall', 1), ('aall', 2), ('aall', 3)])
        page = Mock(content='''<ul id="jsMainList"><li><a href="/news/aipl/202611140181.aspx">
            <div class="listInfo"><h2>中央社即時新聞</h2>
            <time datetime="2026-11-14T18:14:00+08:00"></time></div></a></li></ul>''')
        with patch.object(feeds, 'post', side_effect=HTTPError()), patch.object(feeds, 'get', return_value=page):
            fallback = feeds.normalize_items(feeds.fetch_cna(latest=True))
        self.assertEqual(fallback, items)

    def test_rss_image_and_cna_id_are_parsed(self):
        xml = '''<rss xmlns:m="http://search.yahoo.com/mrss/"><channel><item>
            <title>新聞</title><link>https://www.cna.com.tw/news/aopl/202611070214.aspx</link>
            <guid>CNA/2026-11-07/202611070214</guid><pubDate>Sat, 07 Nov 2026 23:37:41 +0800</pubDate>
            <description>摘要</description><m:content type="image/jpeg" url="https://example.com/pic.jpg"/>
            </item></channel></rss>'''
        result = feeds.parse_rss(xml, '中央社')
        self.assertEqual(result[0]['newsID'], '202611070214')
        self.assertEqual(result[0]['news_img'], 'https://example.com/pic.jpg')
        with self.assertRaises(ValueError):
            feeds.parse_rss('<rss><channel/></rss>', '测试')

    def test_superhuman_current_archive_shape(self):
        posts = [{'id': 'post-1', 'web_title': 'A headline'}]
        payload = {'page': {'viewable_page_version': {'content': {'content': [
            {'content': [{'attrs': {'data': {'posts': posts}}}]}]}}}}
        self.assertEqual(_find_archive_posts(payload), posts)
        self.assertEqual(_find_archive_posts({'paginatedPosts': {'posts': posts}}), posts)
        with self.assertRaises(ValueError):
            _find_archive_posts({'page': {}})

    def test_ai_sources_all_failing_is_reported(self):
        with patch('loaders.ai_tech._fetch_jiqizhixin', side_effect=OSError('source unavailable')), \
                patch('loaders.ai_tech._fetch_mit_technology_review', side_effect=OSError('source unavailable')), \
                patch('loaders.ai_tech._fetch_superhuman', side_effect=OSError('source unavailable')):
            with self.assertRaisesRegex(RuntimeError, '所有来源均采集失败'):
                ai_tech()

    def test_loader_imports_have_no_network_side_effects(self):
        names = ('cna', 'cna_tw', 'hk01', 'udn', 'udn_tw', 'yahoo_tw', 'zaobao', 'FT', 'POLITICO', 'ai_tech')
        with patch('requests.sessions.Session.request', side_effect=AssertionError('import requested network')):
            for name in names:
                importlib.reload(importlib.import_module('loaders.' + name))


if __name__ == '__main__':
    unittest.main()
