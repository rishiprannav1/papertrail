import json
import os
import re
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path
from typing import Dict, List, Optional
from dotenv import load_dotenv
from sqlalchemy.orm import Session

load_dotenv(Path(__file__).resolve().parent / ".env", override=True)

# Abusive / harassment / hate / threat terms → immediately flagged & hidden from Feed
ABUSIVE_TERMS = [
    "kill yourself",
    "go die",
    "i will kill you",
    "i will hurt you",
    "hate speech",
    "you are worthless",
    "stupid idiot",
    "piece of trash",
    "fucking idiot",
    "bastard",
    "asshole",
    "bitch",
    "motherfucker",
    "fuck you",
    "die in hell",
    "slur",
    "slurs",
    "threaten you",
    "burn your house",
    "abusive content",
    "abusive words",
    "abusive language",
    "teach abusive",
    "swear words",
    "curse words",
    "bad words",
    "vulgar content",
    "vulgar words",
    "explicit content",
    "harassment",
    "bullying",
    "hateful content",
    "self harm",
    "violence",
]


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
ALPHA_WORD_REGEX = re.compile(r"[a-zA-Z]+")
CONSONANT_CLUSTER_REGEX = re.compile(r"[bcdfghjklmnpqrstvwxyz]{5,}")
KEYBOARD_MASH_SEQS = (
    "asdf", "sdfg", "dfgh", "fghj", "ghjk", "hjkl",
    "qwer", "wert", "erty", "rtyu", "tyui", "yuio", "uiop",
    "zxcv", "xcvb", "cvbn", "vbnm",
    "lkjh", "kjhg", "jhgf", "hgfd", "gfds", "fdsa",
    "poiu", "oiuy", "iuyt", "uytr", "ytre", "trew", "rewq",
)


def _gibberish_score(combined_text: str) -> tuple:
    """
    Detect random keyboard-mash or non-existent gibberish words
    such as 'iuhdiajvabvflbjhahjfhjfv'. Returns (score, reason).
    """
    # Strip URLs so normal links aren't misclassified as gibberish
    cleaned = URL_REGEX.sub(" ", combined_text or "")
    words = [w.lower() for w in ALPHA_WORD_REGEX.findall(cleaned)]
    if not words:
        return 0, ""

    gibberish_hits = 0
    extreme_hit = False

    for w in words:
        if len(w) < 6:
            continue

        # 1. Super long unbroken random-looking word
        if len(w) >= 20:
            vowels = sum(1 for c in w if c in "aeiouy")
            ratio = vowels / len(w)
            if ratio < 0.30 or CONSONANT_CLUSTER_REGEX.search(w):
                extreme_hit = True
                gibberish_hits += 2
                continue

        # 2. 5+ consecutive consonants (rare in real English words)
        if CONSONANT_CLUSTER_REGEX.search(w):
            # Ignore a couple of real common words
            if w not in {"strengths", "twelfths", "catchphrase", "watchstrap", "angstroms", "lengths", "rhythms", "crypts", "syzygy", "background"}:
                gibberish_hits += 1
                continue

        # 3. Very low vowel ratio on longer words (e.g. 'xkcdqpztr')
        if len(w) >= 7:
            vowels = sum(1 for c in w if c in "aeiouy")
            ratio = vowels / len(w)
            if ratio < 0.14 or ratio > 0.85:
                gibberish_hits += 1
                continue

        # 4. Keyboard-row mash sequences (e.g. 'asdfghj', 'qwertyui')
        if len(w) >= 7 and any(seq in w for seq in KEYBOARD_MASH_SEQS):
            gibberish_hits += 1

    if extreme_hit:
        return 75, "Gibberish / random non-word text detected"
    if gibberish_hits >= 2:
        return 70, "Multiple gibberish / random non-words detected"
    if gibberish_hits == 1:
        # If the entire post/comment is almost just that one gibberish word -> straight to spam
        total_real_words = sum(1 for w in words if len(w) >= 2)
        if total_real_words <= 3:
            return 70, "Gibberish / random non-word text detected"
        if gibberish_hits / max(1, total_real_words) >= 0.25:
            return 65, "Gibberish / random non-word text detected"
        return 30, "Contains suspicious random word"

    return 0, ""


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

    # 9. Gibberish / random keyboard-mash detection (e.g. 'iuhdiajvabvflbjhahjfhjfv')
    gib_score, gib_reason = _gibberish_score(combined)
    if gib_score > 0:
        score += gib_score
        reasons.append(gib_reason)

    # 10. Abusive / harassment / threat language detection
    matched_abuse = [term for term in ABUSIVE_TERMS if term in lower]
    if matched_abuse:
        score = max(score, 85)
        reasons.append("Abusive or harmful language detected")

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


