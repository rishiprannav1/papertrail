import re
from datetime import datetime
from typing import Dict, List, Optional
from fastapi import APIRouter, Depends, HTTPException, status as http_status
from sqlalchemy.orm import Session, joinedload

from database import get_db
from models import Blog, Comment, User
from schemas import (
    CommentCreate,
    CommentUpdate,
    CommentModerateRequest,
    CommentResponse,
)
from auth import get_current_user
from spam_filter import check_comment_spam, format_spam_reason
from routers.notifications import create_notification

router = APIRouter(tags=["Comments"])

VALID_COMMENT_STATUSES = {"approved", "pending", "spam", "hidden"}


def _serialize_comment(comment: Comment, replies: Optional[List[CommentResponse]] = None) -> CommentResponse:
    return CommentResponse(
        id=comment.id,
        blog_id=comment.blog_id,
        author_id=comment.author_id,
        author_username=comment.author.username if comment.author else "unknown",
        blog_title=comment.blog.title if comment.blog else None,
        parent_id=comment.parent_id,
        content=comment.content,
        status=comment.status or "approved",
        spam_score=int(comment.spam_score or 0),
        spam_reason=comment.spam_reason or "",
        is_reported=bool(comment.is_reported),
        created_at=comment.created_at,
        updated_at=comment.updated_at,
        replies=replies if replies is not None else [],
    )


def _build_thread(comments: List[Comment]) -> List[CommentResponse]:
    by_parent: Dict[Optional[int], List[Comment]] = {}
    for c in comments:
        by_parent.setdefault(c.parent_id, []).append(c)

    def build_node(comment: Comment) -> CommentResponse:
        children = sorted(by_parent.get(comment.id, []), key=lambda x: x.created_at)
        return _serialize_comment(comment, replies=[build_node(ch) for ch in children])

    roots = sorted(by_parent.get(None, []), key=lambda x: x.created_at, reverse=True)
    return [build_node(r) for r in roots]


