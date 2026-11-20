"""A rejected news row must never reserve IDs, URLs or titles."""
import unittest

from utils.text_utils import filter_news_duplicates


def row(news_id, url, title):
    return {"newsID": news_id, "url": url, "title": title, "publish_time": "2026-11-08 00:00"}


def deduplicate(rows, fields=None):
    # Test exact-field deduplication independently of fuzzy title matching.
    return filter_news_duplicates(rows, fields or ["newsID", "url", "title"], similarity_threshold=1.0)


class DeduplicationTests(unittest.TestCase):
    def test_rejected_url_duplicate_does_not_reserve_new_id(self):
        first = row("1", "https://example.com/a", "Alpha economics report")
        rejected = row("2", first["url"], "Beta diplomatic meeting")
        later = row("2", "https://example.com/c", "Charlie earthquake warning")
        self.assertEqual(deduplicate([first, rejected, later]), [first, later])

    def test_rejected_title_duplicate_does_not_reserve_id_or_url(self):
        first = row("1", "https://example.com/a", "Alpha economics report")
        rejected = row("2", "https://example.com/b", first["title"])
        later_id = row("2", "https://example.com/c", "Charlie earthquake warning")
        later_url = row("4", rejected["url"], "Delta election results")
        self.assertEqual(deduplicate([first, rejected, later_id, later_url]), [first, later_id, later_url])

    def test_rejected_id_duplicate_does_not_reserve_url_or_title(self):
        first = row("1", "https://example.com/a", "Alpha economics report")
        rejected = row("1", "https://example.com/b", "Beta diplomatic meeting")
        later_url = row("3", rejected["url"], "Charlie earthquake warning")
        later_title = row("4", "https://example.com/d", rejected["title"])
        self.assertEqual(deduplicate([first, rejected, later_url, later_title]), [first, later_url, later_title])

    def test_retained_rows_still_reserve_each_duplicate_field(self):
        first = row("1", "https://example.com/a", "Alpha economics report")
        for duplicate in (
            row(first["newsID"], "https://example.com/b", "Beta diplomatic meeting"),
            row("2", first["url"], "Charlie earthquake warning"),
            row("3", "https://example.com/d", first["title"]),
        ):
            with self.subTest(duplicate=duplicate):
                self.assertEqual(deduplicate([first, duplicate]), [first])

    def test_field_order_does_not_poison_rejected_record_values(self):
        first = row("1", "https://example.com/a", "Alpha economics report")
        rejected = row("2", "https://example.com/b", first["title"])
        later = row(rejected["newsID"], rejected["url"], "Charlie earthquake warning")
        for fields in (["newsID", "url", "title"], ["url", "title", "newsID"], ["title", "newsID", "url"]):
            with self.subTest(fields=fields):
                self.assertEqual(deduplicate([first, rejected, later], fields), [first, later])

    def test_all_unique_rows_keep_order(self):
        rows = [row(str(index), f"https://example.com/{index}", f"Unique headline {index}") for index in range(4)]
        self.assertEqual(deduplicate(rows), rows)


if __name__ == "__main__":
    unittest.main()
