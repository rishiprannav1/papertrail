from datetime import datetime
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session, joinedload

from database import get_db
from models import Blog, Comment, User
from schemas import ModerationQueueResponse
from auth import get_current_user
from routers.comments import _serialize_comment
from routers.community import enrich_blogs
from spam_filter import check_blog_spam, check_comment_spam, format_spam_reason

router = APIRouter(prefix="/moderation", tags=["Moderation"])


@router.get("/queue", response_model=ModerationQueueResponse)
def get_moderation_queue(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    all_blogs = db.query(Blog).filter(Blog.owner_id == current_user.id).order_by(Blog.updated_at.desc()).all()
    blog_ids = [b.id for b in all_blogs]

    flagged_blogs = [
        b for b in all_blogs
        if b.is_spam or b.moderation_status in ("pending", "spam", "hidden")
    ]

    flagged_comments = []
    if blog_ids:
        flagged_comments = (
            db.query(Comment)
            .options(joinedload(Comment.author), joinedload(Comment.blog))
            .filter(
                Comment.blog_id.in_(blog_ids),
                (Comment.status.in_(["pending", "spam", "hidden"])) | (Comment.is_reported.is_(True)),
            )
            .order_by(Comment.updated_at.desc())
            .all()
        )

    pending_blogs = sum(1 for b in all_blogs if b.moderation_status == "pending")
    spam_blogs = sum(1 for b in all_blogs if b.is_spam or b.moderation_status == "spam")
    pending_comments = sum(1 for c in flagged_comments if c.status == "pending")
    spam_comments = sum(1 for c in flagged_comments if c.status == "spam")
    reported_comments = sum(1 for c in flagged_comments if c.is_reported)

    return ModerationQueueResponse(
        blogs=enrich_blogs(db, flagged_blogs, current_user),
        comments=[_serialize_comment(c, replies=[]) for c in flagged_comments],
        counts={
            "pending_blogs": pending_blogs,
            "spam_blogs": spam_blogs,
            "pending_comments": pending_comments,
            "spam_comments": spam_comments,
            "reported_comments": reported_comments,
            "total_flagged": len(flagged_blogs) + len(flagged_comments),
        },
    )


@router.post("/scan")
def rescan_workspace_for_spam(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    blogs = db.query(Blog).filter(Blog.owner_id == current_user.id).all()
    blog_flagged = 0
    for blog in blogs:
        if blog.moderation_status == "hidden":
            continue
        res = check_blog_spam(
            db,
            title=blog.title,
            content=blog.content,
            owner_id=current_user.id,
            exclude_blog_id=blog.id,
        )
        blog.is_spam = res["is_spam"]
        blog.spam_score = res["spam_score"]
        blog.spam_reason = format_spam_reason(res["reasons"])
        blog.moderation_status = res["status"]
        blog.updated_at = datetime.utcnow()
        if res["status"] in ("pending", "spam"):
            blog_flagged += 1

    blog_ids = [b.id for b in blogs]
    comment_flagged = 0
    if blog_ids:
        comments = db.query(Comment).filter(Comment.blog_id.in_(blog_ids)).all()
        for comment in comments:
            if comment.status == "hidden":
                continue
            res = check_comment_spam(
                db,
                content=comment.content,
                blog_id=comment.blog_id,
                author_id=comment.author_id,
                exclude_comment_id=comment.id,
            )
            comment.spam_score = res["spam_score"]
            comment.spam_reason = format_spam_reason(res["reasons"])
            if res["status"] == "spam":
                comment.status = "spam"
                comment_flagged += 1
            elif res["status"] == "pending" or comment.is_reported:
                comment.status = "pending"
                comment_flagged += 1
            else:
                comment.status = "approved"
            comment.updated_at = datetime.utcnow()

    db.commit()
    return {
        "message": "Workspace spam scan complete.",
        "blogs_scanned": len(blogs),
        "blogs_flagged": blog_flagged,
        "comments_flagged": comment_flagged,
    }
