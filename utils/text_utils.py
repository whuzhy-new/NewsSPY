import re, csv
from collections import Counter
from datetime import datetime
import jieba
from Levenshtein import distance

def filter_by_keyword(data, fields, keyword):
    result = []
    for item in data:
        # 如果字段列表中任一字段包含关键词，就添加到结果中
        if any(keyword in str(item.get(field, '')) for field in fields):
            result.append(item)
    return result


# 相似度判断
def is_text_dissimilar(input_text, text_list, threshold=0.7):
    """
    判断输入文本是否与列表中任意元素不相似（相似度低于指定阈值）。

    参数说明：
    - input_text (str): 输入文本
    - text_list (list): 用于比较的文本列表
    - threshold (float): 相似度阈值（0-1之间），默认0.7

    返回值：
    - bool: 如果输入文本与列表中所有文本都“不相似”（相似度低于阈值）返回 True，否则返回 False
    """
    if not input_text.strip() or not text_list:
        return True

    for text in text_list:
        text = text.strip()
        if not text:
            continue
        dist = distance(input_text, text)
        similarity = 1 - dist / max(len(input_text), len(text))
        if similarity > threshold:
            return False
    return True


def filter_news_duplicates(news_list, fields, similarity_threshold=0.7):
    """
    过滤新闻列表，移除标题相似度超过阈值或指定字段值重复的项，保留发布时间最早或首次出现的项。

    参数说明：
    - news_list (list): 新闻字典列表，每个字典包含 'title', 'publish_time' 等字段
    - fields (list): 检查重复的字段名列表
    - similarity_threshold (float): 标题相似度阈值，默认为 0.7

    返回值：
    - list: 过滤后的新闻字典列表，若发生错误返回原始列表
    """
    print("\t开始过滤新闻重复项...")
    if not news_list:
        return []

    try:
        # 复制列表以避免修改原始数据
        filtered_list = news_list.copy()
        time_pattern = r'^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$'

        # 1. 处理标题相似度，保留发布时间最早的
        # 添加 datetime 字段
        for news in filtered_list:
            publish_time = news.get('publish_time', '')
            # 确保 publish_time 是字符串且非空
            if isinstance(publish_time, str) and re.match(time_pattern, publish_time):
                try:
                    news['publish_time_dt'] = datetime.strptime(publish_time, '%Y-%m-%d %H:%M')
                except ValueError:
                    continue

        # 按标题相似度过滤
        i = 0
        while i < len(filtered_list):
            j = i + 1
            while j < len(filtered_list):
                if 'publish_time_dt' not in filtered_list[i] or 'publish_time_dt' not in filtered_list[j]:
                    j += 1
                    continue

                title1 = filtered_list[i]['title']
                title2 = filtered_list[j]['title']
                # 确保 title 是字符串
                if not (isinstance(title1, str) and isinstance(title2, str)):
                    j += 1
                    continue

                dist = distance(title1, title2)
                title_similarity = 1 - dist / max(len(title1), len(title2))

                if title_similarity > similarity_threshold:
                    if filtered_list[i]['publish_time_dt'] < filtered_list[j]['publish_time_dt']:
                        filtered_list.pop(j)
                    else:
                        filtered_list.pop(i)
                        i -= 1
                        break
                else:
                    j += 1
            i += 1

        # 移除临时 datetime 字段
        for news in filtered_list:
            news.pop('publish_time_dt', None)

        # 2. 按指定字段去重，保留首次出现的项
        seen_values = {field: set() for field in fields}
        i = 0
        while i < len(filtered_list):
            current_dict = filtered_list[i]
            should_remove = False

            for field in fields:
                if field not in current_dict:
                    raise ValueError(f"字段 '{field}' 在词典中不存在: {current_dict}")
                value = current_dict[field]
                if value in seen_values[field]:
                    should_remove = True
                    break

            if should_remove:
                filtered_list.pop(i)
            else:
                # Only retained records may reserve identifiers. A row rejected
                # by a later field must not suppress unrelated rows afterwards.
                for field in fields:
                    seen_values[field].add(current_dict[field])
                i += 1

        return filtered_list

    except Exception as e:
        print(f"处理新闻列表时出错: {str(e)}")
        return news_list


# 清理文本
def clean_text(text):
    """简单清理文本"""
    if text:
        return text.strip().replace("\n", "").replace("\r", "")
    return text


def replace_text(text, replacement_file='./resources/replacement.csv'):
    """
    该函数用于使用正则表达式在文本中快速批量替换指定词语。

    参数说明：
    - text: 输入文本，字符串类型。
    - replacement_file: CSV 文件路径，文件中包含 'Traditional' 和 'Simplified' 两列。

    返回值：
    - 替换后的文本字符串。

    算法说明：
    - 从 CSV 文件中读取传统用词与简化用词构成的词典。
    - 将所有传统词按长度从长到短排序，构建正则表达式以优先匹配长词，避免替换冲突。
    - 使用正则表达式在文本中查找所有匹配词并替换为对应的简化词。
    """

    # 加载替换词典
    replacement_dict = {}
    with open(replacement_file, 'r', encoding='utf-8-sig') as csvfile:
        reader = csv.DictReader(csvfile)
        for row in reader:
            traditional = (row.get('Traditional') or '').strip()
            simplified = (row.get('Simplified') or '').strip()
            if traditional:
                replacement_dict[traditional] = simplified

    if not replacement_dict:
        return text

    # 构建正则表达式模式
    sorted_keys = sorted(replacement_dict.keys(), key=len, reverse=True)
    pattern = re.compile('|'.join(map(re.escape, sorted_keys)))

    # 替换文本
    return pattern.sub(lambda m: replacement_dict[m.group(0)], text)


