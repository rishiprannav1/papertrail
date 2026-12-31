import json
import os
import re
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from dotenv import load_dotenv
from pydantic import BaseModel

load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=True)
from datetime import datetime
from typing import List, Optional
from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile, status as http_status
from sqlalchemy.orm import Session
from sqlalchemy import or_, func

from database import get_db
from models import Blog, BlogLike, BlogReport, Bookmark, Comment, User
from schemas import BlogCreate, BlogModerateRequest, BlogReportRequest, BlogResponse, BlogUpdate
from auth import get_current_user
from spam_filter import ai_analyze_content, check_blog_spam, format_spam_reason
from routers.community import enrich_blogs
from routers.notifications import dispatch_article_alerts

router = APIRouter(prefix="/blogs", tags=["Blogs"])

VALID_MOD_STATUSES = {"approved", "pending", "spam", "hidden"}


def _serialize_blog(blog: Blog, comment_count: int = 0) -> BlogResponse:
    return BlogResponse(
        id=blog.id,
        title=blog.title,
        content=blog.content,
        excerpt=blog.excerpt or "",
        category=blog.category or "General",
        status=blog.status or "draft",
        is_spam=bool(blog.is_spam),
        spam_score=int(blog.spam_score or 0),
        spam_reason=blog.spam_reason or "",
        moderation_status=blog.moderation_status or "approved",
        comment_count=comment_count,
        created_at=blog.created_at,
        updated_at=blog.updated_at,
        owner_id=blog.owner_id,
    )


def _get_comment_counts(db: Session, blog_ids: List[int]) -> dict:
    if not blog_ids:
        return {}
    rows = (
        db.query(Comment.blog_id, func.count(Comment.id))
        .filter(Comment.blog_id.in_(blog_ids), Comment.status != "hidden")
        .group_by(Comment.blog_id)
        .all()
    )
    return {blog_id: count for blog_id, count in rows}


ALLOWED_IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".svg"}
MAX_UPLOAD_BYTES = 5 * 1024 * 1024  # 5 MB
UPLOAD_DIR = Path(__file__).resolve().parent.parent / "uploads"

SUPPORTED_LANGUAGES = {
    "en": "English",
    "ta": "Tamil",
    "hi": "Hindi",
    "te": "Telugu",
    "ml": "Malayalam",
    "kn": "Kannada",
    "es": "Spanish",
    "fr": "French",
    "de": "German",
    "it": "Italian",
    "pt": "Portuguese",
    "ru": "Russian",
    "ar": "Arabic",
    "zh-CN": "Chinese (Simplified)",
    "ja": "Japanese",
    "ko": "Korean",
}

_TRANSLATION_CACHE = {}


class TranslateRequest(BaseModel):
    title: str = ""
    excerpt: str = ""
    content: str = ""
    target_lang: str


def _translate_chunk_mymemory(text: str, target_lang: str) -> str:
    clean = (text or "").strip()
    if not clean:
        return ""
    if len(clean) <= 450:
        params = urllib.parse.urlencode({"q": clean, "langpair": f"autodetect|{target_lang}"})
        url = f"https://api.mymemory.translated.net/get?{params}"
        req = urllib.request.Request(url, headers={"User-Agent": "Papertrail/1.0"})
        with urllib.request.urlopen(req, timeout=12) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        translated = data.get("responseData", {}).get("translatedText")
        return translated if isinstance(translated, str) and translated.strip() else clean

    # Split long paragraphs on sentence boundaries
    parts = re.split(r"(?<=[.!?])\s+", clean)
    buf = ""
    out = []
    for part in parts:
        if len(buf) + len(part) + 1 <= 430:
            buf = f"{buf} {part}".strip()
        else:
            if buf:
                out.append(_translate_chunk_mymemory(buf, target_lang))
            buf = part
    if buf:
        out.append(_translate_chunk_mymemory(buf, target_lang))
    return " ".join(out)


def _translate_text_fallback(text: str, target_lang: str) -> str:
    if not (text or "").strip():
        return ""
    paragraphs = text.split("\n")
    translated_paras = []
    for p in paragraphs:
        if not p.strip():
            translated_paras.append("")
        else:
            translated_paras.append(_translate_chunk_mymemory(p, target_lang))
    return "\n".join(translated_paras)


