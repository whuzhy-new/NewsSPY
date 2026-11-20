from datetime import datetime, timedelta, timezone

BEIJING_TZ = timezone(timedelta(hours=8))


def iso_to_beijing(time_str):
    """
    将 ISO8601 格式时间字符串转换为北京时间字符串（yyyy-MM-dd HH:mm）。

    参数说明：
    - time_str (str): ISO8601 格式时间字符串，如 "2024-04-19T08:30:00Z" 或 "2024-04-19T08:30:00.123+00:00"

    返回值：
    - str: 转换后的北京时间字符串（格式为 "yyyy-MM-dd HH:mm"）；若解析失败，返回原字符串
    """
    try:
        dt = datetime.fromisoformat(time_str.strip().replace('Z', '+00:00'))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(BEIJING_TZ).strftime("%Y-%m-%d %H:%M")
    except Exception:
        return time_str


def timestamp_to_beijing(timestamp):
    """
    将时间戳（秒或毫秒）转换为北京时间字符串，格式为 "YYYY-MM-DD HH:MM"。

    参数说明：
    - timestamp (int or str): 10 位（秒）或 13 位（毫秒）时间戳

    返回值：
    - str: 格式化后的北京时间字符串；若解析失败，返回原值
    """
    try:
        ts_int = int(timestamp)
        # 如果是13位，除以1000变成秒
        if ts_int > 1e12:
            ts_int /= 1000
        dt = datetime.fromtimestamp(ts_int, tz=timezone.utc).astimezone(BEIJING_TZ)
        return dt.strftime("%Y-%m-%d %H:%M")
    except Exception:
        return timestamp


def time_difference(timestr):
    """
    计算当前时间与给定时间字符串之间的时间差，并以适当的格式返回结果。

    参数说明：
    - timestr: 字符串类型，格式为 'YYYY-MM-DD HH:MM'，表示东八区时间。

    返回值：
    - 字符串类型，表示时间差：
      - 如果时间差为负，返回 "Error"。
      - 如果时间差小于60分钟，返回 "{分钟数}分"。
      - 如果时间差在60分钟到24小时之间，返回 "{小时数}~{小时数+1}小时"。
      - 如果时间差大于或等于24小时，返回 "{天数}天"。

    算法说明：
    - 使用东八区时区（UTC+8）初始化当前时间和给定时间。
    - 计算时间差，转换为总分钟数（天数×1440 + 秒数÷60）。
    - 根据总分钟数budgets判断时间差的范围并返回相应的时间格式字符串。
    """
    now = datetime.now(BEIJING_TZ)
    given_time = datetime(
        int(timestr[:4]),
        int(timestr[5:7]),
        int(timestr[8:10]),
        int(timestr[11:13]),
        int(timestr[14:16]),
        tzinfo=BEIJING_TZ  # 加入时区信息
    )

    diff = now - given_time
    total_diff_minutes = diff.days * 1440 + diff.seconds // 60
    if total_diff_minutes < 0:
        return "Error"
    if total_diff_minutes < 60:
        return f"{total_diff_minutes}分"
    elif 60 <= total_diff_minutes < 1440:
        hour_diff = total_diff_minutes // 60
        return f"{hour_diff}~{hour_diff + 1}小时"
    else:
        return f"{diff.days}天"


def format_time_difference(timestr: str) -> str:
    """
    根据输入的时间字符串，返回与当前时间的相对关系描述。

    参数说明：
    - timestr: 字符串类型，格式为 'YYYY-MM-DD HH:MM'，表示东八区时间。

    返回值：
    - 字符串类型，表示时间的相对描述：
      - 如果输入时间是今天，返回 "今天 HH:MM"。
      - 如果输入时间是昨天，返回 "昨天 HH:MM"。
      - 如果输入时间是今年但不是今天或昨天，返回 "{月} 月 {日} 日 HH:MM"。
      - 如果输入时间不是今年，返回 "Error"。

    算法说明：
    - 使用东八区时区（UTC+8）初始化当前时间和给定时间。
    - 比较输入时间和当前时间的年、月、日，判断其相对关系。
    - 根据相对关系返回对应的格式化字符串。
    """
    # 定义时间格式
    time_format = "%Y-%m-%d %H:%M"

    # 将输入字符串解析为 datetime 对象，并设置为东八区时间
    input_time = datetime.strptime(timestr, time_format).replace(tzinfo=BEIJING_TZ)

    # 获取当前时间，并设置为东八区时间
    current_time = datetime.now(BEIJING_TZ)

    # 判断年份是否一致
    if input_time.year != current_time.year:
        return "Error"

    # 判断是否是今天
    if input_time.date() == current_time.date():
        return f"今天 {input_time.strftime('%H:%M')}"

    # 判断是否是昨天
    yesterday = current_time - timedelta(days=1)
    if input_time.date() == yesterday.date():
        return f"昨天 {input_time.strftime('%H:%M')}"

    # 如果是今年但不是今天或昨天，返回具体日期和时间
    return f"{input_time.strftime('%-m 月 %-d 日 %H:%M')}"
