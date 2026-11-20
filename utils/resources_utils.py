import csv
from datetime import datetime


def is_valid_publish_time(row):
    """
    检查字典中的 'publish_time' 字段是否有效。
    有效的定义是：非空且格式符合 '%Y-%m-%d %H:%M'。

    参数说明：
    - row: 字典类型，表示 CSV 文件的一行数据。

    返回值：
    - 布尔值（bool），True 表示有效，False 表示无效。
    """
    publish_time = row.get('publish_time', '')
    if not publish_time:  # 检查是否为空
        return False
    try:
        # 尝试解析 publish_time
        datetime.strptime(publish_time, '%Y-%m-%d %H:%M')
        return True
    except ValueError:
        # 如果格式不匹配，返回 False
        return False


def sort_by_publish_time(data):
    """
    根据 'publish_time' 字段对数据进行降序排序（最新时间在前）。

    参数说明：
    - data: 列表（list），每个元素是一个字典（dict），包含 'publish_time' 字段。

    返回值：
    - 列表（list），按 'publish_time' 降序排序后的数据。
    """
    return sorted(
        data,
        key=lambda x: datetime.strptime(x['publish_time'], '%Y-%m-%d %H:%M'),
        reverse=True
    )


def file_read(file):
    """
    打开一个 CSV 文件，将内容导出为字典列表，表头作为键。
    如果包含 'publish_time' 字段（格式如 '2022-03-03 11:11'），按时间降序排序（最新在前）。
    过滤掉 'publish_time' 为空或格式不符合 '%Y-%m-%d %H:%M' 的行。

    参数说明：
    - file: 字符串类型，CSV 文件路径。

    返回值：
    - 列表（list），每个元素是一个字典（dict），键为表头字段，值为对应的数据。
    """
    with open(file, 'r', encoding='utf-8-sig') as f:
        reader = csv.DictReader(f)
        data = list(reader)  # 读取所有行

        # 检查是否存在 'publish_time' 字段
        if 'publish_time' not in reader.fieldnames:
            return data

        # 过滤有效 publish_time 的行
        valid_data = [row for row in data if is_valid_publish_time(row)]

        # 按 publish_time 字段降序排序
        return sort_by_publish_time(valid_data)


def file_save(file, data, mode='w'):
    """
    将字典列表保存到 CSV 文件中，可选择覆盖或追加写入。

    参数说明：
    - file: 字符串类型，CSV 文件路径。
    - data: 列表类型，包含若干字典（dict），每个字典表示一行数据。
    - mode: 字符串类型，文件写入模式：
        - 'w'：覆盖写入（默认）
        - 'a'：追加写入（不覆盖原有内容）

    返回值：
    - 无

    算法说明：
    - 提取数据中的所有字段作为表头。
    - 使用 csv.DictWriter 写入数据，'w' 模式会写表头，'a' 模式默认也写表头（可根据需要进一步定制）。
    """
    if not data:
        return  # 空数据直接返回，不写入

    fieldnames = data[0].keys()  # 以第一行的数据键作为表头

    with open(file, mode, newline='', encoding='utf-8') as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)

        if mode == 'w':
            writer.writeheader()  # 仅在覆盖模式下写入表头

        writer.writerows(data)


def fetch_resource(file_name, keyword, key_a, key_b):
    """
    根据关键字从文件中查找特定资源并返回目标值。

    参数说明：
    - file_name: 字符串类型，表示包含数据的文件名。
    - keyword: 字符串或数值类型，用于匹配的关键字。
    - key_a: 字符串类型，表示用于匹配的键名。
    - key_b: 字符串类型，表示需要返回的目标键名。

    返回值：
    - 如果找到匹配项，则返回对应的目标值（item[key_b]）。
    - 如果未找到匹配项，则返回 None。

    算法说明：
    - 调用 file_read 函数读取文件内容，假定返回一个字典列表。
    - 遍历字典列表，检查每个字典中 key_a 对应的值是否等于 keyword。
    - 如果找到匹配项，则返回该字典中 key_b 对应的值。
    - 如果遍历结束仍未找到匹配项，则返回 None。
    """
    # 读取文件内容
    file_list = file_read(file_name)
    # 遍历文件内容，查找匹配项
    for item in file_list:
        if item.get(key_a) == keyword:  # 使用 .get() 方法避免 KeyError
            return item.get(key_b)  # 返回目标值

    # 如果未找到匹配项，返回 None
    return None


def footer():
    page_svg = fetch_resource('./resources/svg_codes.csv', '主页', 'item', 'code')
    text = f'''
    <!DOCTYPE html>
    <html lang="zh-CN">
    <head>
      <meta charset="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
      <style>
        footer_body {{
          margin: 0;
          padding: 0;
          font-family: Arial, sans-serif;
          display: flex;
          justify-content: center;
          align-items: center;
          height: 100vh;
        }}

        footer {{
          text-align: center;
          padding: 40px;
          transition: transform 0.3s ease;
        }}

        footer:hover {{
          transform: scale(1.1);
        }}

        .footer-logo {{
          width: 100%;
          margin: 0 auto 5px;
          display: block;
          transition: transform 0.3s ease;
        }}

        .footer-logo:hover {{
          transform: scale(1.1);
        }}

        .footer-text {{
          font-size: 20px;
          color: #333;
          font-weight: bold;
          transition: transform 0.3s ease;
        }}

        .footer-text:hover {{
          transform: scale(1.1);
          color: #e54a42;
        }}

      </style>
    </head>
    <body>

    <footer>
      <!-- Logo -->
      <div class="footer-logo">
        <svg width="300" viewBox="0 0 3213 655" xmlns="http://www.w3.org/2000/svg" overflow="hidden">
          {page_svg}
      </div>
      <!-- 文字 -->
      <div class="footer-text">你的专属新闻秘书</div>
    </footer>

    </body>
    </html>
    '''
    return text
