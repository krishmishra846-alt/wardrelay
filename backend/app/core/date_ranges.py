from dataclasses import dataclass
from datetime import datetime, timedelta, timezone, tzinfo
from typing import Optional
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

DEFAULT_HOSPITAL_TIMEZONE = "Asia/Kolkata"
IST_FALLBACK = timezone(timedelta(hours=5, minutes=30), name="Asia/Kolkata")

RANGE_LABELS = {
    "today": "Today",
    "7d": "Last 7 days",
    "30d": "Last 30 days",
}


def get_hospital_zone(tz_name: Optional[str]) -> tuple[tzinfo, str]:
    candidate = (tz_name or "").strip() or DEFAULT_HOSPITAL_TIMEZONE
    try:
        z = ZoneInfo(candidate)
        return z, z.key
    except ZoneInfoNotFoundError:
        try:
            z = ZoneInfo(DEFAULT_HOSPITAL_TIMEZONE)
            return z, z.key
        except ZoneInfoNotFoundError:
            return IST_FALLBACK, DEFAULT_HOSPITAL_TIMEZONE


def parse_utc_iso(iso_ts: Optional[str]) -> Optional[datetime]:
    if not iso_ts or not isinstance(iso_ts, str):
        return None
    try:
        dt = datetime.fromisoformat(iso_ts.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        return None


@dataclass(frozen=True)
class DateRangeWindow:
    range_days: str
    range_label: str
    timezone_name: str
    zone: tzinfo
    start_utc: datetime
    end_utc: datetime

    @property
    def start_iso(self) -> str:
        return self.start_utc.strftime("%Y-%m-%dT%H:%M:%SZ")

    @property
    def end_iso(self) -> str:
        return self.end_utc.strftime("%Y-%m-%dT%H:%M:%SZ")

    def contains(self, iso_ts: Optional[str]) -> bool:
        """Half-open interval check: start_utc <= dt < end_utc."""
        dt = parse_utc_iso(iso_ts)
        if dt is None:
            return False
        return self.start_utc <= dt < self.end_utc

    def local_date_str(self, iso_ts: Optional[str]) -> Optional[str]:
        dt = parse_utc_iso(iso_ts)
        if dt is None:
            return None
        return dt.astimezone(self.zone).strftime("%Y-%m-%d")


def resolve_date_range(
    range_days: str = "today",
    tz_name: Optional[str] = None,
    now_utc: Optional[datetime] = None,
) -> DateRangeWindow:
    """Compute calendar-day [start_utc, end_utc) boundaries in the hospital's timezone."""
    if range_days not in RANGE_LABELS:
        raise ValueError(f"Unsupported range_days '{range_days}'")

    zone, tz_key = get_hospital_zone(tz_name)
    ref_utc = now_utc.astimezone(timezone.utc) if now_utc else datetime.now(timezone.utc)
    local_now = ref_utc.astimezone(zone)
    local_today_start = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
    local_end = local_today_start + timedelta(days=1)

    if range_days == "today":
        local_start = local_today_start
    elif range_days == "7d":
        local_start = local_today_start - timedelta(days=6)
    else:
        local_start = local_today_start - timedelta(days=29)

    return DateRangeWindow(
        range_days=range_days,
        range_label=RANGE_LABELS[range_days],
        timezone_name=tz_key,
        zone=zone,
        start_utc=local_start.astimezone(timezone.utc),
        end_utc=local_end.astimezone(timezone.utc),
    )
