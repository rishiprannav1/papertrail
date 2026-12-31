import json
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, joinedload
from sqlalchemy import or_, func

from database import get_db
from models import Blog, BlogLike, Bookmark, Comment, Follow, NewsletterSubscriber, User
from schemas import (
    BlogResponse,
    ProfileDetailResponse,
    ProfileUpdate,
    PublicProfileResponse,
)
from auth import get_current_user
from routers.notifications import create_notification

router = APIRouter(prefix="/community", tags=["Community"])


def _parse_images(raw: Optional[str]) -> List[str]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        return [u for u in parsed if isinstance(u, str) and u.strip()] if isinstance(parsed, list) else []
    except Exception:
        return []


def enrich_blogs(db: Session, blogs: List[Blog], current_user: User) -> List[BlogResponse]:
    if not blogs:
        return []
    blog_ids = [b.id for b in blogs]
    owner_ids = list({b.owner_id for b in blogs})

    comment_rows = (
        db.query(Comment.blog_id, func.count(Comment.id))
        .filter(Comment.blog_id.in_(blog_ids), Comment.status != "hidden")
        .group_by(Comment.blog_id)
        .all()
    )
    comment_counts = {bid: cnt for bid, cnt in comment_rows}

    like_rows = (
        db.query(BlogLike.blog_id, func.count(BlogLike.id))
        .filter(BlogLike.blog_id.in_(blog_ids))
        .group_by(BlogLike.blog_id)
        .all()
    )
    like_counts = {bid: cnt for bid, cnt in like_rows}

    liked_ids = {
        r[0]
        for r in db.query(BlogLike.blog_id)
        .filter(BlogLike.user_id == current_user.id, BlogLike.blog_id.in_(blog_ids))
        .all()
    }

    bookmarked_ids = {
        r[0]
        for r in db.query(Bookmark.blog_id)
        .filter(Bookmark.user_id == current_user.id, Bookmark.blog_id.in_(blog_ids))
        .all()
    }

    following_ids = {
        r[0]
        for r in db.query(Follow.following_id)
        .filter(Follow.follower_id == current_user.id, Follow.following_id.in_(owner_ids))
        .all()
    }

    my_email = (current_user.email or "").strip().lower()
    subscribed_owner_ids = (
        {
            r[0]
            for r in db.query(NewsletterSubscriber.owner_id)
            .filter(
                NewsletterSubscriber.email == my_email,
                NewsletterSubscriber.status == "active",
                NewsletterSubscriber.owner_id.in_(owner_ids),
            )
            .all()
        }
        if my_email
        else set()
    )

    owners = {u.id: u for u in db.query(User).filter(User.id.in_(owner_ids)).all()}

    results = []
    for b in blogs:
        owner = owners.get(b.owner_id)
        owner_username = owner.username if owner else ""
        computed_slug = b.slug or (f"{owner_username}/{b.id}" if owner_username else str(b.id))
        results.append(
            BlogResponse(
                id=b.id,
                title=b.title,
                content=b.content,
                excerpt=b.excerpt or "",
                category=b.category or "General",
                status=b.status or "draft",
                slug=computed_slug,
                scheduled_at=b.scheduled_at,
                cover_image=b.cover_image or "",
                images=_parse_images(b.images),
                is_spam=bool(b.is_spam),
                spam_score=int(b.spam_score or 0),
                spam_reason=b.spam_reason or "",
                moderation_status=b.moderation_status or "approved",
                report_count=int(getattr(b, "report_count", 0) or 0),
                comment_count=comment_counts.get(b.id, 0),
                likes_count=like_counts.get(b.id, 0),
                is_liked=b.id in liked_ids,
                is_bookmarked=b.id in bookmarked_ids,
                author_username=owner.username if owner else "",
                author_display_name=(owner.display_name or owner.username) if owner else "",
                is_following_author=b.owner_id in following_ids,
                is_subscribed_to_author=b.owner_id in subscribed_owner_ids,
                created_at=b.created_at,
                updated_at=b.updated_at,
                owner_id=b.owner_id,
            )
        )
    return results