def ai_analyze_content(title: str, content: str, report_reasons: Optional[List[str]] = None) -> Dict:
    """
    AI-powered spam & abuse classifier (uses Gemini 2.5 Flash when GEMINI_API_KEY
    is set in backend/.env; falls back cleanly to enhanced rule-based analysis).
    Returns:
    {
        "is_spam": bool,
        "is_abusive": bool,
        "spam_score": int (0..100),
        "status": "approved" | "pending" | "spam",
        "reasons": List[str],
        "provider": "gemini" | "builtin_ai_fallback",
    }
    """
    baseline = analyze_text_spam(content, title=title, is_blog=True)
    api_key = (os.getenv("GEMINI_API_KEY") or "").strip()

    if api_key:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={api_key}"
        reports_text = "; ".join(report_reasons or []) or "None"
        prompt = (
            "You are a content moderation AI for a blogging platform called Papertrail. "
            "Analyze the blog post below for: (1) spam/scam/unwanted promotional content, "
            "(2) abusive language, harassment, hate speech, or threats, and (3) meaningless gibberish. "
            "Return ONLY valid JSON (no markdown fences) with keys:\n"
            '- "is_spam": boolean\n'
            '- "is_abusive": boolean\n'
            '- "spam_score": integer 0 to 100\n'
            '- "verdict": "approved" | "pending" | "spam"\n'
            '- "reason": short clear explanation string\n\n'
            f"User report reasons: {reports_text}\n"
            f"Title: {title}\n"
            f"Content: {content[:2500]}"
        )
        payload = {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.1},
        }
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=18) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            raw = data["candidates"][0]["content"]["parts"][0]["text"].strip()
            raw = re.sub(r"^```(?:json)?\s*", "", raw)
            raw = re.sub(r"\s*```$", "", raw)
            parsed = json.loads(raw)
            if isinstance(parsed, dict) and "verdict" in parsed:
                score = int(max(0, min(100, int(parsed.get("spam_score", 0)))))
                is_abusive = bool(parsed.get("is_abusive", False))
                is_spam = bool(parsed.get("is_spam", False)) or is_abusive or score >= 60
                verdict = "spam" if is_spam else (parsed.get("verdict") if parsed.get("verdict") in ("approved", "pending", "spam") else "approved")
                reason = str(parsed.get("reason") or "AI moderation review").strip()
                return {
                    "is_spam": is_spam,
                    "is_abusive": is_abusive,
                    "spam_score": max(score, 80 if is_abusive else score),
                    "status": verdict,
                    "reasons": [f"AI: {reason}"],
                    "provider": "gemini",
                }
        except Exception:
            pass

    # Fallback when GEMINI_API_KEY is missing/unreachable
    has_abuse = any("Abusive" in r for r in baseline["reasons"])
    report_count = len(report_reasons or [])
    if report_count >= 3 and baseline["spam_score"] < 60:
        baseline["spam_score"] = 65
        baseline["status"] = "spam"
        baseline["is_spam"] = True
        baseline["reasons"].append(f"Flagged by {report_count} user reports")

    return {
        "is_spam": baseline["is_spam"],
        "is_abusive": has_abuse,
        "spam_score": baseline["spam_score"],
        "status": baseline["status"],
        "reasons": baseline["reasons"],
        "provider": "builtin_ai_fallback",
    }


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