def extract_title(item):
    """
    提取新闻条目的标题。

    优先顺序：
    - 如果存在 "title"，直接使用。
    - 如果 "title" 为空，从 "brief" 中提取：
        - 有【】时提取括号内内容。
        - 否则取第一个句子。
        - 若都没有，直接使用简化后的 brief。

    参数说明：
    - item: 字典，包含新闻数据。

    返回值：
    - 字符串类型，提取出的标题。
    """
    title = item.get("title", "").strip()
    if title:
        return title

    brief = process_body(item.get("brief", ""))
    if '【' in brief and '】' in brief:
        return brief.split('【', 1)[1].split('】', 1)[0].strip()
    if '。' in brief:
        return brief.split('。', 1)[0].strip()
    return brief


def process_body(body: str) -> str:
    """
    简化新闻正文内容。

    处理规则：
    - 如果包含】字符，取其后的内容。
    - 如果包含换行符，取首行内容。
    - 如果正文超过 100 字符，截断并添加省略号。

    参数说明：
    - body: 字符串类型，原始正文内容。

    返回值：
    - 字符串类型，处理后的正文内容。
    """
    body = body.strip()
    if '】' in body:
        body = body.split('】', 1)[-1].strip()
    if '\n' in body:
        body = body.split('\n', 1)[0].strip()
    if len(body) > 100:
        body = body[:100].strip() + "..."
    return body


def top_keywords(data, field1, field2, num_keywords=5):
    stopwords = get_stopwords('zh')
    text = ''
    for item in data:
        text += str(item.get(field1, '')) + str(item.get(field2, ''))
    words = jieba.lcut(text)
    words = [w for w in words if len(w) > 1 and w not in stopwords]
    counter = Counter(words)
    top_keywords = counter.most_common(num_keywords)
    return [word for word, freq in top_keywords]


def get_stopwords(lang='zh'):
    stopwords = set()
    if lang == 'zh':
        try:
            with open('./resources/scu_stopwords.txt', encoding='utf-8') as f:
                for line in f:
                    stopwords.add(line.strip())
        except:
            # 没有停用词表也不会崩
            stopwords = set(['的', '了', '和', '是', '在', '就', '都', '而', '及', '与'])
    return stopwords


from itertools import combinations
from collections import defaultdict

def generate_top_tabs_keywords(news_list,
                               top_n_keywords=20,
                               tab_number=10,
                               overlap_threshold=0.9,
                               size_ratio_threshold=0.5,
                               max_keywords_display=3):
    """
    从新闻列表中提取前 N 个关键词，并根据相似新闻合并为最终用于 Tab 的关键词组。

    参数：
        news_list (list[dict]): 新闻数据列表，每条含有 'translated_title'、'translated_body'、'newsID'。
        top_n_keywords (int): 原始提取关键词数量。
        tab_number (int): 最终展示的关键词组数量。
        overlap_threshold (float): 合并关键词的重复率阈值（如 0.9 表示 90%）。
        size_ratio_threshold (float): 合并关键词时的数量相似度要求（如 0.5 表示差距不超 2 倍）。
        max_keywords_display (int): 每组关键词最多显示数量，超出则显示“...”。

    返回：
        tabs_category (List[str]): 原始关键词组（用于过滤等内部用途）
        tabs_display (List[str]): 用于前端展示的 Tab 标签文本
    """
    # 1. 提取关键词及其新闻 ID 集合
    raw_keywords = top_keywords(news_list, 'translated_title', 'translated_body', top_n_keywords)
    keyword_to_ids = {}
    for kw in raw_keywords:
        filtered_news = filter_by_keyword(news_list, ['translated_title', 'translated_body'], kw)
        keyword_to_ids[kw] = set(n['newsID'] for n in filtered_news)

    # 2. 构建相似图（满足重复率和数量比例）
    adj = defaultdict(set)
    for kw1, kw2 in combinations(raw_keywords, 2):
        ids1, ids2 = keyword_to_ids[kw1], keyword_to_ids[kw2]
        len1, len2 = len(ids1), len(ids2)
        if not len1 or not len2:
            continue
        overlap = len(ids1 & ids2)
        size_ratio = min(len1, len2) / max(len1, len2)
        if (overlap / min(len1, len2) >= overlap_threshold) and (size_ratio >= size_ratio_threshold):
            adj[kw1].add(kw2)
            adj[kw2].add(kw1)

    # 3. 查找连通分量（聚类关键词）
    def dfs(node, visited, component):
        visited.add(node)
        component.append(node)
        for neighbor in adj[node]:
            if neighbor not in visited:
                dfs(neighbor, visited, component)

    visited = set()
    merged_groups = []
    for kw in raw_keywords:
        if kw not in visited:
            component = []
            dfs(kw, visited, component)
            merged_groups.append(component)

    # 4. 合并关键词组（频率高的优先保留）
    kw_freq = {kw: len(ids) for kw, ids in keyword_to_ids.items()}
    final_keywords = []

    for group in merged_groups:
        sorted_group = sorted(group, key=lambda k: kw_freq.get(k, 0), reverse=True)
        if len(sorted_group) > max_keywords_display:
            display_kw = " / ".join(sorted_group[:max_keywords_display]) + " ..."
        else:
            display_kw = " / ".join(sorted_group)
        final_keywords.append(display_kw)

    # 5. 构建最终用于 Tabs 的两个列表
    tabs_category = ['首页'] + final_keywords[:tab_number]
    tabs_display = ['首页'] + [f'🔥TOP{i + 1}: {tab}' for i, tab in enumerate(tabs_category[1:])]

    return tabs_category, tabs_display