def _translate_with_gemini(title: str, excerpt: str, content: str, lang_name: str):
    api_key = (os.getenv("GEMINI_API_KEY") or "").strip()
    if not api_key:
        return None
    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={api_key}"
    prompt = (
        f"Translate the following blog post into {lang_name}. "
        f"Preserve paragraph breaks and tone accurately. "
        f'Return ONLY valid JSON (no markdown fences) with keys "title", "excerpt", "content".\n\n'
        f"{json.dumps({'title': title, 'excerpt': excerpt, 'content': content})}"
    )
    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.2},
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        raw = data["candidates"][0]["content"]["parts"][0]["text"].strip()
        raw = re.sub(r"^```(?:json)?\s*", "", raw)
        raw = re.sub(r"\s*```$", "", raw)
        parsed = json.loads(raw)
        if isinstance(parsed, dict) and "content" in parsed:
            return parsed
    except Exception:
        return None
    return None


# 0d. Translate any blog into any supported language
@router.post("/translate")
def translate_blog(
    payload: TranslateRequest,
    current_user: User = Depends(get_current_user),
):
    lang = (payload.target_lang or "").strip()
    if lang not in SUPPORTED_LANGUAGES:
        raise HTTPException(status_code=400, detail=f"Unsupported language code: {lang}")

    cache_key = (lang, payload.title.strip(), payload.excerpt.strip(), payload.content.strip())
    if cache_key in _TRANSLATION_CACHE:
        return _TRANSLATION_CACHE[cache_key]

    lang_name = SUPPORTED_LANGUAGES[lang]
    gem = _translate_with_gemini(payload.title, payload.excerpt, payload.content, lang_name)
    if gem:
        result = {
            "target_lang": lang,
            "language_name": lang_name,
            "title": str(gem.get("title") or payload.title),
            "excerpt": str(gem.get("excerpt") or payload.excerpt),
            "content": str(gem.get("content") or payload.content),
            "provider": "gemini",
        }
        _TRANSLATION_CACHE[cache_key] = result
        return result

    try:
        result = {
            "target_lang": lang,
            "language_name": lang_name,
            "title": _translate_text_fallback(payload.title, lang) if payload.title else "",
            "excerpt": _translate_text_fallback(payload.excerpt, lang) if payload.excerpt else "",
            "content": _translate_text_fallback(payload.content, lang) if payload.content else "",
            "provider": "mymemory",
        }
        _TRANSLATION_CACHE[cache_key] = result
        return result
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Translation service unavailable ({str(exc)[:120]}). Try again shortly.",
        )


# 0. Upload a cover image from the user's computer
@router.post("/upload-cover")
async def upload_cover_image(
    request: Request,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
):
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTS:
        raise HTTPException(
            status_code=400,
            detail="Unsupported image format. Please upload JPG, PNG, WebP, GIF, or SVG.",
        )

    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=400, detail="Image is too large (max 5 MB).")

    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    filename = f"cover_{current_user.id}_{uuid.uuid4().hex}{ext}"
    (UPLOAD_DIR / filename).write_bytes(data)

    base_url = str(request.base_url).rstrip("/")
    return {"url": f"{base_url}/uploads/{filename}", "filename": filename}


# 0b. Upload multiple images for a blog post
@router.post("/upload-images")
async def upload_blog_images(
    request: Request,
    files: List[UploadFile] = File(...),
    current_user: User = Depends(get_current_user),
):
    if not files:
        raise HTTPException(status_code=400, detail="No images provided.")
    if len(files) > 10:
        raise HTTPException(status_code=400, detail="You can upload up to 10 images at a time.")

    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    base_url = str(request.base_url).rstrip("/")
    urls: List[str] = []

    for file in files:
        ext = Path(file.filename or "").suffix.lower()
        if ext not in ALLOWED_IMAGE_EXTS:
            raise HTTPException(
                status_code=400,
                detail=f"Unsupported format for {file.filename}. Use JPG, PNG, WebP, GIF, or SVG.",
            )
        data = await file.read()
        if not data:
            continue
        if len(data) > MAX_UPLOAD_BYTES:
            raise HTTPException(
                status_code=400,
                detail=f"{file.filename} exceeds the 5 MB limit.",
            )
        filename = f"img_{current_user.id}_{uuid.uuid4().hex}{ext}"
        (UPLOAD_DIR / filename).write_bytes(data)
        urls.append(f"{base_url}/uploads/{filename}")

    return {"urls": urls}


