"""Reuters section dispatch through the public Google News index."""
import unittest
from unittest.mock import patch

import main
from loaders import google_news
from utils.translate_utils import defer_translations
from utils.western_feeds import FeedError


SECTIONS = {
    'Reuters': 'world',
    'reuters_news': 'technology',
    'reuters_business_rss': 'business',
    'reuters_markets_rss': 'markets',
    'reuters_legal_rss': 'legal',
}


class ReutersLoaderTests(unittest.TestCase):
    def test_each_active_section_uses_its_attributed_google_index(self):
        self.assertTrue(set(SECTIONS).issubset(main.SOURCES))
        self.assertIn('Reuters', google_news.PUBLISHERS)
        for source, section in SECTIONS.items():
            with self.subTest(source=source), patch.object(google_news, 'fetch_google_news',
                    side_effect=FeedError('index timeout')) as fetch:
                with self.assertRaisesRegex(FeedError, 'index timeout'):
                    main.fetch_source(source)
                fetch.assert_called_once_with(
                    f'when:2d site:reuters.com/{section}/', 'Reuters', ('reuters.com',), 'Reuters',
                )

    def test_index_records_keep_the_publisher_and_can_be_deduplicated_by_link(self):
        url = 'https://news.google.com/rss/articles/reuters-fixture'
        row = {'newsID': 'fixture', 'url': url, 'title': 'Reuters headline',
               'publish_time': '2026-11-14 04:06', 'body': '', 'news_img': ''}
        with patch.object(google_news, 'fetch_google_news', return_value=[row, row]), defer_translations():
            records = main.fetch_source('reuters_business_rss')
            self.assertEqual(len(records), 1)
            self.assertEqual(records[0]['media'], 'Reuters')
            self.assertEqual(records[0]['url'], url)
            self.assertEqual(records[0]['body'], '')
            self.assertEqual(main.fetch_source('reuters_legal_rss', existing_urls=[url]), [])
