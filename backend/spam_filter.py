import re
from datetime import datetime, timedelta
from typing import Dict, List, Optional
from sqlalchemy.orm import Session


# Curated low-false-positive spam phrases commonly seen in blog/comment spam
SPAM_KEYWORDS = [
    "buy now",
    "free money",
    "click here",
    "earn cash",
    "earn money fast",
    "make money online",
    "work from home",
    "crypto giveaway",
    "bitcoin giveaway",
    "guaranteed profit",
    "limited time offer",
    "act now",
    "winner",
    "congratulations you won",
    "claim your prize",
    "casino",
    "online poker",
    "viagra",
    "cialis",
    "weight loss pill",
    "loan approval",
    "instant loan",
    "seo service",
    "buy backlinks",
    "cheap followers",
    "buy followers",
    "dm me on telegram",
    "dm me for promo",
    "whatsapp me",
    "check my profile",
    "visit my site",
    "100% free",
    "risk free",
    "double your money",
    "passive income scheme",
]

SHORTENER_DOMAINS = (
    "bit.ly",
    "tinyurl.com",
    "t.me",
    "goo.gl",
    "ow.ly",
    "rb.gy",
    "cutt.ly",
    "is.gd",
    "shorturl.at",
)

URL_REGEX = re.compile(r"(https?://\S+|www\.\S+)", re.IGNORECASE)
REPEATED_CHAR_REGEX = re.compile(r"(.)\1{5,}")
WORD_REGEX = re.compile(r"[a-zA-Z0-9']+")


def _normalize_text(text: str) -> str:
    return " ".join((text or "").lower().split())


def analyze_text_spam(
    text: str,
    title: str = "",
    *,
    is_blog: bool = False,
    duplicate_exists: bool = False,
    recent_post_count: int = 0,
) -> Dict:
    """
    Analyze text for spam signals and return:
    {
        "spam_score": int (0..100),
        "reasons": List[str],
        "status": "approved" | "pending" | "spam",
        "is_spam": bool,
    }
    """
    combined = f"{title}\n{text}".strip()
    lower = combined.lower()
    score = 0
    reasons: List[str] = []

    if not combined:
        return {"spam_score": 0, "reasons": [], "status": "approved", "is_spam": False}

    # 1. Keyword matches
    matched_keywords = [kw for kw in SPAM_KEYWORDS if kw in lower]
    if matched_keywords:
        add = min(65, 28 + (len(matched_keywords) - 1) * 18)
        score += add
        preview = ", ".join(matched_keywords[:3])
        reasons.append(f"Suspicious phrase ({preview})")

    # 2. Excessive links / URLs
    urls = URL_REGEX.findall(combined)
    max_normal_urls = 3 if is_blog else 1
    if len(urls) > max_normal_urls:
        score += min(45, 20 + (len(urls) - max_normal_urls) * 12)
        reasons.append(f"Too many links ({len(urls)})")

    # 3. Link shorteners
    if any(domain in lower for domain in SHORTENER_DOMAINS):
        score += 25
        reasons.append("Contains shortened link")

    # 4. Excessive ALL CAPS
    alpha_chars = [c for c in combined if c.isalpha()]
    if len(alpha_chars) >= 20:
        upper_ratio = sum(1 for c in alpha_chars if c.isupper()) / len(alpha_chars)
        if upper_ratio >= 0.72:
            score += 25
            reasons.append("Excessive uppercase text")
        elif upper_ratio >= 0.55 and not is_blog:
            score += 15
            reasons.append("High uppercase ratio")

    # 5. Repeated characters (e.g. "freeeeeeee", "!!!!!!!!")
    if REPEATED_CHAR_REGEX.search(combined):
        score += 20
        reasons.append("Repetitive characters")

    # 6. Repetitive word spam
    words = [w.lower() for w in WORD_REGEX.findall(combined)]
    if len(words) >= 8:
        unique_ratio = len(set(words)) / len(words)
        if unique_ratio < 0.35:
            score += 30
            reasons.append("Repetitive word pattern")

    # 7. Duplicate submission check
    if duplicate_exists:
        score += 40
        reasons.append("Duplicate content detected")

    # 8. Burst / rate-limit check
    burst_threshold = 5 if is_blog else 4
    if recent_post_count >= burst_threshold:
        score += 35
        reasons.append("High posting frequency")

    score = min(100, score)

    if score >= 60:
        status = "spam"
        is_spam = True
    elif score >= 30:
        status = "pending"
        is_spam = False
    else:
        status = "approved"
        is_spam = False

    return {
        "spam_score": score,
        "reasons": reasons,
        "status": status,
        "is_spam": is_spam,
    }


def format_spam_reason(reasons: List[str]) -> str:
    return "; ".join(reasons)[:250]


def check_comment_spam(
    db: Session,
    *,
    content: str,
    blog_id: int,
    author_id: int,
    exclude_comment_id: Optional[int] = None,
) -> Dict:
    from models import Comment

    norm = _normalize_text(content)
    cutoff = datetime.utcnow() - timedelta(minutes=2)

    recent_q = db.query(Comment).filter(
        Comment.author_id == author_id,
        Comment.created_at >= cutoff,
    )
    if exclude_comment_id is not None:
        recent_q = recent_q.filter(Comment.id != exclude_comment_id)
    recent_comments = recent_q.all()

    dup_q = db.query(Comment).filter(
        Comment.blog_id == blog_id,
        Comment.author_id == author_id,
        Comment.created_at >= datetime.utcnow() - timedelta(hours=24),
    )
    if exclude_comment_id is not None:
        dup_q = dup_q.filter(Comment.id != exclude_comment_id)
    duplicate_exists = any(_normalize_text(c.content) == norm for c in dup_q.all()) if norm else False

    return analyze_text_spam(
        content,
        is_blog=False,
        duplicate_exists=duplicate_exists,
        recent_post_count=len(recent_comments),
    )


def check_blog_spam(
    db: Session,
    *,
    title: str,
    content: str,
    owner_id: int,
    exclude_blog_id: Optional[int] = None,
) -> Dict:
    from models import Blog

    norm_title = _normalize_text(title)
    norm_content = _normalize_text(content)
    cutoff = datetime.utcnow() - timedelta(minutes=5)

    recent_q = db.query(Blog).filter(
        Blog.owner_id == owner_id,
        Blog.created_at >= cutoff,
    )
    if exclude_blog_id is not None:
        recent_q = recent_q.filter(Blog.id != exclude_blog_id)
    recent_blogs = recent_q.all()

    existing_q = db.query(Blog).filter(
        Blog.owner_id == owner_id,
        Blog.created_at >= datetime.utcnow() - timedelta(days=7),
    )
    if exclude_blog_id is not None:
        existing_q = existing_q.filter(Blog.id != exclude_blog_id)
    duplicate_exists = any(
        _normalize_text(b.title) == norm_title and _normalize_text(b.content) == norm_content
        for b in existing_q.all()
    ) if (norm_title or norm_content) else False

    return analyze_text_spam(
        content,
        title=title,
        is_blog=True,
        duplicate_exists=duplicate_exists,
        recent_post_count=len(recent_blogs),
    )