def _build_public_profile(db: Session, user: User, current_user: User) -> PublicProfileResponse:
    followers_count = db.query(func.count(Follow.id)).filter(Follow.following_id == user.id).scalar() or 0
    following_count = db.query(func.count(Follow.id)).filter(Follow.follower_id == user.id).scalar() or 0
    subscribers_count = (
        db.query(func.count(NewsletterSubscriber.id))
        .filter(NewsletterSubscriber.owner_id == user.id, NewsletterSubscriber.status == "active")
        .scalar()
        or 0
    )
    published_count = (
        db.query(func.count(Blog.id))
        .filter(
            Blog.owner_id == user.id,
            Blog.status == "published",
            Blog.is_spam.is_(False),
            Blog.moderation_status.notin_(["spam", "hidden"]),
        )
        .scalar()
        or 0
    )
    is_following = False
    is_mutual = False
    is_subscribed = False
    if user.id != current_user.id:
        is_following = (
            db.query(Follow)
            .filter(Follow.follower_id == current_user.id, Follow.following_id == user.id)
            .first()
            is not None
        )
        follows_me = (
            db.query(Follow)
            .filter(Follow.follower_id == user.id, Follow.following_id == current_user.id)
            .first()
            is not None
        )
        is_mutual = is_following and follows_me
        my_email = (current_user.email or "").strip().lower()
        if my_email:
            is_subscribed = (
                db.query(NewsletterSubscriber)
                .filter(
                    NewsletterSubscriber.owner_id == user.id,
                    NewsletterSubscriber.email == my_email,
                    NewsletterSubscriber.status == "active",
                )
                .first()
                is not None
            )
    return PublicProfileResponse(
        id=user.id,
        username=user.username,
        display_name=user.display_name or "",
        bio=user.bio or "",
        location=user.location or "",
        website=user.website or "",
        created_at=user.created_at,
        followers_count=followers_count,
        following_count=following_count,
        subscribers_count=subscribers_count,
        published_count=published_count,
        is_following=is_following,
        is_mutual=is_mutual,
        is_subscribed=is_subscribed,
        is_self=(user.id == current_user.id),
    )


def _get_accessible_blog(db: Session, blog_id: int, current_user: User) -> Blog:
    blog = db.query(Blog).filter(Blog.id == blog_id).first()
    if not blog:
        raise HTTPException(status_code=404, detail="Blog not found")
    is_visible = (
        not blog.is_spam
        and blog.moderation_status not in ("spam", "hidden")
    )
    if not is_visible and blog.owner_id != current_user.id:
        raise HTTPException(status_code=403, detail="This story is not publicly available")
    return blog