def _to_naive_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is not None:
        return dt.replace(tzinfo=None)
    return dt


def build_blog_slug(username: str, blog_id: int) -> str:
    clean_user = re.sub(r"[^a-zA-Z0-9_-]+", "", (username or "user").strip().lower()) or "user"
    return f"{clean_user}/{blog_id}"


def publish_due_blogs(db: Session) -> int:
    """Auto-publish any scheduled blogs whose scheduled_at time has arrived."""
    now = datetime.utcnow()
    due = (
        db.query(Blog)
        .filter(
            Blog.status == "scheduled",
            Blog.scheduled_at.isnot(None),
            Blog.scheduled_at <= now,
        )
        .all()
    )
    if not due:
        return 0
    for blog in due:
        blog.status = "published"
        blog.scheduled_at = None
        blog.updated_at = now
    db.commit()
    for blog in due:
        dispatch_article_alerts(db, blog)
    return len(due)


# 0c. Manually trigger publishing any due scheduled posts
@router.post("/publish-due")
def trigger_publish_due(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    count = publish_due_blogs(db)
    return {"published_count": count}


# 1. Create a blog (assigned to the logged-in user, with automatic spam scoring & slug)
@router.post("/", response_model=BlogResponse, status_code=http_status.HTTP_201_CREATED)
def create_blog(
    blog: BlogCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    spam_result = check_blog_spam(
        db,
        title=blog.title,
        content=blog.content,
        owner_id=current_user.id,
    )
    scheduled_dt = _to_naive_utc(blog.scheduled_at)
    status_val = (blog.status or "draft").strip().lower()
    if status_val == "scheduled" and not scheduled_dt:
        raise HTTPException(status_code=400, detail="Please choose a date & time to schedule this story.")
    if status_val == "scheduled" and scheduled_dt <= datetime.utcnow():
        status_val = "published"
        scheduled_dt = None
    elif status_val != "scheduled":
        scheduled_dt = None

    new_blog = Blog(
        title=blog.title,
        content=blog.content,
        excerpt=blog.excerpt or "",
        category=blog.category or "General",
        status=status_val,
        scheduled_at=scheduled_dt,
        cover_image=(blog.cover_image or "").strip(),
        images=json.dumps([u.strip() for u in (blog.images or []) if u and u.strip()]),
        is_spam=spam_result["is_spam"],
        spam_score=spam_result["spam_score"],
        spam_reason=format_spam_reason(spam_result["reasons"]),
        moderation_status=spam_result["status"],
        owner_id=current_user.id,
    )
    db.add(new_blog)
    db.commit()
    db.refresh(new_blog)
    new_blog.slug = build_blog_slug(current_user.username, new_blog.id)
    db.commit()
    db.refresh(new_blog)
    if new_blog.status == "published":
        dispatch_article_alerts(db, new_blog)
    return enrich_blogs(db, [new_blog], current_user)[0]


# 2. Get all blogs belonging to the logged-in user (auto-publishes due scheduled posts first)
@router.get("/", response_model=List[BlogResponse])
def get_blogs(
    status: Optional[str] = None,
    category: Optional[str] = None,
    search: Optional[str] = None,
    moderation_status: Optional[str] = None,
    exclude_spam: bool = False,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    publish_due_blogs(db)
    query = db.query(Blog).filter(Blog.owner_id == current_user.id)

    if status:
        query = query.filter(Blog.status == status)
    if category:
        query = query.filter(Blog.category == category)
    if moderation_status:
        query = query.filter(Blog.moderation_status == moderation_status)
    if exclude_spam:
        query = query.filter(Blog.is_spam.is_(False), Blog.moderation_status != "spam")
    if search:
        search_pattern = f"%{search}%"
        query = query.filter(
            or_(
                Blog.title.ilike(search_pattern),
                Blog.content.ilike(search_pattern),
                Blog.excerpt.ilike(search_pattern),
            )
        )

    blogs = query.order_by(Blog.created_at.desc()).all()
    return enrich_blogs(db, blogs, current_user)


# 3. Get a single blog by ID (only if owned by the logged-in user)
@router.get("/{blog_id}", response_model=BlogResponse)
def get_blog(
    blog_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    blog = db.query(Blog).filter(
        Blog.id == blog_id,
        Blog.owner_id == current_user.id,
    ).first()
    if not blog:
        raise HTTPException(status_code=404, detail="Blog not found")
    return enrich_blogs(db, [blog], current_user)[0]


# 3b. Get a blog by shareable slug (<username>/<blog_id>)
@router.get("/slug/{username}/{blog_id}", response_model=BlogResponse)
def get_blog_by_slug(
    username: str,
    blog_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    publish_due_blogs(db)
    owner = db.query(User).filter(User.username == username).first()
    if not owner:
        raise HTTPException(status_code=404, detail="Author not found")
    blog = db.query(Blog).filter(Blog.id == blog_id, Blog.owner_id == owner.id).first()
    if not blog:
        raise HTTPException(status_code=404, detail="Blog not found")
    is_visible = not blog.is_spam and blog.moderation_status not in ("spam", "hidden")
    if not is_visible and blog.owner_id != current_user.id:
        raise HTTPException(status_code=403, detail="This story is not available")
    return enrich_blogs(db, [blog], current_user)[0]


# 4. Update a blog (re-runs spam check & updates scheduling)
@router.put("/{blog_id}", response_model=BlogResponse)
def update_blog(
    blog_id: int,
    updated_data: BlogUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    blog = db.query(Blog).filter(
        Blog.id == blog_id,
        Blog.owner_id == current_user.id,
    ).first()
    if not blog:
        raise HTTPException(status_code=404, detail="Blog not found")

    update_fields = updated_data.model_dump(exclude_unset=True)
    if "images" in update_fields and update_fields["images"] is not None:
        update_fields["images"] = json.dumps([u.strip() for u in update_fields["images"] if u and u.strip()])
    if "scheduled_at" in update_fields:
        update_fields["scheduled_at"] = _to_naive_utc(update_fields["scheduled_at"])
    for key, value in update_fields.items():
        setattr(blog, key, value)

    if blog.status == "scheduled":
        if not blog.scheduled_at:
            raise HTTPException(status_code=400, detail="Please choose a date & time to schedule this story.")
        if blog.scheduled_at <= datetime.utcnow():
            blog.status = "published"
            blog.scheduled_at = None
    else:
        blog.scheduled_at = None

    if not blog.slug:
        blog.slug = build_blog_slug(current_user.username, blog.id)

    if "title" in update_fields or "content" in update_fields:
        spam_result = check_blog_spam(
            db,
            title=blog.title,
            content=blog.content,
            owner_id=current_user.id,
            exclude_blog_id=blog.id,
        )
        blog.is_spam = spam_result["is_spam"]
        blog.spam_score = spam_result["spam_score"]
        blog.spam_reason = format_spam_reason(spam_result["reasons"])
        blog.moderation_status = spam_result["status"]

    blog.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(blog)
    return enrich_blogs(db, [blog], current_user)[0]


# 5. Publish a draft
@router.patch("/{blog_id}/publish", response_model=BlogResponse)
def publish_blog(
    blog_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    blog = db.query(Blog).filter(
        Blog.id == blog_id,
        Blog.owner_id == current_user.id,
    ).first()
    if not blog:
        raise HTTPException(status_code=404, detail="Blog not found")

    blog.status = "published"
    blog.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(blog)
    dispatch_article_alerts(db, blog)
    return enrich_blogs(db, [blog], current_user)[0]


# 6. Moderate a blog (approve / pending / spam / hidden)
@router.patch("/{blog_id}/moderate", response_model=BlogResponse)
def moderate_blog(
    blog_id: int,
    payload: BlogModerateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    new_status = payload.moderation_status.strip().lower()
    if new_status not in VALID_MOD_STATUSES:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid moderation status. Must be one of: {', '.join(sorted(VALID_MOD_STATUSES))}",
        )

    blog = db.query(Blog).filter(
        Blog.id == blog_id,
        Blog.owner_id == current_user.id,
    ).first()
    if not blog:
        raise HTTPException(status_code=404, detail="Blog not found")

    blog.moderation_status = new_status
    blog.is_spam = new_status == "spam"
    if new_status == "approved":
        blog.spam_reason = ""
        blog.spam_score = 0
    elif new_status == "spam" and not blog.spam_reason:
        blog.spam_reason = "Manually marked as spam"
        blog.spam_score = max(blog.spam_score or 0, 75)

    blog.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(blog)
    return enrich_blogs(db, [blog], current_user)[0]


# 6b. Report a blog — triggers AI spam/abuse analysis & hides from Feed if flagged
@router.post("/{blog_id}/report")
def report_blog(
    blog_id: int,
    payload: BlogReportRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    blog = db.query(Blog).filter(Blog.id == blog_id).first()
    if not blog:
        raise HTTPException(status_code=404, detail="Blog not found")
    if blog.owner_id == current_user.id:
        raise HTTPException(status_code=400, detail="You cannot report your own blog.")

    existing = (
        db.query(BlogReport)
        .filter(BlogReport.blog_id == blog_id, BlogReport.reporter_id == current_user.id)
        .first()
    )
    if existing:
        existing.reason = (payload.reason or existing.reason).strip()[:120]
        existing.details = (payload.details or "").strip()[:400]
    else:
        db.add(
            BlogReport(
                blog_id=blog_id,
                reporter_id=current_user.id,
                reason=(payload.reason or "Spam / unwanted content").strip()[:120],
                details=(payload.details or "").strip()[:400],
            )
        )
    db.commit()

    all_reports = db.query(BlogReport).filter(BlogReport.blog_id == blog_id).all()
    report_count = len(all_reports)
    blog.report_count = report_count
    reasons_list = [f"{r.reason}: {r.details}".strip(": ") for r in all_reports]

    is_abuse_report = any(
        kw in (payload.reason or "").lower()
        for kw in ("abuse", "abusive", "harassment", "hate", "threat")
    )

    ai_triggered = report_count >= 2 or is_abuse_report
    verdict = blog.moderation_status or "approved"
    ai_reason = ""
    provider = "none"

    if ai_triggered:
        ai_res = ai_analyze_content(blog.title, blog.content, report_reasons=reasons_list)
        provider = ai_res["provider"]
        verdict = ai_res["status"]
        ai_reason = format_spam_reason(ai_res["reasons"])
        blog.spam_score = max(blog.spam_score or 0, ai_res["spam_score"])
        if ai_res["is_spam"] or ai_res["is_abusive"]:
            blog.is_spam = True
            blog.moderation_status = "spam"
            blog.spam_reason = ai_reason or "Flagged as spam/abusive by AI moderation"
        elif verdict == "pending" and blog.moderation_status == "approved":
            blog.moderation_status = "pending"
            blog.spam_reason = ai_reason or "Flagged for moderation review"
    elif blog.moderation_status == "approved":
        blog.moderation_status = "pending"
        blog.spam_reason = f"Reported: {payload.reason}"

    blog.updated_at = datetime.utcnow()
    db.commit()

    return {
        "report_count": report_count,
        "ai_triggered": ai_triggered,
        "provider": provider,
        "verdict": blog.moderation_status,
        "hidden_from_feed": bool(blog.is_spam or blog.moderation_status in ("spam", "hidden")),
        "reason": blog.spam_reason,
    }


# 7. Delete a blog
@router.delete("/{blog_id}")
def delete_blog(
    blog_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    blog = db.query(Blog).filter(
        Blog.id == blog_id,
        Blog.owner_id == current_user.id,
    ).first()
    if not blog:
        raise HTTPException(status_code=404, detail="Blog not found")

    db.delete(blog)
    db.commit()
    return {"message": f"Blog {blog_id} deleted successfully"}