# 1. List threaded comments for a blog (own blog OR any published non-spam blog)
@router.get("/blogs/{blog_id}/comments", response_model=List[CommentResponse])
def get_blog_comments(
    blog_id: int,
    include_flagged: bool = True,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    blog = db.query(Blog).filter(Blog.id == blog_id).first()
    if not blog:
        raise HTTPException(status_code=404, detail="Blog not found")

    is_owner = blog.owner_id == current_user.id
    is_public = (
        not blog.is_spam
        and blog.moderation_status not in ("spam", "hidden")
    )
    if not is_owner and not is_public:
        raise HTTPException(status_code=403, detail="Not authorized to view comments on this story")

    query = (
        db.query(Comment)
        .options(joinedload(Comment.author), joinedload(Comment.blog))
        .filter(Comment.blog_id == blog_id)
    )
    if not is_owner or not include_flagged:
        query = query.filter(Comment.status == "approved")

    comments = query.order_by(Comment.created_at.asc()).all()
    return _build_thread(comments)


# 2. Create a comment or reply (own blog OR any published non-spam blog)
@router.post(
    "/blogs/{blog_id}/comments",
    response_model=CommentResponse,
    status_code=http_status.HTTP_201_CREATED,
)
def create_comment(
    blog_id: int,
    payload: CommentCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    content = (payload.content or "").strip()
    if not content:
        raise HTTPException(status_code=400, detail="Comment content cannot be empty")
    if len(content) > 2000:
        raise HTTPException(status_code=400, detail="Comment is too long (max 2000 characters)")

    blog = db.query(Blog).filter(Blog.id == blog_id).first()
    if not blog:
        raise HTTPException(status_code=404, detail="Blog not found")
    is_owner = blog.owner_id == current_user.id
    is_public = (
        not blog.is_spam
        and blog.moderation_status not in ("spam", "hidden")
    )
    if not is_owner and not is_public:
        raise HTTPException(status_code=403, detail="Cannot comment on this story")

    if payload.parent_id is not None:
        parent = db.query(Comment).filter(
            Comment.id == payload.parent_id,
            Comment.blog_id == blog_id,
        ).first()
        if not parent:
            raise HTTPException(status_code=404, detail="Parent comment not found")

    spam_result = check_comment_spam(
        db,
        content=content,
        blog_id=blog_id,
        author_id=current_user.id,
    )

    comment = Comment(
        blog_id=blog_id,
        author_id=current_user.id,
        parent_id=payload.parent_id,
        content=content,
        status=spam_result["status"],
        spam_score=spam_result["spam_score"],
        spam_reason=format_spam_reason(spam_result["reasons"]),
        is_reported=False,
    )
    db.add(comment)
    db.commit()
    db.refresh(comment)
    if blog.owner_id != current_user.id:
        create_notification(
            db,
            user_id=blog.owner_id,
            notif_type="comment",
            title=f"@{current_user.username} commented on “{blog.title}”",
            message=content[:200],
            blog_id=blog.id,
        )

    # Notify any @mentioned users in the comment
    mentioned_names = {m.lower() for m in re.findall(r"@([a-zA-Z0-9_.-]+)", content)}
    if mentioned_names:
        for u in db.query(User).all():
            if u.username.lower() in mentioned_names and u.id not in (current_user.id, blog.owner_id):
                create_notification(
                    db,
                    user_id=u.id,
                    notif_type="comment",
                    title=f"@{current_user.username} mentioned you in “{blog.title}”",
                    message=content[:200],
                    blog_id=blog.id,
                )
    comment.author = current_user
    comment.blog = blog
    return _serialize_comment(comment, replies=[])


# 3. Edit a comment (only its author)
@router.put("/comments/{comment_id}", response_model=CommentResponse)
def update_comment(
    comment_id: int,
    payload: CommentUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    content = (payload.content or "").strip()
    if not content:
        raise HTTPException(status_code=400, detail="Comment content cannot be empty")
    if len(content) > 2000:
        raise HTTPException(status_code=400, detail="Comment is too long (max 2000 characters)")

    comment = (
        db.query(Comment)
        .options(joinedload(Comment.author), joinedload(Comment.blog))
        .filter(Comment.id == comment_id)
        .first()
    )
    if not comment:
        raise HTTPException(status_code=404, detail="Comment not found")
    if comment.author_id != current_user.id:
        raise HTTPException(status_code=403, detail="You can only edit your own comments")

    spam_result = check_comment_spam(
        db,
        content=content,
        blog_id=comment.blog_id,
        author_id=current_user.id,
        exclude_comment_id=comment.id,
    )
    comment.content = content
    comment.status = spam_result["status"]
    comment.spam_score = spam_result["spam_score"]
    comment.spam_reason = format_spam_reason(spam_result["reasons"])
    comment.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(comment)
    return _serialize_comment(comment, replies=[])


# 4. Moderate a comment (blog owner only)
@router.patch("/comments/{comment_id}/moderate", response_model=CommentResponse)
def moderate_comment(
    comment_id: int,
    payload: CommentModerateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    new_status = payload.status.strip().lower()
    if new_status not in VALID_COMMENT_STATUSES:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid status. Must be one of: {', '.join(sorted(VALID_COMMENT_STATUSES))}",
        )

    comment = (
        db.query(Comment)
        .options(joinedload(Comment.author), joinedload(Comment.blog))
        .filter(Comment.id == comment_id)
        .first()
    )
    if not comment:
        raise HTTPException(status_code=404, detail="Comment not found")
    if not comment.blog or comment.blog.owner_id != current_user.id:
        raise HTTPException(status_code=403, detail="Only the blog owner can moderate comments")

    comment.status = new_status
    if new_status == "approved":
        comment.is_reported = False
        comment.spam_reason = ""
        comment.spam_score = 0
    elif new_status == "spam" and not comment.spam_reason:
        comment.spam_reason = "Manually marked as spam"
        comment.spam_score = max(comment.spam_score or 0, 75)

    comment.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(comment)
    return _serialize_comment(comment, replies=[])


# 5. Report/flag a comment for moderation review
@router.patch("/comments/{comment_id}/report", response_model=CommentResponse)
def report_comment(
    comment_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    comment = (
        db.query(Comment)
        .options(joinedload(Comment.author), joinedload(Comment.blog))
        .filter(Comment.id == comment_id)
        .first()
    )
    if not comment:
        raise HTTPException(status_code=404, detail="Comment not found")
    if not comment.blog:
        raise HTTPException(status_code=404, detail="Blog not found")
    is_owner = comment.blog.owner_id == current_user.id
    is_public = comment.blog.status == "published" and not comment.blog.is_spam
    if not is_owner and not is_public:
        raise HTTPException(status_code=403, detail="Not authorized to report this comment")

    comment.is_reported = True
    if comment.status == "approved":
        comment.status = "pending"
    if not comment.spam_reason:
        comment.spam_reason = "Reported for moderation review"
    comment.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(comment)
    return _serialize_comment(comment, replies=[])


# 6. Delete a comment (author or blog owner)
@router.delete("/comments/{comment_id}")
def delete_comment(
    comment_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    comment = (
        db.query(Comment)
        .options(joinedload(Comment.blog))
        .filter(Comment.id == comment_id)
        .first()
    )
    if not comment:
        raise HTTPException(status_code=404, detail="Comment not found")
    is_owner = comment.blog and comment.blog.owner_id == current_user.id
    if comment.author_id != current_user.id and not is_owner:
        raise HTTPException(status_code=403, detail="Not authorized to delete this comment")

    db.delete(comment)
    db.commit()
    return {"message": f"Comment {comment_id} deleted successfully"}