# 1. Community feed (every non-spam, non-hidden story from all writers)
@router.get("/feed", response_model=List[BlogResponse])
def get_community_feed(
    category: Optional[str] = None,
    search: Optional[str] = None,
    following_only: bool = False,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # Ensure due scheduled blogs publish before listing community feed
    from routers.blogs import publish_due_blogs
    publish_due_blogs(db)

    query = db.query(Blog).filter(
        Blog.status == "published",
        Blog.owner_id != current_user.id,
        Blog.is_spam.is_(False),
        Blog.moderation_status.notin_(["spam", "hidden"]),
    )
    if following_only:
        following_ids = [
            r[0]
            for r in db.query(Follow.following_id)
            .filter(Follow.follower_id == current_user.id)
            .all()
        ]
        if not following_ids:
            return []
        query = query.filter(Blog.owner_id.in_(following_ids))
    if category:
        query = query.filter(Blog.category == category)
    if search:
        pat = f"%{search}%"
        query = query.filter(
            or_(
                Blog.title.ilike(pat),
                Blog.content.ilike(pat),
                Blog.excerpt.ilike(pat),
            )
        )
    blogs = query.order_by(Blog.updated_at.desc()).all()
    return enrich_blogs(db, blogs, current_user)


# 1b. Global Search across users & blogs
@router.get("/search")
def global_search(
    q: str = "",
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    term = (q or "").strip()
    if not term:
        return {"users": [], "blogs": []}

    pat = f"%{term}%"
    matched_users = (
        db.query(User)
        .filter(
            or_(
                User.username.ilike(pat),
                User.display_name.ilike(pat),
                User.bio.ilike(pat),
            )
        )
        .order_by(User.username.asc())
        .limit(6)
        .all()
    )

    matched_blogs = (
        db.query(Blog)
        .filter(
            or_(
                Blog.owner_id == current_user.id,
                (
                    (Blog.status == "published")
                    & (Blog.is_spam.is_(False))
                    & (Blog.moderation_status.notin_(["spam", "hidden"]))
                ),
            ),
            or_(
                Blog.title.ilike(pat),
                Blog.excerpt.ilike(pat),
                Blog.content.ilike(pat),
                Blog.category.ilike(pat),
            ),
        )
        .order_by(Blog.created_at.desc())
        .limit(8)
        .all()
    )

    return {
        "users": [_build_public_profile(db, u, current_user) for u in matched_users],
        "blogs": enrich_blogs(db, matched_blogs, current_user),
    }


# 2. Bookmarked stories
@router.get("/bookmarks", response_model=List[BlogResponse])
def get_bookmarks(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    rows = (
        db.query(Bookmark)
        .options(joinedload(Bookmark.blog))
        .filter(Bookmark.user_id == current_user.id)
        .order_by(Bookmark.created_at.desc())
        .all()
    )
    blogs = [r.blog for r in rows if r.blog is not None]
    return enrich_blogs(db, blogs, current_user)


# 2b. Liked stories
@router.get("/likes", response_model=List[BlogResponse])
def get_liked_blogs(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    rows = (
        db.query(BlogLike)
        .options(joinedload(BlogLike.blog))
        .filter(BlogLike.user_id == current_user.id)
        .order_by(BlogLike.created_at.desc())
        .all()
    )
    blogs = [r.blog for r in rows if r.blog is not None]
    return enrich_blogs(db, blogs, current_user)


# 3. Toggle like on a blog
@router.post("/blogs/{blog_id}/like")
def toggle_like(
    blog_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _get_accessible_blog(db, blog_id, current_user)
    blog_obj = db.query(Blog).filter(Blog.id == blog_id).first()
    existing = (
        db.query(BlogLike)
        .filter(BlogLike.user_id == current_user.id, BlogLike.blog_id == blog_id)
        .first()
    )
    if existing:
        db.delete(existing)
        liked = False
    else:
        db.add(BlogLike(user_id=current_user.id, blog_id=blog_id))
        liked = True
    db.commit()
    if liked and blog_obj and blog_obj.owner_id != current_user.id:
        create_notification(
            db,
            user_id=blog_obj.owner_id,
            notif_type="like",
            title=f"@{current_user.username} liked “{blog_obj.title}”",
            message="Your story received a new like.",
            blog_id=blog_obj.id,
        )
    likes_count = db.query(func.count(BlogLike.id)).filter(BlogLike.blog_id == blog_id).scalar() or 0
    return {"liked": liked, "likes_count": likes_count}


# 3b. List users who liked a blog (Instagram-style "Liked by" list)
@router.get("/blogs/{blog_id}/likes", response_model=List[PublicProfileResponse])
def get_blog_likers(
    blog_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _get_accessible_blog(db, blog_id, current_user)
    rows = (
        db.query(BlogLike)
        .options(joinedload(BlogLike.user))
        .filter(BlogLike.blog_id == blog_id)
        .order_by(BlogLike.created_at.desc())
        .all()
    )
    return [_build_public_profile(db, r.user, current_user) for r in rows if r.user is not None]


# 4. Toggle bookmark on a blog
@router.post("/blogs/{blog_id}/bookmark")
def toggle_bookmark(
    blog_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _get_accessible_blog(db, blog_id, current_user)
    existing = (
        db.query(Bookmark)
        .filter(Bookmark.user_id == current_user.id, Bookmark.blog_id == blog_id)
        .first()
    )
    if existing:
        db.delete(existing)
        bookmarked = False
    else:
        db.add(Bookmark(user_id=current_user.id, blog_id=blog_id))
        bookmarked = True
    db.commit()
    return {"bookmarked": bookmarked}


# 5. Get own profile + published blogs
@router.get("/profile/me", response_model=ProfileDetailResponse)
def get_my_profile(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    blogs = (
        db.query(Blog)
        .filter(Blog.owner_id == current_user.id, Blog.status == "published")
        .order_by(Blog.updated_at.desc())
        .all()
    )
    return ProfileDetailResponse(
        profile=_build_public_profile(db, current_user, current_user),
        blogs=enrich_blogs(db, blogs, current_user),
    )


# 6. Update own profile
@router.put("/profile/me", response_model=PublicProfileResponse)
def update_my_profile(
    payload: ProfileUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if payload.display_name is not None:
        current_user.display_name = payload.display_name.strip()[:120]
    if payload.bio is not None:
        current_user.bio = payload.bio.strip()[:400]
    if payload.location is not None:
        current_user.location = payload.location.strip()[:100]
    if payload.website is not None:
        current_user.website = payload.website.strip()[:255]
    db.commit()
    db.refresh(current_user)
    return _build_public_profile(db, current_user, current_user)


# 7. Discover writers
@router.get("/writers", response_model=List[PublicProfileResponse])
def list_writers(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    users = db.query(User).order_by(User.created_at.asc()).all()
    return [_build_public_profile(db, u, current_user) for u in users]


# 8. Public profile by username
@router.get("/profiles/{username}", response_model=ProfileDetailResponse)
def get_profile_by_username(
    username: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    user = db.query(User).filter(User.username == username).first()
    if not user:
        raise HTTPException(status_code=404, detail="Profile not found")

    query = db.query(Blog).filter(Blog.owner_id == user.id)
    if user.id != current_user.id:
        query = query.filter(Blog.is_spam.is_(False), Blog.moderation_status.notin_(["spam", "hidden"]))
    blogs = query.order_by(Blog.updated_at.desc()).all()
    return ProfileDetailResponse(
        profile=_build_public_profile(db, user, current_user),
        blogs=enrich_blogs(db, blogs, current_user),
    )


# 9. Toggle follow/unfollow a user
@router.post("/profiles/{user_id}/follow")
def toggle_follow(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if user_id == current_user.id:
        raise HTTPException(status_code=400, detail="You cannot follow yourself")
    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="User not found")

    existing = (
        db.query(Follow)
        .filter(Follow.follower_id == current_user.id, Follow.following_id == user_id)
        .first()
    )
    if existing:
        db.delete(existing)
        following = False
    else:
        db.add(Follow(follower_id=current_user.id, following_id=user_id))
        following = True
    db.commit()
    if following:
        create_notification(
            db,
            user_id=user_id,
            notif_type="follow",
            title=f"@{current_user.username} started following you",
            message="You have a new follower in Papertrail.",
        )
    followers_count = db.query(func.count(Follow.id)).filter(Follow.following_id == user_id).scalar() or 0
    return {"following": following, "followers_count": followers_count}


# 10. Followers list
@router.get("/profiles/{user_id}/followers", response_model=List[PublicProfileResponse])
def get_followers(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    follower_ids = [
        r[0] for r in db.query(Follow.follower_id).filter(Follow.following_id == user_id).all()
    ]
    if not follower_ids:
        return []
    users = db.query(User).filter(User.id.in_(follower_ids)).all()
    return [_build_public_profile(db, u, current_user) for u in users]


# 11. Following list
@router.get("/profiles/{user_id}/following", response_model=List[PublicProfileResponse])
def get_following(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    following_ids = [
        r[0] for r in db.query(Follow.following_id).filter(Follow.follower_id == user_id).all()
    ]
    if not following_ids:
        return []
    users = db.query(User).filter(User.id.in_(following_ids)).all()
    return [_build_public_profile(db, u, current_user) for u in users]
